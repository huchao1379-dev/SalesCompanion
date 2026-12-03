/**
 * Autonomous-turn message selection: clarify > capture > skill cards > planner final.
 */
import type { AgentMessage, DraftPayload, Intent, WorkflowRun } from '../../types.js'
import type { PlannerOutput } from './planner.agent.js'
import type { PlannerBag, SkillRunRecord } from './plannerBag.js'
import { messageFromPlannerFinal } from './planner.agent.js'

const USER_VISIBLE_SKILL_TOOLS = new Set([
  'run_capture_visit',
  'run_query_account',
  'run_list_accounts',
  'run_query_order',
  'run_work_summary',
  'run_general_assist',
  'ask_clarify',
])

/** Deduplicate by agent_id, keeping the latest message for each agent. */
export function dedupeMessagesByAgent(messages: AgentMessage[]): AgentMessage[] {
  const byAgent = new Map<string, AgentMessage>()
  const order: string[] = []
  for (const message of messages) {
    const key = message.agent_id || message.agent_name || message.id
    if (!byAgent.has(key)) order.push(key)
    byAgent.set(key, message)
  }
  return order.map((key) => byAgent.get(key)!).filter(Boolean)
}

export function visibleSkillRuns(bag: PlannerBag): SkillRunRecord[] {
  return bag.skillRuns.filter((run) => USER_VISIBLE_SKILL_TOOLS.has(run.tool))
}

export function patchFollowUps(
  messages: AgentMessage[],
  followUps?: string[],
): AgentMessage[] {
  if (!followUps?.length || !messages.length) return messages
  const last = messages[messages.length - 1]
  if (!last?.ui || last.ui.followUps?.length) return messages
  const next = [...messages]
  next[next.length - 1] = {
    ...last,
    ui: { ...last.ui, followUps, examples: followUps },
  }
  return next
}

export type AutonomousMessageSelection = {
  messages: AgentMessage[]
  drafts: DraftPayload[]
  workflow?: WorkflowRun
  /** True when caller should run query_account compose on bag.messages */
  needsAccountCompose: boolean
  /** True when ≥2 user-visible skills ran and we should synthesize one overview */
  needsMultiSkillCompose: boolean
}

/**
 * Pick which messages to show after a successful planner loop.
 * Capture mounting is done by the caller when `captureRan` (passed mounted result).
 */
export function selectAutonomousMessages(params: {
  bag: PlannerBag
  final: PlannerOutput
  intent: Intent
  mounted?: {
    messages: AgentMessage[]
    drafts: DraftPayload[]
    workflow?: WorkflowRun
  }
}): AutonomousMessageSelection {
  const { bag, final, intent, mounted } = params
  const visible = visibleSkillRuns(bag)

  // 1. Clarify-only (no drafts)
  if (bag.clarifyRan && bag.drafts.length === 0 && !bag.captureRan) {
    const clarifyMsgs = bag.messages.filter(
      (m) => m.agent_id === 'Orchestrator' || m.ui?.type === 'clarify' || /澄清/.test(m.agent_name),
    )
    const messages = clarifyMsgs.length ? clarifyMsgs : bag.messages.slice(-1)
    return {
      messages: messages.length
        ? messages
        : [messageFromPlannerFinal(final, 'clarify', bag.usedTools)],
      drafts: [],
      needsAccountCompose: false,
      needsMultiSkillCompose: false,
    }
  }

  // 2. Capture / workflow
  if (intent === 'capture_visit' || bag.captureRan) {
    const messages = mounted?.messages.length
      ? mounted.messages
      : bag.messages.length
        ? dedupeMessagesByAgent(bag.messages)
        : [messageFromPlannerFinal(final, 'capture_visit', bag.usedTools)]
    return {
      messages,
      drafts: mounted?.drafts ?? bag.drafts,
      workflow: mounted?.workflow,
      needsAccountCompose: false,
      needsMultiSkillCompose: false,
    }
  }

  // 3. Multi user-visible skills → compose later
  if (visible.length >= 2 && bag.messages.length) {
    return {
      messages: dedupeMessagesByAgent(bag.messages),
      drafts: bag.drafts,
      needsAccountCompose: false,
      needsMultiSkillCompose: true,
    }
  }

  // 4. Single query_account → account compose
  if (intent === 'query_account' && bag.messages.length) {
    return {
      messages: dedupeMessagesByAgent(bag.messages),
      drafts: bag.drafts,
      needsAccountCompose: true,
      needsMultiSkillCompose: false,
    }
  }

  // 5. Other skill cards
  if (bag.messages.length) {
    return {
      messages: patchFollowUps(dedupeMessagesByAgent(bag.messages), final.followUps),
      drafts: bag.drafts,
      needsAccountCompose: false,
      needsMultiSkillCompose: false,
    }
  }

  // 6. Planner prose only
  return {
    messages: [messageFromPlannerFinal(final, intent, bag.usedTools)],
    drafts: bag.drafts,
    needsAccountCompose: false,
    needsMultiSkillCompose: false,
  }
}
