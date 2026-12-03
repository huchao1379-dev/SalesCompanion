/**
 * DomainAgent / clarify → ChatTool adapters for the Planner loop.
 */
import { z } from 'zod'
import type { ChatTool } from '../../llm/types.js'
import type { AgentContext, AgentResult } from '../agentTypes.js'
import type { AgentStep, Intent } from '../../types.js'
import { requireAgent } from '../registry.js'
import { buildClarifyReply } from '../clarify.js'
import {
  createPlannerBag,
  digestAgentMessages,
  mergeAgentResultIntoBag,
  recordSkillRun,
  summarizeForModel,
  type PlannerBag,
} from './plannerBag.js'

const emptyArgs = z.object({
  note: z.string().max(500).optional(),
  accountHint: z.string().max(120).optional(),
})

const clarifyArgs = z.object({
  reason: z.string().max(200).optional(),
  focus: z.enum(['capability', 'greeting', 'missing_info', 'ambiguous', 'none']).optional(),
  missingSlots: z.array(z.string().max(40)).max(6).optional(),
  questionHint: z.string().max(200).optional(),
})

export type PlannerSession = {
  ctx: AgentContext
  bag: PlannerBag
  sessionKey?: string
}

export function createPlannerSession(ctx: AgentContext): PlannerSession {
  return { ctx, bag: createPlannerBag(), sessionKey: ctx.sessionKey }
}

async function runAgentsSequential(
  session: PlannerSession,
  agentNames: string[],
  stepLabel: string,
  options?: { haltOnError?: boolean },
): Promise<{ results: AgentResult[]; error?: string }> {
  const results: AgentResult[] = []
  const haltOnError = options?.haltOnError !== false
  for (const name of agentNames) {
    const agent = requireAgent(name)
    const agentStarted = performance.now()
    try {
      const result = await agent.run(session.ctx)
      mergeAgentResultIntoBag(session.bag, session.ctx, result)
      results.push(result)
      session.bag.toolSteps.push({
        agentId: agent.name,
        agentName: agent.displayName,
        status: result.mode === 'heuristic' ? 'fallback' : 'ok',
        latencyMs: Math.round(performance.now() - agentStarted),
        summary:
          result.messages?.[0]?.content.slice(0, 100) ||
          result.fallbackReason ||
          agent.displayName,
        errorCode: result.fallbackReason?.slice(0, 120),
      })
      if (result.halt) break
    } catch (error) {
      const summary = error instanceof Error ? error.message.slice(0, 120) : 'agent failed'
      session.bag.toolSteps.push({
        agentId: agent.name,
        agentName: agent.displayName,
        status: 'error',
        latencyMs: Math.round(performance.now() - agentStarted),
        summary,
        errorCode: summary,
      })
      if (haltOnError) return { results, error: summary }
      // Non-fatal: continue remaining agents so planner can still finish.
    }
  }
  return { results }
}

function markTool(session: PlannerSession, toolName: string, intent: Intent | 'none') {
  session.bag.usedTools.push(toolName)
  if (intent !== 'none') session.bag.primaryIntent = intent
}

function skillParameters(extra?: Record<string, unknown>) {
  return {
    type: 'object',
    properties: {
      note: { type: 'string', description: '可选补充说明，默认用用户原话' },
      accountHint: { type: 'string', description: '可选客户名提示' },
      ...extra,
    },
    additionalProperties: false,
  }
}

