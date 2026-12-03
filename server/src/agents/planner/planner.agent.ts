/**
 * Autonomous Planner — tool-loop orchestration over Domain Agents + CRM/web tools.
 */
import { z } from 'zod'
import {
  activeChatProvider,
  activeLlmModelLabel,
  activeLlmModelName,
  chatProviderLabel,
  hasLlm,
} from '../../config.js'
import {
  chatWithTools,
  llmSuccessMode,
  parseJsonLenient,
  parseStructuredJson,
} from '../../llm/deepseek.js'
import type { LlmSuccessMode } from '../../llm/types.js'
import { nowIsoInZone } from '../../util/datetime.js'
import type { AgentContext } from '../agentTypes.js'
import type { AgentMessage, AgentStep, DraftPayload, Intent } from '../../types.js'
import { looksLikeModelQuestion } from '../modelQuestion.js'
import { promptVersion } from '../prompts/versions.js'
import { buildPlannerSystem } from './plannerPrompt.js'
import { createPlannerSession, type PlannerSession } from './toolAdapters.js'
import { buildPlannerTools } from './plannerTools.js'
import type { PlannerBag } from './plannerBag.js'

const plannerIntentEnum = z.enum([
  'capture_visit',
  'query_account',
  'list_accounts',
  'query_order',
  'work_summary',
  'general_assist',
  'clarify',
  'none',
])

const plannerOutputSchema = z.object({
  answer: z.string().min(1),
  title: z.string().optional(),
  // GLM 等模型常多给几条；先收成最多 4 条，避免整段 JSON 校验失败后被当成正文。
  followUps: z
    .array(z.string())
    .optional()
    .transform((items) =>
      (items || [])
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .map((item) => item.slice(0, 80))
        .slice(0, 4),
    ),
  usedTools: z
    .array(z.string())
    .optional()
    .transform((items) => (items || []).map(String).filter(Boolean).slice(0, 20)),
  primaryIntent: plannerIntentEnum.optional(),
  confidence: z.number().min(0).max(1).optional(),
})

export type PlannerOutput = z.infer<typeof plannerOutputSchema>

export type PlannerRunResult = {
  ok: true
  mode: LlmSuccessMode
  session: PlannerSession
  bag: PlannerBag
  final: PlannerOutput
  steps: AgentStep[]
  intent: Intent
  plannerLatencyMs: number
}

export type PlannerRunFailure = {
  ok: false
  error: string
  steps: AgentStep[]
  session?: PlannerSession
  bag?: PlannerBag
  plannerLatencyMs: number
}

