import dotenv from 'dotenv'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(__dirname, '../.env') })

export type AiProviderPreference = 'deepseek' | 'openai' | 'zhipu' | 'copilotstudio'

function resolveAiProvider(): AiProviderPreference {
  const raw = process.env.AI_PROVIDER?.trim().toLowerCase()
  if (raw === 'copilotstudio') return 'copilotstudio'
  if (raw === 'openai') return 'openai'
  if (raw === 'zhipu' || raw === 'zhipuai' || raw === 'glm') return 'zhipu'
  return 'deepseek'
}

/** Accept gpt6-luna / gpt-6-luna style aliases from env. */
function normalizeOpenAiModel(raw: string | undefined): string {
  const value = (raw || 'gpt-6-luna').trim()
  if (/^gpt[-_]?6[-_]?luna$/i.test(value)) return 'gpt-6-luna'
  return value || 'gpt-6-luna'
}

type OpenAiReasoningEffort = 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

function resolveOpenAiReasoningEffort(raw: string | undefined): OpenAiReasoningEffort {
  const value = (raw || 'low').trim().toLowerCase()
  if (
    value === 'none' ||
    value === 'low' ||
    value === 'medium' ||
    value === 'high' ||
    value === 'xhigh' ||
    value === 'max'
  ) {
    return value
  }
  return 'low'
}

const aiProvider = resolveAiProvider()

/**
 * Normalize OpenAI-compatible roots so both of these work:
 * - https://api.openai.com
 * - https://{resource}.openai.azure.com/openai/v1  (Azure Foundry v1)
 * Client code always calls `${openaiBaseUrl}/responses` (no extra /v1).
 */
function normalizeOpenAiBaseUrl(raw: string | undefined): string {
  let url = (raw || 'https://api.openai.com').trim().replace(/\/+$/, '')
  if (!url) url = 'https://api.openai.com'
  // Already an OpenAI-compatible /v1 root (Azure or public).
  if (/\/v1$/i.test(url)) return url
  // Azure resource root without /v1 → append OpenAI v1 path.
  if (/\.openai\.azure\.com$/i.test(url)) return `${url}/openai/v1`
  if (/\/openai$/i.test(url)) return `${url}/v1`
  // Public OpenAI host (or custom proxy host) → append /v1.
  return `${url}/v1`
}

/** Join `/chat/completions` etc. without doubling a trailing `/v1` on the base. */
export function joinOpenAiCompatibleUrl(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  let suffix = path.replace(/^\/+/, '')
  if (/\/v1$/i.test(base) && /^v1(\/|$)/i.test(suffix)) {
    suffix = suffix.replace(/^v1\/?/i, '')
  }
  return suffix ? `${base}/${suffix}` : base
}

const openaiApiKey = process.env.OPENAI_API_KEY?.trim() || ''
const openaiBaseUrl = normalizeOpenAiBaseUrl(process.env.OPENAI_BASE_URL)
const openaiModel = normalizeOpenAiModel(process.env.OPENAI_MODEL)
const openaiReasoningEffort = resolveOpenAiReasoningEffort(process.env.OPENAI_REASONING_EFFORT)

const deepseekApiKey = process.env.DEEPSEEK_API_KEY?.trim() || ''
const deepseekBaseUrl = (process.env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').replace(
  /\/$/,
  '',
)
const deepseekModel = process.env.DEEPSEEK_MODEL || 'deepseek-chat'

/** 智谱 OpenAI 兼容接口：https://open.bigmodel.cn/api/paas/v4/chat/completions */
const zhipuApiKey =
  process.env.ZHIPU_API_KEY?.trim() ||
  process.env.ZAI_API_KEY?.trim() ||
  process.env.BIGMODEL_API_KEY?.trim() ||
  ''
const zhipuBaseUrl = (
  process.env.ZHIPU_BASE_URL ||
  process.env.ZAI_BASE_URL ||
  'https://open.bigmodel.cn/api/paas/v4'
).replace(/\/$/, '')
const zhipuModel = (process.env.ZHIPU_MODEL || process.env.ZAI_MODEL || 'glm-4.7').trim()

