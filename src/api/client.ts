import type { DraftPayload, WorkflowRun } from '../agents/types'

const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/$/, '') || '/api'
/** Optional shared secret; must match server API_ACCESS_TOKEN when that is set. */
const API_ACCESS_TOKEN =
  (import.meta.env.VITE_API_ACCESS_TOKEN as string | undefined)?.trim() || ''
const CAPABILITY_CACHE_MS = 60_000

function authHeaders(): Record<string, string> {
  if (!API_ACCESS_TOKEN) return {}
  return { Authorization: `Bearer ${API_ACCESS_TOKEN}` }
}

export type LlmModelOption = {
  id: string
  label: string
  provider?: 'deepseek' | 'openai' | 'zhipu'
}

type ApiHealth = {
  ok: boolean
  deepseek: boolean
  openai?: boolean
  zhipu?: boolean
  keys?: {
    deepseek?: boolean
    openai?: boolean
    zhipu?: boolean
  }
  llm?: boolean
  llmModel?: string
  llmModelLabel?: string
  llmModels?: LlmModelOption[]
  vision?: boolean
  visionModel?: string
  visionProvider?: 'openai' | 'zhipu' | 'custom'
  aiProvider?: 'deepseek' | 'openai' | 'zhipu' | 'copilotstudio'
  activeChatProvider?: 'deepseek' | 'openai' | 'zhipu' | null
  activeChatProviderLabel?: string
  copilotstudio?: boolean
  dataverseMode: string
  promptVersion: string
  speechProvider?: 'iflytek' | 'webspeech'
  iflytek?: boolean
  iflytekTts?: boolean
  capabilities?: {
    activityInsight?: boolean
    opportunityInsight?: boolean
    generalAssist?: boolean
    webSearch?: boolean
    webFetch?: boolean
    speechIFlytek?: boolean
    speechTtsIFlytek?: boolean
  }
}

type LlmModelSwitchResult = {
  ok: boolean
  llmModel: string
  llmModelLabel: string
  llmProvider?: 'deepseek' | 'openai' | 'zhipu'
  llmProviderLabel?: string
  activeChatProvider?: 'deepseek' | 'openai' | 'zhipu' | null
  llmModels: LlmModelOption[]
  vision?: boolean
  visionModel?: string
}

export type IFlytekTtsResult = {
  provider: 'iflytek'
  mimeType: string
  encoding?: string
  voice?: string
  audioBase64: string
  byteLength: number
}

export type IFlytekIatTicket = {
  provider: 'iflytek'
  url: string
  /** http 走 fetch+SSE（CSP 只需 https）；ws 需额外放行 wss */
  transport?: 'http' | 'ws'
  wsMode?: 'proxy' | 'direct'
  proxyPath?: string
  appId: string
  host: string
  audio: {
    sampleRate: number
    format: string
    encoding: string
    frameBytes: number
    frameIntervalMs: number
  }
  business: {
    language: string
    domain: string
    accent: string
    dwa: string
    vadEos: number
  }
  expiresAt: string
}

export type IFlytekIatHttpSession = {
  sessionId: string
  transport: 'http'
  eventsPath: string
  audioPath: string
}

function isPowerPlatformHost() {
  if (typeof window === 'undefined') return false
  return /\.powerplatformusercontent\.com$|\.powerapps\.com$/i.test(window.location.hostname)
}

/** Power Apps / 绝对 HTTPS API：优先 HTTP 语音，避免 CSP 未放行 wss。 */
export function preferIFlytekHttpTransport(ticket?: Pick<IFlytekIatTicket, 'transport'>) {
  if (ticket?.transport === 'ws') return false
  if (ticket?.transport === 'http') return true
  if (isPowerPlatformHost()) return true
  return /^https:\/\//i.test(API_BASE)
}

