export type SummaryBlock =
  | { type: 'bullet'; label?: string; text: string; emphasis: boolean }
  | { type: 'paragraph'; text: string; emphasis: boolean }

type FieldTone = 'default' | 'accent' | 'muted' | 'meta'

type SummaryField = {
  label?: string
  text: string
  tone: FieldTone
}

type SummaryLead = { type: 'lead'; text: string }

type SummarySection = {
  type: 'section'
  title: string
  badge?: string
  preferred: boolean
  fields: SummaryField[]
}

type SummaryLoose = { type: 'loose'; fields: SummaryField[] }

export type SummaryReportPart = SummaryLead | SummarySection | SummaryLoose

export type SummaryAction = {
  id: string
  label: string
  onClick: () => void
}

const BULLET_RE = /^(?:[-*•]|[0-9]+[.)、])\s+(.+)$/
const LABEL_RE =
  /^(?:\*\*(.+?)\*\*|【(.+?)】|([^：:\n*]{1,12}))\s*[：:]\s*(.+)$/
const INLINE_FIELD_RE =
  /(客户|医院|联系人|对接人|产品|诉求|意向|结果|跟进|下次|风险|竞品|报价|预算)\s*[：:]\s*([^；;\n。]+)/g
const SECTION_HEAD_RE = /^(?:\d+[.)、]\s*)?(.+)$/
const BADGE_RE = /[（(【]\s*(首选|推荐|优先|重点)\s*[）)】]/
const FIELD_LABEL_RE =
  /^(商机|关键人|判断|信用|健康度|拜访|NPS|MSA|框架|阶段|金额|联系人|对接人|产品|诉求|意向|结果|跟进|风险|竞品|报价|预算)$/i
const META_LABEL_RE = /^(信用|健康度|拜访|NPS|MSA|框架|阶段|金额)$/i

function stripMd(text: string) {
  return text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').trim()
}

/** Only highlight truly pivotal lines — not every CRM keyword. */
function isEmphasisLine(label: string | undefined, text: string) {
  const hay = `${label || ''} ${text}`
  if (/首选|优先推荐|核心结论|综合结论/.test(hay)) return true
  if (label && /判断|推荐/.test(label)) return true
  if (/重要|风险|紧急|阻塞|反对/.test(hay)) return true
  return false
}

function fieldTone(label: string | undefined, text: string, emphasis: boolean): FieldTone {
  if (label && META_LABEL_RE.test(label)) return 'meta'
  if (label && /判断|推荐/.test(label)) return 'accent'
  if (emphasis && /首选|优先|结论/.test(`${label || ''} ${text}`)) return 'accent'
  if (!label) return 'muted'
  return 'default'
}

function pushBullet(
  blocks: SummaryBlock[],
  label: string | undefined,
  text: string,
) {
  const cleanLabel = label ? stripMd(label) : undefined
  const cleanText = stripMd(text)
  if (!cleanText && !cleanLabel) return
  blocks.push({
    type: 'bullet',
    label: cleanLabel || undefined,
    text: cleanText || cleanLabel || '',
    emphasis: isEmphasisLine(cleanLabel, cleanText),
  })
}