export function makeSkillTool(params: {
  session: PlannerSession
  name: string
  description: string
  intent: Intent
  agents: string[]
  displayName: string
}): ChatTool {
  const { session, name, description, intent, agents, displayName } = params
  return {
    name,
    description,
    parameters: skillParameters(),
    inputSchema: emptyArgs,
    async execute(input) {
      const args = emptyArgs.parse(input ?? {})
      const started = performance.now()
      const utteranceBackup = session.ctx.utterance
      const beforeMessages = session.bag.messages.length
      const beforeDrafts = session.bag.drafts.length
      markTool(session, name, intent)
      if (args.accountHint?.trim()) {
        session.ctx.memory.accountName = args.accountHint.trim()
      }
      if (args.note?.trim()) {
        session.ctx.utterance = `${utteranceBackup}\n（Planner 补充：${args.note.trim()}）`
      }
      if (intent === 'capture_visit') session.bag.captureRan = true

      const skillStep: AgentStep = {
        agentId: name,
        agentName: displayName,
        status: 'ok',
        latencyMs: 0,
        summary: `调用 ${agents.join(' → ')}`,
      }
      session.bag.toolSteps.push(skillStep)

      try {
        // Capture must stop on first agent failure; other skills return error to the model.
        const haltOnError = intent === 'capture_visit'
        const { results, error } = await runAgentsSequential(session, agents, displayName, {
          haltOnError,
        })
        recordSkillRun(session.bag, name, intent, beforeMessages, beforeDrafts)
        skillStep.latencyMs = Math.round(performance.now() - started)
        if (error) {
          skillStep.status = 'error'
          skillStep.summary = error
          skillStep.errorCode = error
          return {
            ok: false,
            intent,
            error,
            partialResults: results.length,
            messages: digestAgentMessages(session.bag.messages.slice(-3)),
          }
        }
        skillStep.summary = `完成 ${agents.join('→')}（${results.length} 步）`
        const lastMessages = session.bag.messages.slice(-3)
        return summarizeForModel({
          ok: true,
          intent,
          drafts: session.bag.drafts.map((d) => ({
            kind: d.kind,
            id: d.id,
            accountName: 'accountName' in d ? d.accountName : undefined,
            syncStatus: d.syncStatus,
          })),
          messages: digestAgentMessages(lastMessages),
          memory: {
            accountId: session.ctx.memory.accountId || null,
            accountName: session.ctx.memory.accountName || null,
          },
          state: {
            hasActivity: Boolean(session.ctx.state.activity),
            hasAccount: Boolean(session.ctx.state.account),
            hasExtracted: Boolean(session.ctx.state.extracted),
          },
        })
      } catch (error) {
        recordSkillRun(session.bag, name, intent, beforeMessages, beforeDrafts)
        skillStep.status = 'error'
        skillStep.latencyMs = Math.round(performance.now() - started)
        skillStep.summary = error instanceof Error ? error.message.slice(0, 120) : 'failed'
        skillStep.errorCode = skillStep.summary
        // Never throw into chatWithTools — let the planner recover or finish.
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'skill failed',
        }
      } finally {
        session.ctx.utterance = utteranceBackup
      }
    },
  }
}

export function makeClarifyTool(session: PlannerSession): ChatTool {
  return {
    name: 'ask_clarify',
    description:
      '信息不足、打招呼、能力询问时向用户澄清反问。缺客户名/动作时优先用此工具，不要猜着写库。',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: '为何需要澄清' },
        focus: {
          type: 'string',
          enum: ['capability', 'greeting', 'missing_info', 'ambiguous', 'none'],
        },
        missingSlots: {
          type: 'array',
          items: { type: 'string' },
          description: '缺失槽位，如 account / action',
        },
        questionHint: { type: 'string', description: '希望强调的问题' },
      },
      additionalProperties: false,
    },
    inputSchema: clarifyArgs,
    async execute(input) {
      const args = clarifyArgs.parse(input ?? {})
      const started = performance.now()
      const beforeMessages = session.bag.messages.length
      const beforeDrafts = session.bag.drafts.length
      markTool(session, 'ask_clarify', 'clarify')
      session.bag.clarifyRan = true
      const clarify = await buildClarifyReply(session.ctx.utterance, {
        reason: args.reason || args.questionHint,
        focus: args.focus || 'missing_info',
        missingSlots: args.missingSlots || [],
        history: session.ctx.history,
        memory: session.ctx.memory,
        knownAccounts: (session.ctx.knownAccounts || []).map((a) => a.name),
      })
      session.ctx.modes.add(clarify.mode)
      // Clarify replaces prior prose so the user only sees the question.
      session.bag.messages = [clarify.message]
      recordSkillRun(session.bag, 'ask_clarify', 'clarify', beforeMessages, beforeDrafts)
      // Fix skillRuns message ids after replace.
      const last = session.bag.skillRuns[session.bag.skillRuns.length - 1]
      if (last) last.messageIds = [clarify.message.id]
      session.bag.toolSteps.push({
        agentId: 'Clarify',
        agentName: '澄清 Agent',
        status: clarify.mode === 'heuristic' ? 'fallback' : 'ok',
        latencyMs: Math.round(performance.now() - started),
        summary: clarify.message.content.slice(0, 100),
        errorCode: clarify.llmError?.slice(0, 120),
      })
      return {
        ok: true,
        clarified: true,
        replyPreview: clarify.message.content.slice(0, 400),
      }
    },
  }
}

/** Fan-out helper for query_account (profile + opportunity pulse). */
export function makeQueryAccountTool(session: PlannerSession): ChatTool {
  return makeSkillTool({
    session,
    name: 'run_query_account',
    description: '查询点名客户的画像、信用、近访与开放商机。需要客户名或对话记忆中的客户。',
    intent: 'query_account',
    agents: ['AccountProfile', 'OpportunityPulse'],
    displayName: '客户画像技能',
  })
}
