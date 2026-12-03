import { useEffect, useRef, useState } from 'react'
import './MessageUiCard.css'
import type {
  EmailDraftFields,
  MessageUiBlock,
  MessageUiMetric,
  ReviewFinding,
} from '../agents/types'
import type { LlmModelOption } from '../api/client'
import { AiSummaryContent } from './AiSummaryContent'
import './AiSummaryModal.css'
import { ContactCard } from './ContactCard'
import { IconCalendar, IconChevronRight, IconPaperclip, IconSpark } from './DashIcons'
import { ModelSwitcher } from './ModelSwitcher'

export type MessageUiModelSwitchProps = {
  modelId: string
  modelLabel: string
  models: LlmModelOption[]
  switching?: boolean
  disabled?: boolean
  onSelect: (modelId: string) => void
}

type Props = {
  ui: MessageUiBlock
  onOpenAccount?: (accountKey: string) => void
  onOpenOpportunity?: () => void
  /** Same flow as AI 洞察「添加到任务」. */
  onCreateFollowupTask?: (ui: MessageUiBlock) => void
  /** Clarify / follow-up chips can send text back to the composer. */
  onSendExample?: (text: string) => void
  /** Open editable email draft modal (Power Automate send). */
  onOpenEmailDraft?: (draft: EmailDraftFields) => void
  /** After cloud-flow send succeeds — hide draft card / edit action. */
  emailSent?: boolean
  /** Optional in-card model switcher for「当前模型」identity replies. */
  modelSwitch?: MessageUiModelSwitchProps
}

function splitMetrics(metrics: MessageUiMetric[] = []) {
  const primary = metrics.filter((m) => (m.priority || 'primary') === 'primary')
  const secondary = metrics.filter((m) => m.priority === 'secondary')
  if (primary.length || secondary.length) return { primary, secondary }
  return { primary: metrics, secondary: [] as MessageUiMetric[] }
}

function statusLabel(status?: string) {
  if (!status) return ''
  if (status === 'Draft') return '待确认'
  if (status === 'Confirmed') return '已确认'
  if (status === 'Syncing') return '同步中'
  if (status === 'Synced') return '已同步'
  if (status === 'SyncFailed') return '同步失败'
  return status
}

function severityLabel(severity: ReviewFinding['severity']) {
  if (severity === 'block') return '阻断'
  if (severity === 'warn') return '提醒'
  return '建议'
}

function FindingsList({ findings }: { findings: ReviewFinding[] }) {
  if (!findings.length) return null
  return (
    <ul className="msg-ui__findings" aria-label="督导建议">
      {findings.map((finding) => (
        <li
          key={`${finding.code}-${finding.message}`}
          className={`msg-ui__finding msg-ui__finding--${finding.severity}`}
        >
          <span className="msg-ui__finding-badge">{severityLabel(finding.severity)}</span>
          <span>{finding.message}</span>
        </li>
      ))}
    </ul>
  )
}

function MetricGrid({ metrics }: { metrics: MessageUiMetric[] }) {
  if (!metrics.length) return null
  return (
    <div className="msg-ui__metrics--primary">
      {metrics.map((metric) => (
        <div
          key={`${metric.label}-${metric.value}`}
          className={`msg-ui__metric msg-ui__metric--${metric.tone || 'neutral'}`}
        >
          <span className="msg-ui__metric-value">{metric.value}</span>
          <span className="msg-ui__metric-label">{metric.label}</span>
        </div>
      ))}
    </div>
  )
}

function SecondaryMetrics({ metrics }: { metrics: MessageUiMetric[] }) {
  if (!metrics.length) return null
  return (
    <div className="msg-ui__secondary">
      {metrics.map((metric) => (
        <span
          key={`${metric.label}-${metric.value}`}
          className={`msg-ui__chip msg-ui__chip--${metric.tone || 'neutral'}`}
        >
          <strong>{metric.value}</strong>
          <span>{metric.label}</span>
        </span>
      ))}
    </div>
  )
}

