/**
 * Per-agent prompt versions — logged with every LLM / agent invocation.
 * Bump the matching key whenever that prompt's rules change.
 */

export const PROMPT_VERSIONS = {
  intent: 'intent@v5',
  clarify: 'clarify@v3',
  extract: 'extract@v2',
  accountProfile: 'accountProfile@v2',
  orderQuery: 'orderQuery@v2',
  workSummary: 'workSummary@v2',
  activityInsight: 'activityInsight@v2',
  opportunityInsight: 'opportunityInsight@v2',
  generalAssist: 'generalAssist@v2',
  compose: 'compose@v2',
  planner: 'planner@v2',
} as const

export type PromptAgentKey = keyof typeof PROMPT_VERSIONS

const AGENT_PROMPT_KEY: Record<string, PromptAgentKey> = {
  IntentRouter: 'intent',
  EntityExtract: 'extract',
  Clarify: 'clarify',
  AccountProfile: 'accountProfile',
  OrderQuery: 'orderQuery',
  WorkSummary: 'workSummary',
  ActivityInsight: 'activityInsight',
  OpportunityInsight: 'opportunityInsight',
  GeneralAssist: 'generalAssist',
  Orchestrator: 'compose',
  Compose: 'compose',
  Planner: 'planner',
}

export function promptVersion(agent: PromptAgentKey | string): string {
  if (agent in PROMPT_VERSIONS) {
    return PROMPT_VERSIONS[agent as PromptAgentKey]
  }
  const mapped = AGENT_PROMPT_KEY[agent]
  if (mapped) return PROMPT_VERSIONS[mapped]
  return `demo/${agent}`
}
