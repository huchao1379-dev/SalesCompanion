import { useEffect, useRef, useState } from 'react'
import type { WorkflowRun, WorkflowStep } from '../../agents/types'
import { WorkflowCompletionSummary } from './WorkflowCompletionSummary'
import { WorkflowProgress } from './WorkflowProgress'
import { WorkflowStepCard } from './WorkflowStepCard'
import './workflow.css'

type Props = {
  workflow: WorkflowRun
  busy?: boolean
  onChange: (next: WorkflowRun) => void
  onConfirmStep: (step: WorkflowStep, payload: unknown) => Promise<void> | void
  onSkipStep: (step: WorkflowStep, reason?: string) => Promise<void> | void
  onRetryStep: (step: WorkflowStep) => Promise<void> | void
  onEditCompletedStep: (step: WorkflowStep, payload: unknown) => Promise<void> | void
}

function isExpandable(status: WorkflowStep['status']) {
  return status === 'ready' || status === 'saving' || status === 'failed' || status === 'needs_review'
}

function prefersReducedMotion() {
  if (typeof window === 'undefined' || !window.matchMedia) return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function isWorkflowComplete(workflow: WorkflowRun) {
  return (
    workflow.status === 'completed' ||
    workflow.status === 'partial' ||
    workflow.steps.every((step) => step.status === 'completed' || step.status === 'skipped')
  )
}

export function WorkflowRunCard({
  workflow,
  busy,
  onChange,
  onConfirmStep,
  onSkipStep,
  onRetryStep,
  onEditCompletedStep,
}: Props) {
  const [peekStepId, setPeekStepId] = useState<string | null>(null)
  const [localError, setLocalError] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const activeRef = useRef<HTMLDivElement | null>(null)
  const prevCurrentRef = useRef(workflow.currentStep)
  const wasDoneRef = useRef(false)

  const allDone = isWorkflowComplete(workflow)

  // When the run finishes, collapse step details; keep the plain summary visible.
  useEffect(() => {
    if (allDone && !wasDoneRef.current) {
      setDetailsOpen(false)
      setPeekStepId(null)
    }
    wasDoneRef.current = allDone
  }, [allDone, workflow.id, workflow.version])

  useEffect(() => {
    if (allDone && !detailsOpen) return
    if (prevCurrentRef.current === workflow.currentStep) return
    prevCurrentRef.current = workflow.currentStep
    const node = activeRef.current
    if (!node) return
    node.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'nearest',
    })
  }, [allDone, detailsOpen, workflow.currentStep, workflow.version])

  const patchStepPayload = (stepId: string, payload: unknown) => {
    onChange({
      ...workflow,
      steps: workflow.steps.map((step) => (step.id === stepId ? { ...step, payload } : step)),
    })
  }

  const downstreamExecuted = (stepIndex: number) =>
    workflow.steps
      .slice(stepIndex + 1)
      .some((step) => step.status === 'completed' || step.status === 'skipped')

  const stepsBlock = (
    <div className="wf-run__steps">
      {workflow.steps.map((step, index) => {
        const active = isExpandable(step.status)
        return (
          <div key={step.id} ref={active ? activeRef : undefined}>
            <WorkflowStepCard
              step={step}
              stepIndex={index + 1}
              busy={busy}
              expandedOverride={
                step.status === 'completed' || step.status === 'skipped'
                  ? peekStepId === step.id
                  : undefined
              }
              onToggleView={() =>
                setPeekStepId((prev) => (prev === step.id ? null : step.id))
              }
              upstreamEditBlocked={step.status === 'completed' && downstreamExecuted(index)}
              onPayloadChange={(payload) => patchStepPayload(step.id, payload)}
              onConfirm={() => {
                setLocalError('')
                void Promise.resolve(onConfirmStep(step, step.payload)).catch((error) => {
                  setLocalError(error instanceof Error ? error.message : '确认失败')
                })
              }}
              onSkip={
                step.kind === 'log_visit'
                  ? undefined
                  : () => {
                      setLocalError('')
                      void Promise.resolve(
                        onSkipStep(
                          step,
                          step.kind === 'update_opportunity'
                            ? '用户选择暂不更新'
                            : '用户选择稍后安排',
                        ),
                      ).catch((error) => {
                        setLocalError(error instanceof Error ? error.message : '跳过失败')
                      })
                    }
              }
              onRetry={() => {
                setLocalError('')
                void Promise.resolve(onRetryStep(step)).catch((error) => {
                  setLocalError(error instanceof Error ? error.message : '重试失败')
                })
              }}
              onRequestEditCompleted={() => {
                if (downstreamExecuted(index)) {
                  setLocalError('后续步骤已完成，不能静默修改上游。请新建修正动作。')
                  return
                }
                setLocalError('')
                void Promise.resolve(onEditCompletedStep(step, step.payload)).catch((error) => {
                  setLocalError(error instanceof Error ? error.message : '无法重新编辑')
                })
              }}
            />
          </div>
        )
      })}
    </div>
  )

  if (allDone) {
    return (
      <div className="wf-run-message" aria-label="拜访跟进已完成">
        <button
          type="button"
          className="wf-run-message__line"
          aria-expanded={detailsOpen}
          onClick={() => setDetailsOpen((open) => !open)}
        >
          <span>拜访跟进已完成</span>
          <span className="wf-run-message__hint">{detailsOpen ? '收起' : '展开详情'}</span>
        </button>

        {detailsOpen ? (
          <div className="wf-run-message__details">
            {localError ? (
              <p className="wf-step__error" role="alert">
                {localError}
              </p>
            ) : null}
            {stepsBlock}
          </div>
        ) : null}

        <WorkflowCompletionSummary workflow={workflow} plain />
      </div>
    )
  }

  return (
    <section className="wf-run" aria-label="拜访跟进工作流">
      <p className="wf-run__banner">已识别 3 个步骤，将按顺序处理</p>
      <WorkflowProgress workflow={workflow} />

      {localError ? (
        <p className="wf-step__error" role="alert">
          {localError}
        </p>
      ) : null}

      {stepsBlock}
    </section>
  )
}
