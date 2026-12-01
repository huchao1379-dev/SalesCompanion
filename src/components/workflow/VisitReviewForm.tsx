import type { ActivityDraftPayload } from '../../agents/types'

const VISIT_TYPES = [
  { value: 'Visit', label: '上门拜访' },
  { value: 'Call', label: '电话沟通' },
  { value: 'Demo', label: '产品演示' },
  { value: 'FollowUp', label: '跟进回访' },
] as const

function toLocalInput(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromLocalInput(value: string) {
  if (!value) return undefined
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString()
}

type Props = {
  value: ActivityDraftPayload
  disabled?: boolean
  onChange: (next: ActivityDraftPayload) => void
}

export function VisitReviewForm({ value, disabled, onChange }: Props) {
  return (
    <div className="wf-form">
      <label>
        主题
        <input
          value={value.subject}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, subject: e.target.value })}
        />
      </label>
      <label>
        拜访类型
        <select
          value={value.visitType}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, visitType: e.target.value })}
        >
          {VISIT_TYPES.map((t) => (
            <option key={t.value} value={t.value}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        客户
        <input
          value={value.accountName}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, accountName: e.target.value })}
        />
      </label>
      <label>
        联系人
        <input
          value={value.contactName}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, contactName: e.target.value })}
        />
      </label>
      <label>
        摘要
        <textarea
          rows={3}
          value={value.summary}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, summary: e.target.value })}
        />
      </label>
      <div className="wf-form__row">
        <label>
          开始
          <input
            type="datetime-local"
            value={toLocalInput(value.scheduledStart || value.occurredAt)}
            disabled={disabled}
            onChange={(e) =>
              onChange({
                ...value,
                scheduledStart: fromLocalInput(e.target.value),
                occurredAt: fromLocalInput(e.target.value) || value.occurredAt,
              })
            }
          />
        </label>
        <label>
          下次跟进日期
          <input
            type="date"
            value={(value.followUpAt || '').slice(0, 10)}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, followUpAt: e.target.value })}
          />
        </label>
      </div>
    </div>
  )
}
