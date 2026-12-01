import { useMemo, useState } from 'react'
import type {
  ActivityDraftPayload,
  FollowUpActivityPayload,
  OpportunityPatchProposal,
  WorkflowStep,
} from '../../agents/types'
import { FollowUpScheduleForm } from './FollowUpScheduleForm'
import { OpportunityDiffForm } from './OpportunityDiffForm'
import { VisitReviewForm } from './VisitReviewForm'

type Props = {
  step: WorkflowStep
  stepIndex: number
  busy?: boolean
  expandedOverride?: boolean
  onToggleView?: () => void
  onPayloadChange: (payload: unknown) => void
  onConfirm: () => void
  onSkip?: () => void
  onRetry?: () => void
  onRequestEditCompleted?: () => void
  upstreamEditBlocked?: boolean
}

function isActiveStatus(status: WorkflowStep['status']) {
  return status === 'ready' || status === 'saving' || status === 'failed' || status === 'needs_review'
}

function summaryLine(step: WorkflowStep) {
  if (step.status === 'locked') return '待解锁'
  if (step.status === 'completed') return '已完成'
  if (step.status === 'skipped') return '已跳过'
  if (step.status === 'failed') return '失败，可重试'
  if (step.status === 'saving') return '保存中…'
  if (step.status === 'needs_review') return '需重新确认'
  return '待确认'
}

export function WorkflowStepCard({
  step,
  stepIndex,
  busy,
  expandedOverride,
  onToggleView,
  onPayloadChange,
  onConfirm,
  onSkip,
  onRetry,
  onRequestEditCompleted,
  upstreamEditBlocked,
}: Props) {
  const [peekOpen, setPeekOpen] = useState(false)
  const expanded =
    expandedOverride ??
    (isActiveStatus(step.status) || (peekOpen && (step.status === 'completed' || step.status === 'skipped')))
  const disabled = Boolean(busy) || step.status === 'saving' || step.status === 'locked'

  const confirmLabel = useMemo(() => {
    if (step.kind === 'log_visit') return '确认并记录拜访'
    if (step.kind === 'update_opportunity') {
      const action = (step.payload as OpportunityPatchProposal | null)?.action
      return action === 'create_new' ? '确认创建商机' : '确认更新商机'
    }
    return '确认预约'
  }, [step.kind, step.payload])

  if (step.status === 'locked') {
    return (
      <article className="wf-step is-locked">
        <div className="wf-step__summary">
          <div className="wf-step__summary-main">
            <p className="wf-step__title">
              {stepIndex}. {step.title}
            </p>
            <p className="wf-step__meta">未解锁</p>
          </div>
        </div>
      </article>
    )
  }

  const collapsed =
    (step.status === 'completed' || step.status === 'skipped') && !expanded

  if (collapsed) {
    return (
      <article className="wf-step is-done">
        <div className="wf-step__summary">
          <div className="wf-step__summary-main">
            <p className="wf-step__title">
              {stepIndex}. {step.title}
            </p>
            <p className="wf-step__meta">{summaryLine(step)}</p>
          </div>
          <button
            type="button"
            className="wf-step__view"
            onClick={() => {
              setPeekOpen(true)
              onToggleView?.()
            }}
          >
            查看
          </button>
        </div>
      </article>
    )
  }

  return (
    <article
      className={`wf-step${isActiveStatus(step.status) ? ' is-expanded' : ' is-done'}`}
      data-step-id={step.id}
    >
      <div className="wf-step__summary">
        <div className="wf-step__summary-main">
          <p className="wf-step__title">
            {stepIndex}. {step.title}
          </p>
          <p className="wf-step__meta">{summaryLine(step)}</p>
        </div>
        {(step.status === 'completed' || step.status === 'skipped') && peekOpen ? (
          <button
            type="button"
            className="wf-step__view"
            onClick={() => {
              setPeekOpen(false)
              onToggleView?.()
            }}
          >
            收起
          </button>
        ) : null}
      </div>

      <div className="wf-step__body">
        {upstreamEditBlocked ? (
          <p className="wf-notice" role="status">
            后续步骤已完成，不能静默修改上游。请新建修正动作。
          </p>
        ) : null}

        {step.kind === 'log_visit' ? (
          <VisitReviewForm
            value={step.payload as ActivityDraftPayload}
            disabled={disabled || step.status === 'completed'}
            onChange={onPayloadChange}
          />
        ) : null}

        {step.kind === 'update_opportunity' ? (
          <OpportunityDiffForm
            value={step.payload as OpportunityPatchProposal}
            disabled={disabled || step.status === 'completed' || step.status === 'skipped'}
            onChange={onPayloadChange}
          />
        ) : null}

        {step.kind === 'schedule_followup' ? (
          <FollowUpScheduleForm
            value={step.payload as FollowUpActivityPayload}
            disabled={disabled || step.status === 'completed' || step.status === 'skipped'}
            onChange={onPayloadChange}
          />
        ) : null}

        {step.error ? <p className="wf-step__error">{step.error}</p> : null}

        <div className="wf-step__actions">
          {isActiveStatus(step.status) ? (
            <>
              <button
                type="button"
                className="btn btn--primary"
                disabled={disabled}
                onClick={onConfirm}
              >
                {step.status === 'saving' ? '保存中…' : confirmLabel}
              </button>
              {step.kind !== 'log_visit' && onSkip ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={disabled}
                  onClick={onSkip}
                >
                  {step.kind === 'update_opportunity' ? '暂不更新' : '稍后安排'}
                </button>
              ) : null}
              {step.status === 'failed' && onRetry ? (
                <button
                  type="button"
                  className="btn btn--ghost"
                  disabled={disabled}
                  onClick={onRetry}
                >
                  重试
                </button>
              ) : null}
            </>
          ) : null}

          {step.status === 'completed' && step.kind === 'log_visit' && onRequestEditCompleted ? (
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy}
              onClick={onRequestEditCompleted}
            >
              重新修改
            </button>
          ) : null}
        </div>
      </div>
    </article>
  )
}
