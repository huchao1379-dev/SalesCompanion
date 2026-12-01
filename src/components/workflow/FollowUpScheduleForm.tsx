import type { FollowUpActivityPayload } from '../../agents/types'

function toLocalInput(iso?: string) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function fromLocalInput(value: string) {
  if (!value) return ''
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? '' : d.toISOString()
}

type Props = {
  value: FollowUpActivityPayload
  disabled?: boolean
  onChange: (next: FollowUpActivityPayload) => void
}

export function FollowUpScheduleForm({ value, disabled, onChange }: Props) {
  const needsTime = !value.scheduledStart || Boolean(value.dateOnly)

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
        客户
        <input value={value.accountName} disabled readOnly />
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
        预约开始（必填具体时间）
        <input
          type="datetime-local"
          value={toLocalInput(value.scheduledStart)}
          disabled={disabled}
          onChange={(e) =>
            onChange({
              ...value,
              scheduledStart: fromLocalInput(e.target.value),
              dateOnly: false,
            })
          }
        />
      </label>
      {needsTime ? (
        <p className="wf-form__hint" role="status">
          {value.followUpAt
            ? `已识别日期 ${value.followUpAt.slice(0, 10)}，请选择具体时刻后再确认预约。`
            : '请选择具体预约时间，系统不会自行猜测时刻。'}
        </p>
      ) : null}
      <label>
        摘要
        <textarea
          rows={3}
          value={value.summary}
          disabled={disabled}
          onChange={(e) => onChange({ ...value, summary: e.target.value })}
        />
      </label>
    </div>
  )
}