/** Split a prose paragraph into labeled bullets when possible. */
function proseToBullets(text: string): SummaryBlock[] {
  const blocks: SummaryBlock[] = []
  const fieldHits = [...text.matchAll(INLINE_FIELD_RE)]
  if (fieldHits.length >= 2) {
    for (const hit of fieldHits) {
      pushBullet(blocks, hit[1], hit[2])
    }
    return blocks
  }

  const sentences = text
    .split(/(?<=[。！？；;])/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (sentences.length >= 2) {
    for (const sentence of sentences.slice(0, 6)) {
      const labeled = LABEL_RE.exec(sentence)
      if (labeled) {
        pushBullet(blocks, labeled[1] || labeled[2] || labeled[3], labeled[4] || '')
      } else {
        pushBullet(blocks, undefined, sentence)
      }
    }
    return blocks
  }

  pushBullet(blocks, undefined, text)
  return blocks
}

/** Parse AI summary text into bullets / paragraphs for rich display. */
export function parseSummaryContent(raw: string): SummaryBlock[] {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  if (lines.length === 0) return []

  const blocks: SummaryBlock[] = []
  for (const line of lines) {
    // Standalone markdown heading: **1. 上海仁济医院（首选）**
    const heading = /^\*\*(.+?)\*\*\s*$/.exec(line)
    if (heading) {
      pushBullet(blocks, undefined, heading[1])
      continue
    }
    const bullet = BULLET_RE.exec(line)
    const body = bullet ? bullet[1].trim() : line
    const labeled = LABEL_RE.exec(body)
    if (bullet || labeled) {
      if (labeled) {
        pushBullet(blocks, labeled[1] || labeled[2] || labeled[3], labeled[4] || '')
      } else {
        pushBullet(blocks, undefined, body)
      }
      continue
    }
    blocks.push(...proseToBullets(body))
  }

  // Prefer a bullet list UI even when we only got one prose line that couldn't split
  if (blocks.length === 1 && blocks[0].type === 'paragraph') {
    return [{ ...blocks[0], type: 'bullet' }]
  }
  return blocks
}

function isSectionHeading(block: SummaryBlock): boolean {
  if (block.type === 'paragraph') return false
  if (block.label) {
    // Labeled rows are fields, not section titles
    return false
  }
  const text = block.text.trim()
  if (!text || text.length > 48) return false
  if (/[。；;！？]/.test(text)) return false
  if (/^\d+[.)、]\s*\S/.test(text)) return true
  if (/(医院|客户|Account|Clinic|Hospital)/i.test(text)) return true
  if (/（首选|推荐|优先|重点）|\(首选|推荐|优先|重点\)/.test(text)) return true
  return false
}

function parseSectionTitle(raw: string): Pick<SummarySection, 'title' | 'badge' | 'preferred'> {
  const stripped = stripMd(raw).replace(SECTION_HEAD_RE, '$1').trim()
  const badgeMatch = BADGE_RE.exec(stripped)
  const preferred = Boolean(badgeMatch)
  const badge = badgeMatch?.[1]
  const title = stripped.replace(BADGE_RE, '').replace(/\s+/g, ' ').trim() || stripped
  return { title, badge, preferred }
}

function toField(block: SummaryBlock): SummaryField {
  if (block.type === 'paragraph') {
    return {
      text: block.text,
      tone: fieldTone(undefined, block.text, block.emphasis),
    }
  }
  const label =
    block.label && FIELD_LABEL_RE.test(block.label.trim())
      ? block.label.trim()
      : block.label
  return {
    label,
    text: block.text,
    tone: fieldTone(label, block.text, block.emphasis),
  }
}

/** Group flat blocks into lead + customer sections for report layout. */
export function groupSummaryReport(blocks: SummaryBlock[]): SummaryReportPart[] {
  if (blocks.length === 0) return []

  const headingIndexes = blocks
    .map((block, index) => (isSectionHeading(block) ? index : -1))
    .filter((index) => index >= 0)

  if (headingIndexes.length === 0) {
    return [
      {
        type: 'loose',
        fields: blocks.map(toField),
      },
    ]
  }

  const parts: SummaryReportPart[] = []
  const firstHeading = headingIndexes[0]

  if (firstHeading > 0) {
    const leadText = blocks
      .slice(0, firstHeading)
      .map((block) => {
        if (block.type === 'bullet' && block.label) {
          return `${block.label}：${block.text}`
        }
        return block.text
      })
      .join(' ')
      .trim()
    if (leadText) parts.push({ type: 'lead', text: leadText })
  }

  for (let i = 0; i < headingIndexes.length; i += 1) {
    const start = headingIndexes[i]
    const end = i + 1 < headingIndexes.length ? headingIndexes[i + 1] : blocks.length
    const head = blocks[start]
    const meta = parseSectionTitle(head.text)
    const fields = blocks.slice(start + 1, end).map(toField)
    parts.push({
      type: 'section',
      title: meta.title,
      badge: meta.badge,
      preferred: meta.preferred,
      fields,
    })
  }

  return parts
}

type FieldCluster =
  | { type: 'row'; field: SummaryField }
  | { type: 'meta'; fields: SummaryField[] }

/** Pack consecutive metric fields into one compact strip. */
function clusterFields(fields: SummaryField[]): FieldCluster[] {
  const clusters: FieldCluster[] = []
  let metaBatch: SummaryField[] = []

  const flushMeta = () => {
    if (!metaBatch.length) return
    if (metaBatch.length === 1) {
      clusters.push({ type: 'row', field: metaBatch[0] })
    } else {
      clusters.push({ type: 'meta', fields: metaBatch })
    }
    metaBatch = []
  }

  for (const field of fields) {
    if (field.tone === 'meta' && field.label) {
      metaBatch.push(field)
      continue
    }
    flushMeta()
    clusters.push({ type: 'row', field })
  }
  flushMeta()
  return clusters
}

