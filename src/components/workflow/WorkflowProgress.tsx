import type { WorkflowRun, WorkflowStep } from '../../agents/types'

type Props = {
  workflow: WorkflowRun
}

function stepClass(step: WorkflowStep, index: number, currentStep: number) {
  if (step.status === 'completed' || step.status === 'skipped') return 'is-done'
  if (step.status === 'locked') return 'is-locked'
  if (index + 1 === currentStep) return 'is-current'
  if (step.status === 'ready' || step.status === 'saving' || step.status === 'failed' || step.status === 'needs_review') {
    return 'is-current'
  }
  return 'is-locked'
}

export function WorkflowProgress({ workflow }: Props) {
  return (
    <ol className="wf-progress" aria-label="拜访跟进进度">
      {workflow.steps.map((step, index) => {
        const cls = stepClass(step, index, workflow.currentStep)
        return (
          <li key={step.id} className={`wf-progress__item ${cls}`}>
            <span className="wf-progress__dot" aria-hidden />
            <p className="wf-progress__label">
              {index + 1}. {step.title}
              {step.status === 'skipped' ? '（已跳过）' : ''}
            </p>
          </li>
        )
      })}
    </ol>
  )
}
