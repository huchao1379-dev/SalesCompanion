/**
 * Conversation contextJson helpers for the active WorkflowRun.
 * Keeps parse/stringify out of routes and agents so a future Workflow table
 * can replace these keys without rewriting callers.
 */
import type { WorkflowRun } from '../types.js'

export const ACTIVE_WORKFLOW_ID_KEY = 'activeWorkflowId'
export const ACTIVE_WORKFLOW_JSON_KEY = 'activeWorkflowJson'

export type ConversationContextBag = Record<string, string>

export function parseConversationContext(raw: string | null | undefined): ConversationContextBag {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: ConversationContextBag = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'string') out[key] = value
      else if (value == null) continue
      else out[key] = String(value)
    }
    return out
  } catch {
    return {}
  }
}

export function serializeConversationContext(ctx: ConversationContextBag): string {
  return JSON.stringify(ctx)
}

export function readActiveWorkflow(ctx: ConversationContextBag): WorkflowRun | undefined {
  const raw = ctx[ACTIVE_WORKFLOW_JSON_KEY]
  if (!raw) return undefined
  try {
    const parsed = JSON.parse(raw) as WorkflowRun
    if (!parsed || typeof parsed !== 'object' || parsed.type !== 'visit_followup') return undefined
    if (!parsed.id || !Array.isArray(parsed.steps)) return undefined
    return parsed
  } catch {
    return undefined
  }
}

export function writeActiveWorkflow(
  ctx: ConversationContextBag,
  workflow: WorkflowRun,
): ConversationContextBag {
  return {
    ...ctx,
    [ACTIVE_WORKFLOW_ID_KEY]: workflow.id,
    [ACTIVE_WORKFLOW_JSON_KEY]: JSON.stringify(workflow),
  }
}

export function clearActiveWorkflow(ctx: ConversationContextBag): ConversationContextBag {
  const next = { ...ctx }
  delete next[ACTIVE_WORKFLOW_ID_KEY]
  delete next[ACTIVE_WORKFLOW_JSON_KEY]
  return next
}

export function getActiveWorkflowId(ctx: ConversationContextBag): string | undefined {
  return ctx[ACTIVE_WORKFLOW_ID_KEY] || undefined
}
