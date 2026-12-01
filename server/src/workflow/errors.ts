import type { WorkflowRun } from '../types.js'

export class WorkflowError extends Error {
  readonly status: number
  readonly code: string
  /** Latest workflow snapshot when the failure already persisted a newer version. */
  readonly workflow?: WorkflowRun

  constructor(status: number, code: string, message: string, workflow?: WorkflowRun) {
    super(message)
    this.name = 'WorkflowError'
    this.status = status
    this.code = code
    this.workflow = workflow
  }
}

export function isWorkflowError(error: unknown): error is WorkflowError {
  return error instanceof WorkflowError
}