/** Explicit VISION_* overrides (optional). Otherwise vision follows the active chat provider. */
const envVisionApiKey = process.env.VISION_API_KEY?.trim() || ''
const envVisionBaseUrl = (process.env.VISION_BASE_URL || '').trim().replace(/\/$/, '')
const envVisionModel = process.env.VISION_MODEL?.trim() || ''

/** 智谱多模态默认（未设 VISION_MODEL 且当前厂商为 zhipu 时）。 */
const ZHIPU_DEFAULT_VISION_MODEL = 'glm-4.6v'

export const config = {
  port: Number(process.env.PORT || 8787),
  /** Local demo: 127.0.0.1. Cloud (Azure etc.): 0.0.0.0 */
  host: (process.env.HOST || '127.0.0.1').trim() || '127.0.0.1',
  /**
   * Shared secret for /api (except /health). Empty = open (local demo only).
   * Clients send Authorization: Bearer <token> or X-Api-Key.
   */
  apiAccessToken: process.env.API_ACCESS_TOKEN?.trim() || '',
  /**
   * Comma-separated browser origins. Empty = reflect request origin (dev-friendly).
   * Example: https://make.powerapps.com,http://127.0.0.1:5174
   */
  corsOrigins: (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  aiProvider,
  deepseekApiKey,
  deepseekBaseUrl,
  deepseekModel,
  openaiApiKey,
  openaiBaseUrl,
  openaiModel,
  openaiReasoningEffort,
  zhipuApiKey,
  zhipuBaseUrl,
  zhipuModel,
  /**
   * Static env snapshot for logging. Prefer resolveVisionConfig() at call time so
   * runtime provider switches (e.g. → 智谱) pick the matching vision endpoint.
   */
  visionApiKey: envVisionApiKey,
  visionBaseUrl: envVisionBaseUrl,
  visionModel: envVisionModel,
  copilotStudioDirectConnectUrl: process.env.COPILOTSTUDIO_DIRECT_CONNECT_URL?.trim() || '',
  copilotStudioAccessToken: process.env.COPILOTSTUDIO_ACCESS_TOKEN?.trim() || '',
  copilotStudioTenantId: process.env.COPILOTSTUDIO_TENANT_ID?.trim() || '',
  copilotStudioClientId: process.env.COPILOTSTUDIO_CLIENT_ID?.trim() || '',
  copilotStudioClientSecret: process.env.COPILOTSTUDIO_CLIENT_SECRET?.trim() || '',
  dataverseUrl: process.env.DATAVERSE_URL?.trim() || '',
  dataverseToken: process.env.DATAVERSE_TOKEN?.trim() || '',
  /** App registration (preferred over static DATAVERSE_TOKEN). */
  dataverseTenantId: process.env.DATAVERSE_TENANT_ID?.trim() || '',
  dataverseClientId: process.env.DATAVERSE_CLIENT_ID?.trim() || '',
  dataverseClientSecret: process.env.DATAVERSE_CLIENT_SECRET?.trim() || '',
  /** Publisher prefix for logical names, e.g. crmai → crmai_account */
  dataversePrefix: (process.env.DATAVERSE_PREFIX || 'crmai').trim().replace(/_$/g, ''),
  /** Optional live web search for general_assist (serper | tavily). Off when key empty. */
  webSearchProvider: (process.env.WEB_SEARCH_PROVIDER || 'serper').trim().toLowerCase(),
  webSearchApiKey: process.env.WEB_SEARCH_API_KEY?.trim() || '',
  webSearchBaseUrl: (process.env.WEB_SEARCH_BASE_URL || '').trim().replace(/\/$/, ''),
  /** Allow GeneralAssist to fetch https pages; default on when search key set unless explicitly off. */
  webFetchEnabled: (() => {
    const raw = process.env.WEB_FETCH_ENABLED?.trim().toLowerCase()
    if (raw === '0' || raw === 'false' || raw === 'off') return false
    if (raw === '1' || raw === 'true' || raw === 'on') return true
    return Boolean(process.env.WEB_SEARCH_API_KEY?.trim())
  })(),
  promptVersion: process.env.PROMPT_VERSION || 'demo-deepseek-v3',
  /**
   * Orchestrator path:
   * - autonomous: Planner tool loop (requires LLM; falls back to legacy on failure)
   * - legacy: IntentRouter + fixed pipelines
   * Default: autonomous when LLM is configured, else legacy.
   */
  orchestratorMode: (() => {
    const raw = (process.env.ORCHESTRATOR_MODE || 'autonomous').trim().toLowerCase()
    if (raw === 'legacy') return 'legacy' as const
    return 'autonomous' as const
  })(),

  /** 讯飞语音听写（流式版）— Key 仅服务端持有，前端通过 /api/speech/iat/ticket 取短时签票。 */
  iflytekAppId: process.env.IFLYTEK_APP_ID?.trim() || '',
  iflytekApiKey: process.env.IFLYTEK_API_KEY?.trim() || '',
  iflytekApiSecret: process.env.IFLYTEK_API_SECRET?.trim() || '',
  iflytekLanguage: (process.env.IFLYTEK_LANGUAGE || 'zh_cn').trim(),
  iflytekDomain: (process.env.IFLYTEK_DOMAIN || 'iat').trim(),
  iflytekAccent: (process.env.IFLYTEK_ACCENT || 'mandarin').trim(),
  /** wpgs = 动态修正（中文）；空字符串关闭 */
  iflytekDwa: (process.env.IFLYTEK_DWA ?? 'wpgs').trim(),
  iflytekVadEos: Number(process.env.IFLYTEK_VAD_EOS || 3000),
  /**
   * 在线语音合成发音人（控制台「语音合成」里开通后的 vcn 参数，如 xiaoyan / x4_xiaoyan）。
   * 与听写共用 IFLYTEK_APP_ID / KEY / SECRET，但需在控制台单独开通合成服务。
   */
  iflytekTtsVcn: (process.env.IFLYTEK_TTS_VCN || 'xiaoyan').trim(),
  /**
   * Speech provider preference:
   * - auto: 有讯飞密钥则 iflytek，否则 webspeech
   * - iflytek / webspeech: 强制
   */
  speechProvider: (() => {
    const raw = (process.env.SPEECH_PROVIDER || 'auto').trim().toLowerCase()
    if (raw === 'iflytek' || raw === 'webspeech' || raw === 'auto') return raw
    return 'auto'
  })(),
}

export type ChatLlmProvider = 'deepseek' | 'openai' | 'zhipu'

export function hasDeepSeekKey(): boolean {
  return Boolean(config.deepseekApiKey)
}

export function hasOpenAIKey(): boolean {
  return Boolean(config.openaiApiKey)
}

export function hasZhipuKey(): boolean {
  return Boolean(config.zhipuApiKey)
}

/** Prefer AI_PROVIDER first, then 智谱 → DeepSeek → OpenAI for CN-friendly picker order. */
function configuredChatProviders(): ChatLlmProvider[] {
  const preferred = isChatLlmProvider(config.aiProvider) ? config.aiProvider : null
  const rest: ChatLlmProvider[] = []
  if (hasZhipuKey()) rest.push('zhipu')
  if (hasDeepSeekKey()) rest.push('deepseek')
  if (hasOpenAIKey()) rest.push('openai')
  if (!preferred || !rest.includes(preferred)) return rest
  return [preferred, ...rest.filter((p) => p !== preferred)]
}

export function chatProviderLabel(provider: ChatLlmProvider | null | undefined): string {
  if (provider === 'zhipu') return '智谱'
  if (provider === 'openai') return 'OpenAI'
  if (provider === 'deepseek') return 'DeepSeek'
  return '规则模式'
}

function isChatLlmProvider(value: string): value is ChatLlmProvider {
  return value === 'deepseek' || value === 'openai' || value === 'zhipu'
}

/**
 * In-memory provider/model overrides so the chat header can switch without
 * editing AI_PROVIDER / *_MODEL or restarting the process.
 */
let runtimeChatProviderOverride: ChatLlmProvider | null = null
let runtimeLlmModelOverride: string | null = null

/** Prefer runtime picker, then AI_PROVIDER (if that key exists), else first configured key. */
export function activeChatProvider(): ChatLlmProvider | null {
  if (runtimeChatProviderOverride) {
    const keyOk =
      (runtimeChatProviderOverride === 'deepseek' && hasDeepSeekKey()) ||
      (runtimeChatProviderOverride === 'openai' && hasOpenAIKey()) ||
      (runtimeChatProviderOverride === 'zhipu' && hasZhipuKey())
    if (keyOk) return runtimeChatProviderOverride
  }
  if (isChatLlmProvider(config.aiProvider)) {
    if (config.aiProvider === 'deepseek' && hasDeepSeekKey()) return 'deepseek'
    if (config.aiProvider === 'openai' && hasOpenAIKey()) return 'openai'
    if (config.aiProvider === 'zhipu' && hasZhipuKey()) return 'zhipu'
  }
  return configuredChatProviders()[0] ?? null
}

export function hasDeepSeek(): boolean {
  return activeChatProvider() === 'deepseek'
}

export function hasOpenAI(): boolean {
  return activeChatProvider() === 'openai'
}

export function hasZhipu(): boolean {
  return activeChatProvider() === 'zhipu'
}

/** Active chat LLM for Domain Agents (DeepSeek / OpenAI / 智谱). */
export function hasLlm(): boolean {
  return activeChatProvider() !== null
}

/** Effective orchestrator mode — autonomous requires a chat LLM. */
export function resolveOrchestratorMode(): 'autonomous' | 'legacy' {
  if (config.orchestratorMode === 'legacy') return 'legacy'
  if (!hasLlm()) return 'legacy'
  return 'autonomous'
}

export function llmSuccessMode(): ChatLlmProvider {
  return activeChatProvider() || 'deepseek'
}

export type LlmModelOption = { id: string; label: string; provider: ChatLlmProvider }

const OPENAI_MODEL_OPTIONS: LlmModelOption[] = [
  { id: 'gpt-6-luna', label: 'GPT-6 Luna', provider: 'openai' },
  { id: 'gpt-4o', label: 'GPT-4o', provider: 'openai' },
  { id: 'gpt-4o-mini', label: 'GPT-4o mini', provider: 'openai' },
]

const DEEPSEEK_MODEL_OPTIONS: LlmModelOption[] = [
  { id: 'deepseek-chat', label: 'DeepSeek Chat', provider: 'deepseek' },
  { id: 'deepseek-reasoner', label: 'DeepSeek Reasoner', provider: 'deepseek' },
  { id: 'deepseek-flash', label: 'DeepSeek Flash (V4.1)', provider: 'deepseek' },
]

/** 智谱 OpenAI 兼容对话模型（硬编码常用项；自定义默认会自动并入列表）。 */
const ZHIPU_MODEL_OPTIONS: LlmModelOption[] = [
  { id: 'glm-4.7', label: 'GLM-4.7', provider: 'zhipu' },
  { id: 'glm-4.7-flash', label: 'GLM-4.7 Flash', provider: 'zhipu' },
  { id: 'glm-4.6', label: 'GLM-4.6', provider: 'zhipu' },
  { id: 'glm-5', label: 'GLM-5', provider: 'zhipu' },
  { id: 'glm-5-turbo', label: 'GLM-5 Turbo', provider: 'zhipu' },
  { id: 'glm-5.1', label: 'GLM-5.1', provider: 'zhipu' },
  { id: 'glm-4-flash-250414', label: 'GLM-4 Flash', provider: 'zhipu' },
]

function catalogForProvider(provider: ChatLlmProvider): LlmModelOption[] {
  if (provider === 'openai') return OPENAI_MODEL_OPTIONS
  if (provider === 'zhipu') return ZHIPU_MODEL_OPTIONS
  return DEEPSEEK_MODEL_OPTIONS
}

function defaultLlmModelName(provider: ChatLlmProvider): string {
  if (provider === 'openai') return config.openaiModel
  if (provider === 'zhipu') return config.zhipuModel
  return config.deepseekModel
}

function labelForModelId(id: string, catalog: LlmModelOption[]): string {
  return catalog.find((item) => item.id === id)?.label || id
}

function optionsForProvider(provider: ChatLlmProvider): LlmModelOption[] {
  const catalog = catalogForProvider(provider)
  const options = catalog.map((item) => ({ ...item }))
  const envDefault = defaultLlmModelName(provider)
  if (envDefault && !options.some((item) => item.id === envDefault)) {
    options.unshift({ id: envDefault, label: envDefault, provider })
  }
  return options
}

/**
 * Models from every provider that has an API key configured.
 * Selecting one switches both provider and model in-memory (no .env edit).
 */
export function listAvailableLlmModels(): LlmModelOption[] {
  const providers = configuredChatProviders()
  if (providers.length === 0) return []
  const multi = providers.length > 1
  const options: LlmModelOption[] = []
  for (const provider of providers) {
    for (const item of optionsForProvider(provider)) {
      options.push(
        multi
          ? {
              ...item,
              label:
                provider === 'zhipu'
                  ? `${item.label} · 智谱`
                  : provider === 'openai'
                    ? `${item.label} · OpenAI`
                    : `${item.label} · DeepSeek`,
            }
          : item,
      )
    }
  }
  return options
}

export function activeLlmModelName(): string {
  const provider = activeChatProvider()
  if (!provider) return 'heuristic'
  if (runtimeLlmModelOverride) return runtimeLlmModelOverride
  return defaultLlmModelName(provider) || 'heuristic'
}

export function activeLlmModelLabel(): string {
  if (!hasLlm()) {
    if (config.aiProvider === 'copilotstudio') return 'Copilot Studio'
    return '规则模式'
  }
  const id = activeLlmModelName()
  return labelForModelId(id, listAvailableLlmModels())
}

export function setActiveLlmModel(modelId: string): LlmModelOption {
  const id = modelId.trim()
  const available = listAvailableLlmModels()
  const found = available.find((item) => item.id === id)
  if (!found) {
    const err = new Error('UNKNOWN_MODEL') as Error & { status?: number }
    err.status = 400
    throw err
  }
  runtimeChatProviderOverride = found.provider
  runtimeLlmModelOverride = found.id
  persistLlmPreference(found)
  return found
}

/**
 * Apply a client-selected model for the current turn. Ignores unknown ids so a
 * stale UI value cannot break orchestration.
 */
export function applyClientLlmModel(modelId: string | undefined | null): LlmModelOption | null {
  const id = String(modelId || '').trim()
  if (!id) return null
  try {
    return setActiveLlmModel(id)
  } catch {
    return null
  }
}

const LLM_PREF_FILE = path.resolve(__dirname, '../.llm-preference.json')

function persistLlmPreference(selected: LlmModelOption) {
  try {
    fs.writeFileSync(
      LLM_PREF_FILE,
      JSON.stringify({
        model: selected.id,
        provider: selected.provider,
        updatedAt: new Date().toISOString(),
      }),
      'utf8',
    )
  } catch {
    /* preference is best-effort */
  }
}

function restoreLlmPreference() {
  try {
    if (!fs.existsSync(LLM_PREF_FILE)) return
    const raw = JSON.parse(fs.readFileSync(LLM_PREF_FILE, 'utf8')) as { model?: string }
    if (raw.model) applyClientLlmModel(raw.model)
  } catch {
    /* ignore corrupt preference */
  }
}

restoreLlmPreference()

export type VisionConfig = { apiKey: string; baseUrl: string; model: string }

/**
 * Resolve vision credentials for image attachments.
 * - Explicit VISION_MODEL (+ optional VISION_API_KEY / BASE_URL) always wins.
 * - Else follow active chat provider: OpenAI → chat model; 智谱 → glm-4.6v; DeepSeek → off.
 */
export function resolveVisionConfig(): VisionConfig | null {
  if (envVisionModel) {
    const provider = activeChatProvider()
    const apiKey =
      envVisionApiKey ||
      (provider === 'openai'
        ? config.openaiApiKey
        : provider === 'zhipu'
          ? config.zhipuApiKey
          : config.deepseekApiKey)
    const baseUrl =
      envVisionBaseUrl ||
      (provider === 'openai'
        ? config.openaiBaseUrl
        : provider === 'zhipu'
          ? config.zhipuBaseUrl
          : config.deepseekBaseUrl)
    if (!apiKey) return null
    return { apiKey, baseUrl, model: envVisionModel }
  }

  const provider = activeChatProvider()
  if (provider === 'openai' && hasOpenAIKey()) {
    return {
      apiKey: config.openaiApiKey,
      baseUrl: config.openaiBaseUrl,
      model: config.openaiModel,
    }
  }
  if (provider === 'zhipu' && hasZhipuKey()) {
    return {
      apiKey: config.zhipuApiKey,
      baseUrl: config.zhipuBaseUrl,
      model: ZHIPU_DEFAULT_VISION_MODEL,
    }
  }
  return null
}

export function hasVisionModel(): boolean {
  return listVisionConfigs().length > 0
}

/**
 * Ordered vision endpoints: active provider first, then reachable alternates.
 * OpenAI often times out in CN networks; 智谱 is kept as a practical fallback.
 */
export function listVisionConfigs(): VisionConfig[] {
  const out: VisionConfig[] = []
  const seen = new Set<string>()
  const push = (item: VisionConfig | null | undefined) => {
    if (!item?.apiKey || !item.model) return
    const key = `${item.baseUrl}::${item.model}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(item)
  }

  push(resolveVisionConfig())
  if (hasZhipuKey()) {
    push({
      apiKey: config.zhipuApiKey,
      baseUrl: config.zhipuBaseUrl,
      model: envVisionModel && activeChatProvider() === 'zhipu' ? envVisionModel : ZHIPU_DEFAULT_VISION_MODEL,
    })
  }
  if (hasOpenAIKey()) {
    push({
      apiKey: config.openaiApiKey,
      baseUrl: config.openaiBaseUrl,
      model: envVisionModel && activeChatProvider() === 'openai' ? envVisionModel : config.openaiModel,
    })
  }
  return out
}

/** Chat-completions URL for a vision base (handles …/v1 and 智谱 …/v4 roots). */
export function visionChatCompletionsUrl(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '')
  if (/\/v\d+$/i.test(base)) return `${base}/chat/completions`
  return joinOpenAiCompatibleUrl(base, '/v1/chat/completions')
}

export function hasCopilotStudioConfig(): boolean {
  const staticToken = Boolean(config.copilotStudioAccessToken)
  const clientCredentials = Boolean(
    config.copilotStudioTenantId &&
      config.copilotStudioClientId &&
      config.copilotStudioClientSecret,
  )
  return config.aiProvider === 'copilotstudio' && Boolean(config.copilotStudioDirectConnectUrl) &&
    (staticToken || clientCredentials)
}

export function hasRemoteDataverse(): boolean {
  if (!config.dataverseUrl) return false
  if (config.dataverseToken) return true
  return Boolean(
    config.dataverseTenantId && config.dataverseClientId && config.dataverseClientSecret,
  )
}

/** Live web search is opt-in via WEB_SEARCH_API_KEY. */
export function hasWebSearch(): boolean {
  return Boolean(config.webSearchApiKey)
}

export function hasWebFetch(): boolean {
  return config.webFetchEnabled
}

export function hasIFlytek(): boolean {
  return Boolean(config.iflytekAppId && config.iflytekApiKey && config.iflytekApiSecret)
}

/** Effective speech ASR provider for clients. */
export function resolveSpeechProvider(): 'iflytek' | 'webspeech' {
  if (config.speechProvider === 'webspeech') return 'webspeech'
  if (config.speechProvider === 'iflytek') return hasIFlytek() ? 'iflytek' : 'webspeech'
  return hasIFlytek() ? 'iflytek' : 'webspeech'
}