function uid(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`
}

export function resolveIntent(bag: PlannerBag, final: PlannerOutput): Intent {
  if (bag.captureRan) return 'capture_visit'
  if (bag.clarifyRan && bag.messages.length && bag.drafts.length === 0) return 'clarify'
  if (final.primaryIntent && final.primaryIntent !== 'none') return final.primaryIntent
  if (bag.primaryIntent !== 'none') return bag.primaryIntent
  return 'general_assist'
}

function modelIdentityAnswer(): PlannerOutput {
  const modelId = activeLlmModelName()
  const modelLabel = activeLlmModelLabel()
  const provider = chatProviderLabel(activeChatProvider())
  const answer = hasLlm()
    ? `当前底层聊天模型是 ${modelId}${modelLabel !== modelId ? `（${modelLabel}）` : ''}，厂商 ${provider}。我是销售 Copilot 助手。`
    : `当前未配置聊天模型，走规则/启发式回复（${modelLabel}）。我是销售 Copilot 助手。`
  return {
    answer,
    title: '当前模型',
    confidence: 0.95,
    primaryIntent: 'general_assist',
    followUps: [],
    usedTools: [],
  }
}

function coercePlannerFinal(value: unknown): PlannerOutput | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const answer = typeof record.answer === 'string' ? record.answer.trim() : ''
  if (!answer) return null

  const followUps = Array.isArray(record.followUps)
    ? record.followUps
        .map((item) => String(item || '').trim())
        .filter(Boolean)
        .map((item) => item.slice(0, 80))
        .slice(0, 4)
    : undefined
  const usedTools = Array.isArray(record.usedTools)
    ? record.usedTools.map(String).filter(Boolean).slice(0, 20)
    : undefined
  const intentRaw = typeof record.primaryIntent === 'string' ? record.primaryIntent : undefined
  const primaryIntent = intentRaw
    ? plannerIntentEnum.safeParse(intentRaw).success
      ? (intentRaw as z.infer<typeof plannerIntentEnum>)
      : undefined
    : undefined
  const confidence =
    typeof record.confidence === 'number' && Number.isFinite(record.confidence)
      ? Math.min(1, Math.max(0, record.confidence))
      : undefined

  return plannerOutputSchema.parse({
    answer,
    title: typeof record.title === 'string' ? record.title : undefined,
    followUps,
    usedTools,
    primaryIntent,
    confidence,
  })
}

/** Parse Planner final JSON; never dump raw JSON blobs into the chat bubble. */
export function parsePlannerFinal(raw: string): PlannerOutput {
  try {
    return parseStructuredJson(raw, plannerOutputSchema)
  } catch {
    // Soft recovery when schema rejects nearly-valid JSON (extra followUps, etc.).
    try {
      const recovered = coercePlannerFinal(parseJsonLenient(raw))
      if (recovered) return recovered
    } catch {
      /* continue */
    }

    const text = String(raw || '').trim()
    // Prefer extracting "answer" over showing the whole JSON object.
    const answerMatch = text.match(/"answer"\s*:\s*"((?:\\.|[^"\\])*)"/)
    if (answerMatch?.[1]) {
      const answer = answerMatch[1]
        .replace(/\\n/g, '\n')
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, '\\')
        .trim()
      if (answer) {
        return {
          answer: answer.slice(0, 4000),
          confidence: 0.55,
          primaryIntent: 'none',
          followUps: [],
          usedTools: [],
        }
      }
    }
    if (text.length >= 1 && !/^\s*\{/.test(text)) {
      return {
        answer: text.slice(0, 4000),
        confidence: 0.55,
        primaryIntent: 'none',
        followUps: [],
        usedTools: [],
      }
    }
    throw new Error('Planner final output empty')
  }
}

export async function runPlanner(params: {
  ctx: AgentContext
  attachmentsSummary?: string
}): Promise<PlannerRunResult | PlannerRunFailure> {
  const started = performance.now()
  const session = createPlannerSession(params.ctx)
  const tools = buildPlannerTools(session)
  const steps: AgentStep[] = []

  // Deterministic identity — never spend tool rounds guessing the model name.
  if (looksLikeModelQuestion(params.ctx.utterance)) {
    const final = modelIdentityAnswer()
    const plannerLatencyMs = Math.round(performance.now() - started)
    const mode = hasLlm() ? llmSuccessMode() : ('deepseek' as LlmSuccessMode)
    if (hasLlm()) params.ctx.modes.add(mode)
    else params.ctx.modes.add('heuristic')
    steps.push({
      agentId: 'Planner',
      agentName: '自主规划',
      status: 'ok',
      latencyMs: plannerLatencyMs,
      summary: `autonomous · general_assist · tools=none · model-identity`,
    })
    return {
      ok: true,
      mode: hasLlm() ? mode : 'deepseek',
      session,
      bag: session.bag,
      final,
      steps,
      intent: 'general_assist',
      plannerLatencyMs,
    }
  }

  const payload = {
    utterance: params.ctx.utterance,
    now: nowIsoInZone(),
    timezone: 'Asia/Shanghai',
    locale: params.ctx.locale || 'zh-CN',
    conversation: {
      accountId: params.ctx.memory.accountId || null,
      accountName: params.ctx.memory.accountName || null,
      lastIntent: params.ctx.memory.lastIntent || null,
      recentTurns: (params.ctx.history || []).slice(-6).map((turn) => ({
        role: turn.role,
        agent_name: turn.agentName,
        content: turn.content.slice(0, 240),
      })),
    },
    knownAccounts: (params.ctx.knownAccounts || []).map((account) => ({
      id: account.id,
      name: account.name,
      aliases: account.aliases || [],
    })),
    attachmentsSummary: params.attachmentsSummary || null,
    llmModel: {
      modelId: activeLlmModelName(),
      modelLabel: activeLlmModelLabel(),
      llmEnabled: hasLlm(),
    },
  }

  try {
    const { finalText, toolResults, mode } = await chatWithTools({
      system: buildPlannerSystem(),
      user: JSON.stringify(payload),
      tools,
      temperature: 0.2,
      maxTokens: 1600,
      maxToolRounds: 8,
    })

    const final = parsePlannerFinal(finalText)
    const intent = resolveIntent(session.bag, final)
    const plannerLatencyMs = Math.round(performance.now() - started)
    const toolNames = toolResults.map((t) => t.name).join(',') || 'none'

    steps.push({
      agentId: 'Planner',
      agentName: '自主规划',
      status: 'ok',
      latencyMs: plannerLatencyMs,
      summary: `autonomous · ${intent} · tools=${toolNames}`,
    })
    steps.push(...session.bag.toolSteps)

    for (const name of final.usedTools || []) {
      if (!session.bag.usedTools.includes(name)) session.bag.usedTools.push(name)
    }

    params.ctx.modes.add(mode)

    return {
      ok: true,
      mode,
      session,
      bag: session.bag,
      final,
      steps,
      intent,
      plannerLatencyMs,
    }
  } catch (error) {
    const plannerLatencyMs = Math.round(performance.now() - started)
    const message = error instanceof Error ? error.message : 'planner failed'
    steps.push({
      agentId: 'Planner',
      agentName: '自主规划',
      status: 'error',
      latencyMs: plannerLatencyMs,
      summary: message.slice(0, 160),
      errorCode: message.slice(0, 120),
    })
    steps.push(...session.bag.toolSteps)
    return {
      ok: false,
      error: message,
      steps,
      session,
      bag: session.bag,
      plannerLatencyMs,
    }
  }
}

/** Build a plain assistant message from Planner final JSON when skills left no cards. */
export function messageFromPlannerFinal(
  final: PlannerOutput,
  intent: Intent,
  usedTools: string[],
): AgentMessage {
  const isModelIdentity =
    final.title === '当前模型' || /底层聊天模型|当前未配置聊天模型/.test(final.answer || '')
  const modelId = activeLlmModelName()
  const modelLabel = activeLlmModelLabel()

  return {
    id: uid('msg'),
    role: 'assistant',
    agent_id: 'Planner',
    agent_name: '销售 Copilot',
    content: final.answer,
    sources: [{ kind: 'other', label: 'Planner', ref: 'planner' }],
    confidence: final.confidence ?? 0.72,
    confidence_kind: 'answer',
    agent_chain: ['Orchestrator', 'Planner', ...usedTools.slice(0, 6)],
    createdAt: new Date().toISOString(),
    // Model-identity already answers in prose — attach a filled metric strip, never a title-only shell.
    ui:
      intent === 'clarify'
        ? {
            type: 'clarify',
            title: final.title || '需要补充一点信息',
            followUps: final.followUps,
            examples: final.followUps,
            tone: 'info',
          }
        : isModelIdentity
          ? {
              type: 'general_assist',
              title: '当前模型',
              metrics: [
                { label: '显示名', value: modelLabel || modelId || '未知', tone: 'accent' },
                { label: '厂商', value: chatProviderLabel(activeChatProvider()), tone: 'good' },
                {
                  label: 'modelId',
                  value: modelId || 'heuristic',
                  tone: 'neutral',
                  priority: 'secondary',
                },
              ],
              sections: [
                {
                  heading: '说明',
                  bullets: [
                    {
                      text: hasLlm()
                        ? '可在标题栏模型名称处切换厂商与模型，无需修改环境变量。'
                        : '当前未配置聊天模型 Key，回复来自本地规则模板。',
                    },
                  ],
                },
              ],
              tone: 'info',
            }
          : {
              type: 'general_assist',
              title: final.title || '助手答复',
              body: final.answer,
              followUps: final.followUps,
              examples: final.followUps,
              tone: 'info',
            },
  }
}

export function plannerPromptVersion() {
  return promptVersion('planner')
}

export type { PlannerBag, DraftPayload }