function FollowUpChips({
  chips,
  onSendExample,
}: {
  chips?: string[]
  onSendExample?: (text: string) => void
}) {
  if (!chips?.length || !onSendExample) return null
  return (
    <div className="msg-ui__followups" aria-label="继续追问">
      {chips.map((chip) => (
        <button
          key={chip}
          type="button"
          className="msg-ui__followup"
          onClick={() => onSendExample(chip)}
        >
          {chip}
        </button>
      ))}
    </div>
  )
}

function SectionsBlock({ sections }: { sections?: MessageUiBlock['sections'] }) {
  if (!sections?.length) return null
  return (
    <div className="msg-ui__sections">
      {sections.map((section, index) => (
        <section key={`${section.heading || 'section'}-${index}`} className="msg-ui__section">
          {section.heading ? <p className="msg-ui__section-label">{section.heading}</p> : null}
          <ul className="msg-ui__bullets">
            {section.bullets.map((bullet, bulletIndex) => (
              <li key={`${bullet.text}-${bulletIndex}`} className="msg-ui__bullet">
                <span>{bullet.text}</span>
                {bullet.status ? (
                  <span className={`msg-ui__status msg-ui__status--${bullet.status.toLowerCase()}`}>
                    {statusLabel(bullet.status)}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function EmailDraftChip({
  draft,
  onOpen,
}: {
  draft: EmailDraftFields
  onOpen?: (draft: EmailDraftFields) => void
}) {
  if (!onOpen) return null
  return (
    <button
      type="button"
      className="msg-ui__email-card"
      onClick={() => onOpen(draft)}
      aria-label="打开邮件草稿"
    >
      <span className="msg-ui__email-card-kicker">邮件草稿</span>
      <span className="msg-ui__email-card-subject">{draft.subject || '（无主题）'}</span>
      <span className="msg-ui__email-card-meta">
        {draft.to.trim() ? `收件人：${draft.to}` : '收件人待填写'} · 点击编辑并发送
      </span>
    </button>
  )
}

function isModelIdentityUi(ui: MessageUiBlock) {
  return ui.title === '当前模型'
}

function metricValue(
  metrics: MessageUiMetric[] | undefined,
  label: string,
): string {
  const hit = metrics?.find((item) => item.label === label)
  return (hit?.value || '').trim()
}

function ModelIdentityCard({
  ui,
  modelSwitch,
}: {
  ui: MessageUiBlock
  modelSwitch?: MessageUiModelSwitchProps
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const switcherRef = useRef<HTMLDivElement | null>(null)
  const { primary, secondary } = splitMetrics(ui.metrics)

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null
      if (!target) return
      const el = target as Element
      const inMenu =
        typeof el.closest === 'function' &&
        Boolean(el.closest('.model-switcher__menu, .model-switcher__portal'))
      if (!switcherRef.current?.contains(target) && !inMenu) setMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown, { passive: true })
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
    }
  }, [menuOpen])
  const displayName =
    metricValue(ui.metrics, '显示名') ||
    modelSwitch?.modelLabel ||
    primary[0]?.value ||
    '未知模型'
  const provider =
    metricValue(ui.metrics, '厂商') ||
    metricValue(ui.metrics, 'provider') ||
    secondary.find((item) => /厂商|provider/i.test(item.label))?.value ||
    ''
  const modelId =
    metricValue(ui.metrics, 'modelId') ||
    modelSwitch?.modelId ||
    secondary.find((item) => /modelid/i.test(item.label))?.value ||
    ''
  const hintBullets =
    ui.sections?.flatMap((section) => section.bullets.map((bullet) => bullet.text)) || []
  const canSwitch = Boolean(modelSwitch && modelSwitch.models.length > 1 && !modelSwitch.disabled)

  return (
    <div className="msg-ui msg-ui--model-identity">
      <p className="msg-ui__title">当前模型</p>
      <div className="msg-ui__model-hero">
        <div className="msg-ui__model-hero-copy">
          <span className="msg-ui__model-name">{displayName}</span>
          <span className="msg-ui__model-meta">
            {provider ? <span className="msg-ui__model-provider">{provider}</span> : null}
            {modelId ? <span className="msg-ui__model-id">{modelId}</span> : null}
          </span>
        </div>
      </div>
      {hintBullets.length > 0 ? (
        <ul className="msg-ui__model-hints">
          {hintBullets.slice(0, 2).map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      ) : null}
      {canSwitch && modelSwitch ? (
        <div className="msg-ui__model-switch" ref={switcherRef}>
          <ModelSwitcher
            className="msg-ui__model-switcher"
            modelId={modelSwitch.modelId}
            modelLabel={modelSwitch.modelLabel || displayName}
            models={modelSwitch.models}
            open={menuOpen}
            switching={modelSwitch.switching}
            disabled={modelSwitch.disabled}
            compact={false}
            onToggle={() => setMenuOpen((open) => !open)}
            onSelect={(id) => {
              setMenuOpen(false)
              modelSwitch.onSelect(id)
            }}
          />
        </div>
      ) : null}
    </div>
  )
}

export function MessageUiCard({
  ui,
  onOpenAccount,
  onOpenOpportunity,
  onCreateFollowupTask,
  onSendExample,
  onOpenEmailDraft,
  emailSent = false,
  modelSwitch,
}: Props) {
  const supported =
    ui.type === 'account_pulse' ||
    ui.type === 'metric_strip' ||
    ui.type === 'opportunity_list' ||
    ui.type === 'order_status' ||
    ui.type === 'clarify' ||
    ui.type === 'work_summary' ||
    ui.type === 'capture_result' ||
    ui.type === 'review' ||
    ui.type === 'general_assist'
  if (!supported) return null

  const followUps = ui.followUps?.length
    ? ui.followUps
    : ui.examples?.length
      ? ui.examples
      : undefined

  const { primary, secondary } = splitMetrics(ui.metrics)
  const opportunities = (ui.items || []).filter((i) => (i.kind || 'other') === 'opportunity')
  const contacts = (ui.items || []).filter((i) => i.kind === 'contact')
  const otherItems = (ui.items || []).filter(
    (i) => i.kind !== 'opportunity' && i.kind !== 'contact',
  )
  const emailDraft = !emailSent ? ui.emailDraft : undefined
  const showEmailSend =
    Boolean(emailDraft && onOpenEmailDraft) &&
    Boolean(ui.actions?.some((a) => a.id === 'edit_send_email'))

  if (ui.type === 'general_assist' && isModelIdentityUi(ui)) {
    const hasIdentityBody =
      primary.length > 0 ||
      secondary.length > 0 ||
      Boolean(ui.sections?.some((section) => section.bullets?.length)) ||
      Boolean(modelSwitch?.modelId || modelSwitch?.modelLabel)
    if (!hasIdentityBody) return null
    return <ModelIdentityCard ui={ui} modelSwitch={modelSwitch} />
  }

  if (ui.type === 'clarify') {
    return (
      <div className="msg-ui msg-ui--clarify">
        <div className="msg-ui__clarify-head">
          <span className="msg-ui__clarify-icon" aria-hidden>
            <IconSpark />
          </span>
          <div>
            <p className="msg-ui__question">{ui.question || ui.title || '需要补充一点信息'}</p>
            {ui.title && ui.question ? <p className="msg-ui__title">{ui.title}</p> : null}
          </div>
        </div>
        {ui.examples && ui.examples.length > 0 ? (
          <div className="msg-ui__examples" aria-label="可以这样问">
            {ui.examples.map((example) => (
              <button
                key={example}
                type="button"
                className="msg-ui__example"
                disabled={!onSendExample}
                onClick={() => onSendExample?.(example)}
              >
                {example}
              </button>
            ))}
          </div>
        ) : null}
      </div>
    )
  }

  if (ui.type === 'work_summary' || ui.type === 'general_assist') {
    const answerBody = ui.body?.trim() || ''
    const hasBody =
      Boolean(answerBody) ||
      primary.length > 0 ||
      secondary.length > 0 ||
      Boolean(ui.sections?.some((section) => section.bullets?.length)) ||
      Boolean(followUps?.length) ||
      Boolean(emailDraft) ||
      showEmailSend
    // Title-only shells render as empty white boxes — skip them.
    if (!hasBody) return null

    return (
      <div className={`msg-ui msg-ui--${ui.type}${answerBody ? ' has-body' : ''}`}>
        {ui.title ? <p className="msg-ui__title">{ui.title}</p> : null}
        {answerBody ? (
          <div className="msg-ui__body">
            <AiSummaryContent text={answerBody} />
          </div>
        ) : null}
        {primary.length || secondary.length ? (
          <>
            <MetricGrid metrics={primary} />
            <SecondaryMetrics metrics={secondary} />
          </>
        ) : null}
        <SectionsBlock sections={ui.sections} />
        {emailDraft ? <EmailDraftChip draft={emailDraft} onOpen={onOpenEmailDraft} /> : null}
        {emailSent ? <p className="msg-ui__email-sent">邮件已发送</p> : null}
        {showEmailSend ? (
          <div className="msg-ui__actions">
            <button
              type="button"
              className="chat-action-link"
              onClick={() => onOpenEmailDraft?.(emailDraft!)}
            >
              {ui.actions?.find((a) => a.id === 'edit_send_email')?.label || '编辑并发送邮件'}
              <span aria-hidden>→</span>
            </button>
          </div>
        ) : null}
        <FollowUpChips chips={followUps} onSendExample={onSendExample} />
      </div>
    )
  }

  if (ui.type === 'capture_result') {
    return (
      <div className="msg-ui msg-ui--capture_result">
        {ui.title ? <p className="msg-ui__title">{ui.title}</p> : null}
        <MetricGrid metrics={primary} />
        <SecondaryMetrics metrics={secondary} />
        {ui.facts && ui.facts.length > 0 ? (
          <dl className="msg-ui__facts">
            {ui.facts.map((fact) => (
              <div key={fact.label} className={`msg-ui__fact msg-ui__fact--${fact.tone || 'neutral'}`}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
        <FindingsList findings={ui.findings || []} />
        <FollowUpChips chips={followUps} onSendExample={onSendExample} />
      </div>
    )
  }

  if (ui.type === 'review') {
    return (
      <div className="msg-ui msg-ui--review">
        {ui.title ? <p className="msg-ui__title">{ui.title}</p> : null}
        <FindingsList findings={ui.findings || []} />
        <FollowUpChips chips={followUps} onSendExample={onSendExample} />
      </div>
    )
  }

  if (ui.type === 'account_pulse') {
    const leadOpp = opportunities[0]
    const leadContact = contacts[0]
    const subtitleParts = [
      leadOpp?.title,
      leadContact
        ? [leadContact.title, leadContact.subtitle].filter(Boolean).join(' / ')
        : null,
    ].filter(Boolean)
    const stageBadge = leadOpp?.badge
    const keyPoints: Array<{ text: string; tone: 'good' | 'warn' }> = []
    if (ui.hint) {
      keyPoints.push({
        text: ui.hint.replace(/^AI\s*建议[，,:：]?\s*/, ''),
        tone: 'good',
      })
    }
    for (const metric of secondary.slice(0, 2)) {
      const blob = `${metric.label}${metric.value}`
      if (!/拜访|过期|未签|待|沟通|框架/.test(blob) && metric.tone !== 'warn') continue
      let text = metric.value.includes(metric.label) ? metric.value : ''
      if (!text) {
        if (/拜访/.test(metric.label)) {
          text = `近 30 天已拜访 ${metric.value} 次`
          if (/截至/.test(metric.label)) {
            const until = metric.label.match(/截至\s*([0-9-]+)/)?.[1]
            if (until) text += `（截至 ${until}）`
          }
        } else if (/框架/.test(metric.label)) {
          text = `框架协议${metric.value}`
        } else {
          text = `${metric.label}：${metric.value}`
        }
      }
      keyPoints.push({
        text,
        tone: metric.tone === 'good' ? 'good' : 'warn',
      })
    }
    if (!keyPoints.length && ui.footnote) {
      keyPoints.push({ text: ui.footnote, tone: 'warn' })
    }
    const primaryAction = ui.actions?.[0]
    const runPrimaryAction = () => {
      if (!primaryAction) return
      if (
        (primaryAction.id === 'create_followup_task' || primaryAction.id === 'open_tasks') &&
        onCreateFollowupTask
      ) {
        onCreateFollowupTask(ui)
        return
      }
      if (primaryAction.id === 'open_account' && ui.accountKey && onOpenAccount) {
        onOpenAccount(ui.accountKey)
        return
      }
      if (primaryAction.id === 'open_opportunity' && onOpenOpportunity) {
        onOpenOpportunity()
      }
    }

    return (
      <div className="msg-ui msg-ui--account_pulse msg-ui--pulse-wrap">
        <div className="msg-ui--pulse-card">
          <div className="msg-ui__pulse-head">
            <div className="msg-ui__pulse-titles">
              {ui.title ? <p className="msg-ui__pulse-name">{ui.title}</p> : null}
              {subtitleParts.length ? (
                <p className="msg-ui__pulse-sub">{subtitleParts.join(' · ')}</p>
              ) : null}
            </div>
            {stageBadge ? <span className="msg-ui__pulse-badge">{stageBadge}</span> : null}
          </div>

          {primary.length > 0 ? (
            <div className="msg-ui__pulse-metrics" role="group" aria-label="关键指标">
              {primary.slice(0, 2).map((metric, index) => (
                <div
                  key={`${metric.label}-${metric.value}`}
                  className={`msg-ui__pulse-metric${index > 0 ? ' has-divider' : ''}`}
                >
                  <span className="msg-ui__pulse-metric-label">{metric.label}</span>
                  <span className="msg-ui__pulse-metric-value">{metric.value}</span>
                </div>
              ))}
            </div>
          ) : null}

          {keyPoints.length > 0 ? (
            <div className="msg-ui__pulse-points">
              <p className="msg-ui__pulse-points-label">跟进关键点</p>
              <ul>
                {keyPoints.slice(0, 3).map((point) => (
                  <li key={point.text} className={`msg-ui__pulse-point is-${point.tone}`}>
                    <span className="msg-ui__pulse-dot" aria-hidden />
                    <span>{point.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {opportunities.length > 1 ? (
            <div className="msg-ui__section">
              <p className="msg-ui__section-label">更多商机</p>
              <ul className="msg-ui__items">
                {opportunities.slice(1).map((item) => (
                  <li key={`${item.title}-${item.badge || ''}`} className="msg-ui__item">
                    <div className="msg-ui__item-main">
                      <span className="msg-ui__item-title">{item.title}</span>
                      {item.subtitle ? <span className="msg-ui__item-sub">{item.subtitle}</span> : null}
                    </div>
                    {item.badge ? <span className="msg-ui__item-badge">{item.badge}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {primaryAction ? (
            <button type="button" className="msg-ui__pulse-cta" onClick={runPrimaryAction}>
              <IconCalendar className="msg-ui__pulse-cta-icon" />
              <span>{primaryAction.label}</span>
              <IconChevronRight className="msg-ui__pulse-cta-arrow" />
            </button>
          ) : null}
        </div>

        {ui.originLabel || ui.footnote ? (
          <button
            type="button"
            className="msg-ui__pulse-foot"
            onClick={() => {
              if (ui.accountKey && onOpenAccount) onOpenAccount(ui.accountKey)
            }}
          >
            <IconPaperclip className="msg-ui__pulse-foot-icon" />
            <span>
              {[ui.originLabel, ui.footnote].filter(Boolean).join(' · ')}
            </span>
            <IconChevronRight className="msg-ui__pulse-foot-arrow" />
          </button>
        ) : null}
      </div>
    )
  }

  return (
    <div className={`msg-ui msg-ui--${ui.type}`}>
      {ui.title ? <p className="msg-ui__title">{ui.title}</p> : null}

      <MetricGrid metrics={primary} />
      <SecondaryMetrics metrics={secondary} />

      {opportunities.length > 0 ? (
        <div className="msg-ui__section">
          <p className="msg-ui__section-label">开放商机</p>
          <ul className="msg-ui__items">
            {opportunities.map((item) => (
              <li key={`${item.title}-${item.badge || ''}`} className="msg-ui__item">
                <div className="msg-ui__item-main">
                  <span className="msg-ui__item-title">{item.title}</span>
                  {item.subtitle ? <span className="msg-ui__item-sub">{item.subtitle}</span> : null}
                </div>
                {item.badge ? <span className="msg-ui__item-badge">{item.badge}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {contacts.length > 0 ? (
        <div className="msg-ui__section">
          <p className="msg-ui__section-label">联系人</p>
          <ul className="msg-ui__contacts">
            {contacts.map((item) => (
              <li key={`${item.title}-${item.badge || ''}`}>
                <ContactCard
                  name={item.title}
                  title={item.subtitle}
                  badge={item.badge && item.badge !== '联系人' ? item.badge : undefined}
                  compact
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {otherItems.length > 0 ? (
        <ul className="msg-ui__items">
          {otherItems.map((item) => (
            <li key={`${item.title}-${item.badge || ''}`} className="msg-ui__item">
              <div className="msg-ui__item-main">
                <span className="msg-ui__item-title">{item.title}</span>
                {item.subtitle ? <span className="msg-ui__item-sub">{item.subtitle}</span> : null}
              </div>
              {item.badge ? <span className="msg-ui__item-badge">{item.badge}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}

      <SectionsBlock sections={ui.sections} />

      {ui.unverifiedNotes ? (
        <p className="msg-ui__notes">
          <strong>未核实备注</strong>
          {ui.unverifiedNotes}
        </p>
      ) : null}

      {emailDraft ? <EmailDraftChip draft={emailDraft} onOpen={onOpenEmailDraft} /> : null}
      {emailSent ? <p className="msg-ui__email-sent">邮件已发送</p> : null}

      {ui.actions && ui.actions.length > 0 ? (
        <div className="msg-ui__actions">
          {ui.actions.map((action) => {
            if (action.id === 'open_account' && ui.accountKey && onOpenAccount) {
              return (
                <button
                  key={action.id}
                  type="button"
                  className="chat-action-link"
                  onClick={() => onOpenAccount(ui.accountKey!)}
                >
                  {action.label}
                  <span aria-hidden>→</span>
                </button>
              )
            }
            if (action.id === 'open_opportunity' && onOpenOpportunity) {
              return (
                <button
                  key={action.id}
                  type="button"
                  className="chat-action-link"
                  onClick={onOpenOpportunity}
                >
                  {action.label}
                  <span aria-hidden>→</span>
                </button>
              )
            }
            if (action.id === 'edit_send_email' && emailDraft && onOpenEmailDraft) {
              return (
                <button
                  key={action.id}
                  type="button"
                  className="chat-action-link"
                  onClick={() => onOpenEmailDraft(emailDraft)}
                >
                  {action.label}
                  <span aria-hidden>→</span>
                </button>
              )
            }
            return null
          })}
        </div>
      ) : null}
    </div>
  )
}