function renderInline(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g).filter(Boolean)
  return parts.map((part, index) => {
    const bold = /^\*\*([^*]+)\*\*$/.exec(part)
    if (bold) {
      return (
        <strong key={`b-${index}`} className="ai-summary-content__mark">
          {bold[1]}
        </strong>
      )
    }
    return <span key={`t-${index}`}>{part}</span>
  })
}

function FieldRow({ field }: { field: SummaryField }) {
  return (
    <div
      className={`ai-summary-content__row${field.tone !== 'default' ? ` is-${field.tone}` : ''}${
        field.label ? '' : ' is-plain'
      }`}
    >
      {field.label ? <span className="ai-summary-content__label">{field.label}</span> : null}
      <span className="ai-summary-content__body">{renderInline(field.text)}</span>
    </div>
  )
}

function FieldsBlock({ fields, loose = false }: { fields: SummaryField[]; loose?: boolean }) {
  const clusters = clusterFields(fields)
  return (
    <div className={`ai-summary-content__fields${loose ? ' is-loose' : ''}`}>
      {clusters.map((cluster, index) => {
        if (cluster.type === 'meta') {
          return (
            <div key={`meta-${index}`} className="ai-summary-content__meta">
              {cluster.fields.map((field, fieldIndex) => (
                <span
                  key={`${field.label || 'm'}-${fieldIndex}`}
                  className="ai-summary-content__meta-item"
                >
                  {fieldIndex > 0 ? (
                    <span className="ai-summary-content__meta-sep" aria-hidden>
                      ·
                    </span>
                  ) : null}
                  <span className="ai-summary-content__meta-label">{field.label}</span>
                  <span className="ai-summary-content__meta-value">
                    {renderInline(field.text)}
                  </span>
                </span>
              ))}
            </div>
          )
        }
        return (
          <FieldRow key={`${cluster.field.label || 'f'}-${index}`} field={cluster.field} />
        )
      })}
    </div>
  )
}

type Props = {
  text: string
  className?: string
  actions?: SummaryAction[]
}

export function AiSummaryContent({ text, className, actions }: Props) {
  const blocks = parseSummaryContent(text)
  if (blocks.length === 0) {
    return <p className={`ai-summary-content__empty${className ? ` ${className}` : ''}`}>暂无总结</p>
  }

  const parts = groupSummaryReport(blocks)
  const rootClass = `ai-summary-content${className ? ` ${className}` : ''}`

  return (
    <div className={rootClass}>
      {parts.map((part, index) => {
        if (part.type === 'lead') {
          return (
            <div key={`lead-${index}`} className="ai-summary-content__lead">
              <p className="ai-summary-content__lead-text">{renderInline(part.text)}</p>
            </div>
          )
        }

        if (part.type === 'section') {
          return (
            <section
              key={`section-${part.title}-${index}`}
              className={`ai-summary-content__section${part.preferred ? ' is-preferred' : ''}`}
            >
              <header className="ai-summary-content__section-head">
                <h3 className="ai-summary-content__section-title">
                  {headingIndexLabel(index, parts)}
                  {part.title}
                </h3>
                {part.badge ? (
                  <span className="ai-summary-content__badge">{part.badge}</span>
                ) : null}
              </header>
              {part.fields.length > 0 ? <FieldsBlock fields={part.fields} /> : null}
            </section>
          )
        }

        return <FieldsBlock key={`loose-${index}`} fields={part.fields} loose />
      })}

      {actions && actions.length > 0 ? (
        <div className="ai-summary-content__actions" aria-label="快捷操作">
          {actions.map((action) => (
            <button
              key={action.id}
              type="button"
              className="ai-summary-content__action"
              onClick={action.onClick}
            >
              {action.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

/** Preserve numeric order from source when available; otherwise sequential among sections. */
function headingIndexLabel(partIndex: number, parts: SummaryReportPart[]) {
  const sectionParts = parts.filter((p) => p.type === 'section') as SummarySection[]
  if (sectionParts.length <= 1) return null
  const current = parts[partIndex]
  if (current?.type !== 'section') return null
  // If title already starts with a number, don't double-prefix
  if (/^\d+[.)、]/.test(current.title)) return null
  const order = sectionParts.findIndex((s) => s === current) + 1
  return order > 0 ? `${order}. ` : null
}
