/**
 * Mutable side-effect bag for Planner tool adapters.
 * Domain agents write here; the orchestrator reads after the tool loop.
 */
import type { AgentContext, AgentResult, PipelineState } from '../agentTypes.js'
import type { AgentMessage, AgentStep, DraftPayload, Intent } from '../../types.js'

export type SkillRunRecord = {
  tool: string
  intent: Intent | 'none'
  messageIds: string[]
  draftKeys: string[]
}

export type PlannerBag = {
  messages: AgentMessage[]
  drafts: DraftPayload[]
  usedTools: string[]
  toolSteps: AgentStep[]
  skillRuns: SkillRunRecord[]
  /** Last skill intent that produced meaningful CRM/work output. */
  primaryIntent: Intent | 'none'
  captureRan: boolean
  clarifyRan: boolean
}

export function createPlannerBag(): PlannerBag {
  return {
    messages: [],
    drafts: [],
    usedTools: [],
    toolSteps: [],
    skillRuns: [],
    primaryIntent: 'none',
    captureRan: false,
    clarifyRan: false,
  }
}

export function recordSkillRun(
  bag: PlannerBag,
  tool: string,
  intent: Intent | 'none',
  beforeMessageCount: number,
  beforeDraftCount: number,
): void {
  const newMessages = bag.messages.slice(beforeMessageCount)
  const newDrafts = bag.drafts.slice(beforeDraftCount)
  bag.skillRuns.push({
    tool,
    intent,
    messageIds: newMessages.map((m) => m.id),
    draftKeys: newDrafts.map((d) => d.idempotencyKey).filter(Boolean),
  })
}

export function mergeAgentResultIntoBag(
  bag: PlannerBag,
  ctx: AgentContext,
  result: AgentResult,
): void {
  if (result.messages?.length) bag.messages.push(...result.messages)
  for (const draft of result.drafts ?? []) {
    const idx = bag.drafts.findIndex((item) => item.idempotencyKey === draft.idempotencyKey)
    if (idx >= 0) bag.drafts[idx] = draft
    else bag.drafts.push(draft)
  }
  if (result.memoryPatch) Object.assign(ctx.memory, result.memoryPatch)
  if (result.statePatch) Object.assign(ctx.state, result.statePatch as Partial<PipelineState>)
  if (result.review) ctx.state.review = result.review
  if (result.mode) ctx.modes.add(result.mode)
}

export function summarizeForModel(value: unknown, max = 2500): unknown {
  try {
    const raw = JSON.stringify(value ?? null)
    if (raw.length <= max) return value
    return `${raw.slice(0, max)}…`
  } catch {
    return String(value).slice(0, max)
  }
}

export function digestAgentMessages(messages: AgentMessage[]): Array<{
  agent: string
  content: string
  title?: string
}> {
  return messages.slice(-4).map((message) => ({
    agent: message.agent_name,
    content: message.content.slice(0, 400),
    title: message.ui?.title,
  }))
}
