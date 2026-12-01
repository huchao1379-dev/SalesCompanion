import type { OpportunityPatchProposal, ReviewFinding } from '../../agents/types'

const STAGE_LABEL: Record<string, string> = {
  Identify: '识别',
  Qualify: '资格确认',
  Propose: '方案报价',
  Negotiate: '谈判',
  Closed: '成交',
}

function stageText(stage?: string) {
  if (!stage) return '—'
  return STAGE_LABEL[stage] || stage
}

function money(value?: number) {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—'
  return `¥${value.toLocaleString('zh-CN')}`
}

function qty(value?: number) {
  if (value == null || !Number.isFinite(value) || value <= 0) return '—'
  return `${value} 台`
}

function DiffRow({
  label,
  before,
  after,
}: {
  label: string
  before?: string
  after?: string
}) {
  const left = before || '—'
  const right = after || '—'
  if (left === right && left === '—') return null
  return (
    <div className="wf-diff__row">
      <span className="wf-diff__label">{label}</span>
      <span className="wf-diff__change">
        <span className="is-before">{left}</span>
        <span className="is-arrow" aria-hidden>
          →
        </span>
        <span>{right}</span>
      </span>
    </div>
  )
}

function severityLabel(severity: ReviewFinding['severity']) {
  if (severity === 'block') return '阻断'
  if (severity === 'warn') return '提醒'
  return '建议'
}

type Props = {
  value: OpportunityPatchProposal
  disabled?: boolean
  onChange: (next: OpportunityPatchProposal) => void
}

export function OpportunityDiffForm({ value, disabled, onChange }: Props) {
  const actionLabel =
    value.action === 'create_new'
      ? '建议新建商机'
      : value.action === 'skip'
        ? '暂不更新'
        : '建议更新既有商机'

  return (
    <div className="wf-diff">
      <div className="wf-diff__head">
        <strong>{value.opportunityName || '商机更新建议'}</strong>
        <span className="wf-diff__action">{actionLabel}</span>
      </div>

      {value.action !== 'skip' ? (
        <>
          <DiffRow
            label="阶段"
            before={stageText(value.before?.stage)}
            after={stageText(value.after?.stage)}
          />
          <DiffRow
            label="数量"
            before={qty(value.before?.quantity)}
            after={qty(value.after?.quantity)}
          />
          <DiffRow
            label="预计金额"
            before={money(value.before?.estimatedValue)}
            after={money(value.after?.estimatedValue)}
          />
          <DiffRow
            label="预计成交"
            before={value.before?.closeDate || '—'}
            after={value.after?.closeDate || '—'}
          />
          <DiffRow label="下一动作" before="—" after={value.after?.nextAction || '—'} />
        </>
      ) : (
        <p className="wf-form__hint">{value.skipReason || '本次不修改商机。'}</p>
      )}

      {value.action === 'update_existing' ? (
        <div className="wf-form">
          <div className="wf-form__row">
            <label>
              阶段
              <select
                value={value.after?.stage || value.before?.stage || 'Identify'}
                disabled={disabled}
                onChange={(e) =>
                  onChange({
                    ...value,
                    after: { ...value.after, stage: e.target.value },
                  })
                }
              >
                {Object.entries(STAGE_LABEL).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              数量
              <input
                type="number"
                value={value.after?.quantity ?? ''}
                disabled={disabled}
                onChange={(e) =>
                  onChange({
                    ...value,
                    after: {
                      ...value.after,
                      quantity: Number(e.target.value) || 0,
                    },
                  })
                }
              />
            </label>
          </div>
        </div>
      ) : null}

      {value.findings?.length ? (
        <ul className="wf-findings" aria-label="督导发现">
          {value.findings.map((finding) => (
            <li
              key={`${finding.code}-${finding.message}`}
              className={`wf-finding wf-finding--${finding.severity}`}
            >
              <span className="wf-finding__badge">{severityLabel(finding.severity)}</span>
              <span>{finding.message}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