/** 把 HTTP(S) API_BASE 转成浏览器应连接的讯飞代理 WSS 地址。 */
export function resolveIFlytekIatWsUrl(ticket: Pick<IFlytekIatTicket, 'url' | 'wsMode' | 'proxyPath'>) {
  // 旧票据若仍下发讯飞直连 URL，则沿用（仅本地调试）。
  if (ticket.wsMode === 'direct' || /^wss?:\/\//i.test(ticket.url)) {
    return ticket.url
  }
  const path = ticket.proxyPath || ticket.url || '/speech/iat/ws'
  const joined = path.startsWith('/') ? `${API_BASE}${path}` : `${API_BASE}/${path}`
  if (/^https:\/\//i.test(joined)) return joined.replace(/^https/i, 'wss')
  if (/^http:\/\//i.test(joined)) return joined.replace(/^http/i, 'ws')
  // 相对路径：跟当前页面同源（本地 Vite 代理 / 同域部署）
  if (typeof window === 'undefined') return joined
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}${joined.startsWith('/') ? joined : `/${joined}`}`
}

let activityInsightCapability:
  | { supported: boolean; expiresAt: number }
  | undefined
let activityInsightCapabilityRequest: Promise<boolean> | undefined

let opportunityInsightCapability:
  | { supported: boolean; expiresAt: number }
  | undefined
let opportunityInsightCapabilityRequest: Promise<boolean> | undefined

export class ApiRequestError extends Error {
  readonly kind: 'network' | 'http' | 'abort'
  readonly status?: number
  readonly detail?: string

  constructor(
    message: string,
    kind: 'network' | 'http' | 'abort',
    opts?: { status?: number; detail?: string },
  ) {
    super(message)
    this.name = 'ApiRequestError'
    this.kind = kind
    this.status = opts?.status
    this.detail = opts?.detail
  }
}

function isAbortError(err: unknown) {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  )
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders(),
        ...(init?.headers || {}),
      },
    })
  } catch (err) {
    if (isAbortError(err) || init?.signal?.aborted) {
      throw new ApiRequestError('请求已取消', 'abort')
    }
    console.error('[api] fetch failed', path, err)
    if (isPowerPlatformHost() && API_BASE === '/api') {
      throw new ApiRequestError(
        '暂时无法连接服务，请检查网络后重试',
        'network',
        {
          detail:
            '线上 Code App 未配置编排 API：请先部署 server，并用 VITE_API_BASE 指向公网地址后重新构建发布。',
        },
      )
    }
    if (isPowerPlatformHost()) {
      throw new ApiRequestError('暂时无法连接服务，请检查网络后重试', 'network', {
        detail: `无法连接编排 API（${API_BASE}）。请检查 API 是否在线及 CSP connect-src。`,
      })
    }
    throw new ApiRequestError('暂时无法连接服务，请检查网络后重试', 'network', {
      detail: '请先启动 server（npm run dev:all 或 cd server && npm run dev）。',
    })
  }
  if (!res.ok) {
    const body = await res.text()
    console.error('[api] http error', path, res.status, body)
    throw new ApiRequestError('回答生成失败，请稍后重试', 'http', {
      status: res.status,
      detail: body || `API ${res.status}`,
    })
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  if (!text) return undefined as T
  return JSON.parse(text) as T
}

async function supportsActivityInsight(): Promise<boolean> {
  const now = Date.now()
  if (activityInsightCapability && activityInsightCapability.expiresAt > now) {
    return activityInsightCapability.supported
  }
  if (activityInsightCapabilityRequest) return activityInsightCapabilityRequest

  activityInsightCapabilityRequest = request<ApiHealth>('/health')
    .then((health) => health.capabilities?.activityInsight === true)
    .catch(() => false)
    .then((supported) => {
      activityInsightCapability = {
        supported,
        expiresAt: Date.now() + CAPABILITY_CACHE_MS,
      }
      return supported
    })
    .finally(() => {
      activityInsightCapabilityRequest = undefined
    })

  return activityInsightCapabilityRequest
}

async function supportsOpportunityInsight(): Promise<boolean> {
  const now = Date.now()
  if (opportunityInsightCapability && opportunityInsightCapability.expiresAt > now) {
    return opportunityInsightCapability.supported
  }
  if (opportunityInsightCapabilityRequest) return opportunityInsightCapabilityRequest

  opportunityInsightCapabilityRequest = request<ApiHealth>('/health')
    .then((health) => health.capabilities?.opportunityInsight === true)
    .catch(() => false)
    .then((supported) => {
      opportunityInsightCapability = {
        supported,
        expiresAt: Date.now() + CAPABILITY_CACHE_MS,
      }
      return supported
    })
    .finally(() => {
      opportunityInsightCapabilityRequest = undefined
    })

  return opportunityInsightCapabilityRequest
}

type InsightApiResponse = {
  summary: string
  signals: Array<{
    id: string
    label: string
    value: string
    tone: 'neutral' | 'positive' | 'pending' | 'risk' | 'ai'
    source: 'activity' | 'opportunity' | 'visit' | 'ai' | 'derived'
  }>
  pendingChecks: Array<{
    id: string
    text: string
    source: 'missing_crm_field' | 'activity_notes' | 'ai' | 'opportunity' | 'visit'
  }>
  actions: Array<{
    id: string
    title: string
    description?: string
    priority: 'immediate' | 'this_week' | 'later'
    ownerName?: string | null
    contactName?: string | null
    dueAt?: string | null
    dueLabel?: string | null
    source?: string
    actionType?: 'follow_up' | 'log_activity' | 'opportunity' | 'meeting' | 'material' | 'other'
  }>
  updatedAt: string
  mode: 'deepseek' | 'openai' | 'zhipu' | 'heuristic' | 'copilotstudio'
  agentName: string
  confidence?: number
}

export const api = {
  health: () => request<ApiHealth>('/health'),
  setLlmModel: (model: string) =>
    request<LlmModelSwitchResult>('/llm/model', {
      method: 'PUT',
      body: JSON.stringify({ model }),
    }),
  /** Short-lived 讯飞听写票据（参数 + 传输方式）。 */
  speechIatTicket: async () => {
    try {
      return await request<IFlytekIatTicket>('/speech/iat/ticket')
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 503) {
        throw new ApiRequestError('讯飞语音未配置（请在 server/.env 填写 IFLYTEK_*）', 'http', {
          status: 503,
          detail: err.detail,
        })
      }
      throw err
    }
  },
  /** HTTPS 会话：创建 → SSE 收结果 → POST 音频帧（适配仅 https 的 CSP）。 */
  speechIatHttpOpen: () =>
    request<IFlytekIatHttpSession>('/speech/iat/session', { method: 'POST', body: '{}' }),
  speechIatHttpAudio: (sessionId: string, payload: unknown) =>
    request<void>(`/speech/iat/session/${encodeURIComponent(sessionId)}/audio`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  speechIatHttpClose: (sessionId: string) =>
    request<void>(`/speech/iat/session/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
    }).catch(() => undefined),
  speechIatHttpEventsUrl: (sessionId: string) => {
    const path = `/speech/iat/session/${encodeURIComponent(sessionId)}/events`
    const withAuth = API_ACCESS_TOKEN
      ? `${path}?access_token=${encodeURIComponent(API_ACCESS_TOKEN)}`
      : path
    if (/^https?:\/\//i.test(API_BASE)) return `${API_BASE}${withAuth}`
    if (typeof window === 'undefined') return `${API_BASE}${withAuth}`
    return `${window.location.origin}${API_BASE}${withAuth}`
  },
  /** 讯飞在线语音合成 → MP3 base64（每日播报 / Copilot 自动朗读）。 */
  speechTts: async (
    body: { text: string; voice?: string; rate?: number },
    init?: { signal?: AbortSignal },
  ) => {
    try {
      return await request<IFlytekTtsResult>('/speech/tts', {
        method: 'POST',
        body: JSON.stringify(body),
        signal: init?.signal,
      })
    } catch (err) {
      if (err instanceof ApiRequestError && err.detail) {
        let message = err.message
        try {
          const parsed = JSON.parse(err.detail) as { error?: string; detail?: string }
          message = parsed.error || parsed.detail || err.detail
        } catch {
          message = err.detail.slice(0, 160)
        }
        throw new ApiRequestError(message, err.kind, {
          status: err.status,
          detail: err.detail,
        })
      }
      throw err
    }
  },
  supportsActivityInsight,
  supportsOpportunityInsight,
  orchestrate: (
    body: {
      utterance: string
      locale?: string
      context?: Record<string, string>
      turnId?: string
      llmModel?: string
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>
    },
    init?: { signal?: AbortSignal },
  ) =>
    request('/orchestrate', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: init?.signal,
    }),
  copilotMessage: (
    body: {
      utterance: string
      locale?: string
      context?: Record<string, string>
      turnId?: string
      llmModel?: string
      attachments?: Array<{ name: string; mimeType: string; dataBase64: string }>
    },
    init?: { signal?: AbortSignal },
  ) =>
    request('/copilot/message', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: init?.signal,
    }),
  listDrafts: () => request<{ drafts: unknown[] }>('/drafts'),
  upsertDraft: (draft: DraftPayload) =>
    request(`/drafts/${encodeURIComponent(draft.idempotencyKey)}`, {
      method: 'PUT',
      body: JSON.stringify(draft),
    }),
  confirmDraft: (key: string, fail?: boolean) =>
    request(`/drafts/${encodeURIComponent(key)}/confirm`, {
      method: 'POST',
      body: JSON.stringify({ fail: Boolean(fail) }),
    }),
  discardDraft: (key: string) =>
    request(`/drafts/${encodeURIComponent(key)}/discard`, { method: 'POST', body: '{}' }),
  getWorkflow: (workflowId: string, conversationId: string) =>
    request<{ workflow: WorkflowRun }>(
      `/workflows/${encodeURIComponent(workflowId)}?conversationId=${encodeURIComponent(conversationId)}`,
    ),
  patchWorkflowStep: (
    workflowId: string,
    stepId: string,
    body: { conversationId: string; expectedVersion: number; payload: unknown },
  ) =>
    request<{ workflow: WorkflowRun }>(
      `/workflows/${encodeURIComponent(workflowId)}/steps/${encodeURIComponent(stepId)}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    ),
  confirmWorkflowStep: (
    workflowId: string,
    stepId: string,
    body: { conversationId: string; expectedVersion: number; payload?: unknown },
  ) =>
    request<{ workflow: WorkflowRun }>(
      `/workflows/${encodeURIComponent(workflowId)}/steps/${encodeURIComponent(stepId)}/confirm`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  retryWorkflowStep: (
    workflowId: string,
    stepId: string,
    body: { conversationId: string; expectedVersion: number },
  ) =>
    request<{ workflow: WorkflowRun }>(
      `/workflows/${encodeURIComponent(workflowId)}/steps/${encodeURIComponent(stepId)}/retry`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  skipWorkflowStep: (
    workflowId: string,
    stepId: string,
    body: { conversationId: string; expectedVersion: number; reason?: string },
  ) =>
    request<{ workflow: WorkflowRun }>(
      `/workflows/${encodeURIComponent(workflowId)}/steps/${encodeURIComponent(stepId)}/skip`,
      { method: 'POST', body: JSON.stringify(body) },
    ),
  metrics: () =>
    request<{
      invocationCount: number
      byPromptVersion: Record<
        string,
        { count: number; success: number; latencyMs: number; avgLatencyMs: number }
      >
      byAgent: Record<string, { count: number; success: number; fallback: number }>
      business: {
        todayVisits: number
        riskOpportunities: number
        pendingSync: number
        openDrafts: number
        draftAdoptionPct: number
        accountCount?: number
        opportunityCount?: number
      }
    }>('/metrics'),
  accounts: () => request<{ accounts: unknown[] }>('/accounts'),
  account: (id: string) => request(`/accounts/${encodeURIComponent(id)}`),
  createAccountContact: (
    accountId: string,
    body: { name: string; title?: string; phone?: string },
  ) =>
    request<{
      contact: { id: string; accountId: string; name: string; title?: string; phone?: string }
      meta?: { note?: string; dataSource?: string }
    }>(`/accounts/${encodeURIComponent(accountId)}/contacts`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  opportunities: () =>
    request<{
      opportunities: unknown[]
      dataSource: string
      note?: string
    }>('/opportunities'),
  logs: () => request<{ logs: unknown[] }>('/logs'),
  activityInsight: (body: {
    activity: {
      id: string
      title: string
      type: string
      status: string
      time?: string
      location?: string
      orgName: string
      orgIndustry?: string
      notes?: string
      contacts?: Array<{ name: string; role?: string }>
    }
    recentVisits?: Array<{
      title: string
      time?: string
      status?: string
      notes?: string
    }>
    refreshNonce?: string
  }) =>
    request<
      InsightApiResponse & {
        evidence: {
          activityIncluded: boolean
          opportunityCount: number
          recentVisitCount: number
          crmUpdatedAt: string | null
        }
        opportunityCount?: number
        visitCount?: number
      }
    >('/activity-insight', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  opportunityInsight: (body: {
    opportunity: {
      id: string
      name: string
      accountName: string
      accountRef?: string
      stage: string
      amount?: number
      currency?: string
      closeDate?: string
      productLine?: string
      quantity?: number
      ownerName?: string
      contactName?: string
      syncLabel?: string
      kind?: 'pipeline' | 'draft'
      budgetStatus?: string
      competition?: string
      missingForNextStage?: string[]
      supervisorHints?: string[]
      lastVisit?: {
        date: string
        sentiment?: 'positive' | 'neutral' | 'risk'
        summary?: string
      } | null
      winForecast?: { probability: number; source: 'crm' | 'ai' } | null
      contacts?: Array<{ name: string; role?: string; title?: string }>
    }
    recentVisits?: Array<{
      title: string
      time?: string
      status?: string
      notes?: string
    }>
    refreshNonce?: string
  }) =>
    request<
      InsightApiResponse & {
        evidence: {
          opportunityIncluded: boolean
          recentVisitCount: number
          missingFieldCount: number
          crmUpdatedAt: string | null
        }
        visitCount?: number
        missingFieldCount?: number
      }
    >('/opportunity-insight', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
}

export { API_BASE }
