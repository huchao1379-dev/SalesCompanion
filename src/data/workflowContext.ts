import type { WorkflowRun } from '../agents/types'

export const ACTIVE_WORKFLOW_ID_KEY = 'activeWorkflowId'
export const ACTIVE_WORKFLOW_JSON_KEY = 'activeWorkflowJson'
/** Chat message that owns the pinned visit card (keeps it in history, not under later turns). */
export const ACTIVE_WORKFLOW_MESSAGE_KEY = 'activeWorkflowMessageId'

export function readActiveWorkflow(context: Record<string, string>): WorkflowRun | undefined {
  const raw = context[ACTIVE_WORKFLOW_JSON_KEY]
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as WorkflowRun
    if (!parsed || parsed.type !== 'visit_followup' || !Array.isArray(parsed.steps)) return undefined
    return parsed
  } catch {
    return undefined
  }
}

export function readActiveWorkflowMessageId(context: Record<string, string>): string | undefined {
  const id = context[ACTIVE_WORKFLOW_MESSAGE_KEY]?.trim()
  return id || undefined
}

export function writeActiveWorkflow(
  context: Record<string, string>,
  workflow: WorkflowRun,
  messageId?: string,
): Record<string, string> {
  const next: Record<string, string> = {
    ...context,
    [ACTIVE_WORKFLOW_ID_KEY]: workflow.id,
    [ACTIVE_WORKFLOW_JSON_KEY]: JSON.stringify(workflow),
  }
  const anchor = messageId?.trim() || context[ACTIVE_WORKFLOW_MESSAGE_KEY]
  if (anchor) next[ACTIVE_WORKFLOW_MESSAGE_KEY] = anchor
  return next
}

export function clearActiveWorkflow(context: Record<string, string>): Record<string, string> {
  const next = { ...context }
  delete next[ACTIVE_WORKFLOW_ID_KEY]
  delete next[ACTIVE_WORKFLOW_JSON_KEY]
  delete next[ACTIVE_WORKFLOW_MESSAGE_KEY]
  return next
}
