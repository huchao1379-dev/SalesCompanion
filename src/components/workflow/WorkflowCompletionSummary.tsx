import type {
  ActivityDraftPayload,
  FollowUpActivityPayload,
  OpportunityPatchProposal,
  WorkflowRun,
} from '../../agents/types'

type Props = {
  workflow: WorkflowRun
  /** Flat assistant-style text instead of a green summary card. */
  plain?: boolean
}

export function visitSummary(payload: unknown) {
  const draft = payload as ActivityDraftPayload | null
  if (!draft?.subject) return '拜访已记录'
  return `${draft.accountName || '客户'} · ${draft.subject}`
}

export function opportunitySummary(payload: unknown) {
  const proposal = payload as OpportunityPatchProposal | null
  if (!proposal) return '商机已处理'
  if (proposal.action === 'skip') return `暂不更新${proposal.skipReason ? `：${proposal.skipReason}` : ''}`
  if (proposal.action === 'create_new') return `已创建商机「${proposal.opportunityName || '新商机'}」`
  return `已更新商机「${proposal.opportunityName || proposal.opportunityId || ''}」`
}

export function followUpSummary(payload: unknown, status: string) {
  if (status === 'skipped') return '稍后安排下次拜访'
  const draft = payload as FollowUpActivityPayload | null
  if (!draft?.scheduledStart) return '预约已完成'
  const when = new Date(draft.scheduledStart)
  const label = Number.isNaN(when.getTime())
    ? draft.scheduledStart
    : when.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return `已预约 ${label}`
}

export function buildCompletionLines(workflow: WorkflowRun): string[] {
  const [step1, step2, step3] = workflow.steps
  return [
    `1. ${visitSummary(step1?.payload)} · 已保存`,
    `2. ${opportunitySummary(step2?.payload)}${step2?.status === 'skipped' ? '' : ' · 已完成'}`,
    `3. ${followUpSummary(step3?.payload, step3?.status || '')}`,
  ]
}

export function WorkflowCompletionSummary({ workflow, plain = false }: Props) {
  const skippedCount = workflow.steps.filter((step) => step.status === 'skipped').length
  const title =
    workflow.status === 'partial' || skippedCount > 0
      ? '拜访跟进已完成（含跳过项）'
      : '三步处理已完成'
  const lines = buildCompletionLines(workflow)

  if (plain) {
    return (
      <div className="wf-complete-plain" role="status">
        <p className="wf-complete-plain__lead">{title}：</p>
        {lines.map((line) => (
          <p key={line} className="wf-complete-plain__line">
            {line}
          </p>
        ))}
      </div>
    )
  }

  return (
    <div className="wf-complete" role="status">
      <p className="wf-complete__title">{title}</p>
      <ul className="wf-complete__list">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  )
}
