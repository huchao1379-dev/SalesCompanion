import { Router } from 'express'
import {
  activeChatProvider,
  activeLlmModelLabel,
  activeLlmModelName,
  chatProviderLabel,
  config,
  hasCopilotStudioConfig,
  hasDeepSeek,
  hasDeepSeekKey,
  hasIFlytek,
  hasLlm,
  hasOpenAI,
  hasOpenAIKey,
  hasVisionModel,
  hasZhipu,
  hasZhipuKey,
  hasWebFetch,
  hasWebSearch,
  listAvailableLlmModels,
  resolveOrchestratorMode,
  resolveSpeechProvider,
  resolveVisionConfig,
  applyClientLlmModel,
  setActiveLlmModel,
} from '../config.js'
import { issueIFlytekIatTicket } from '../speech/iflytek.js'
import { mountIFlytekHttpSessionRoutes } from '../speech/iflytekHttpSession.js'
import { synthesizeIFlytekTts } from '../speech/iflytekTts.js'
import { CopilotStudioConfigurationError, copilotStudioOrchestrate } from '../copilotStudio.js'
import { orchestrate } from '../orchestrator.js'
import { repository } from '../store/dataverseStore.js'
import { resolveAccount, synthesizeAccountProfile } from '../agents/accountProfile.js'
import { getCatalogSummary, ensureAgentsRegistered } from '../agents/catalog.js'
import { generateActivityInsight } from '../agents/activityInsight.agent.js'
import { generateOpportunityInsight } from '../agents/opportunityInsight.agent.js'
import type { DraftPayload, OrchestratorAttachment } from '../types.js'
import { parseConversationContext } from '../workflow/conversationContext.js'
import { isWorkflowError } from '../workflow/errors.js'
import {
  confirmWorkflowStep,
  loadWorkflowForConversation,
  patchWorkflowStep,
  retryWorkflowStep,
  skipWorkflowStep,
} from '../workflow/visitWorkflow.js'

function normalizeAttachments(raw: unknown): OrchestratorAttachment[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
    .map((item) => {
      const name = String(item.name || 'attachment').slice(0, 120)
      const mimeType = String(item.mimeType || 'application/octet-stream').slice(0, 80)
      return {
        name,
        mimeType,
        dataBase64: String(item.dataBase64 || ''),
      }
    })
    .filter((item) => item.dataBase64.length > 0)
    .slice(0, 5)
}

export const apiRouter = Router()

apiRouter.get('/health', async (_req, res) => {
  ensureAgentsRegistered()
  const catalog = getCatalogSummary()
  // Dataverse 抖动不应让整份 health 500 — 前端靠它判断讯飞 TTS 是否可用。
  let accounts = 0
  let dataverseOk = true
  try {
    accounts = (await repository.listAccounts()).length
  } catch (error) {
    dataverseOk = false
    console.warn(
      '[health] listAccounts failed:',
      error instanceof Error ? error.message : error,
    )
  }
  const vision = resolveVisionConfig()
  const activeProvider = activeChatProvider()
  res.json({
    ok: true,
    aiProvider: config.aiProvider,
    activeChatProvider: activeProvider,
    activeChatProviderLabel: chatProviderLabel(activeProvider),
    deepseek: hasDeepSeek(),
    openai: hasOpenAI(),
    zhipu: hasZhipu(),
    keys: {
      deepseek: hasDeepSeekKey(),
      openai: hasOpenAIKey(),
      zhipu: hasZhipuKey(),
    },
    llm: hasLlm(),
    llmModel: hasLlm() ? activeLlmModelName() : undefined,
    llmModelLabel: activeLlmModelLabel(),
    llmModels: listAvailableLlmModels(),
    /** Key/config present — does not prove api.openai.com is reachable from this host. */
    llmConfigured: hasLlm(),
    /** Effective path: autonomous requires LLM; ORCHESTRATOR_MODE=legacy forces Intent+Pipeline. */
    orchestratorMode: resolveOrchestratorMode(),
    orchestratorModeConfig: config.orchestratorMode,
    vision: hasVisionModel(),
    visionModel: vision?.model,
    visionProvider: vision
      ? /bigmodel|zhipu/i.test(vision.baseUrl)
        ? 'zhipu'
        : /openai|azure/i.test(vision.baseUrl)
          ? 'openai'
          : 'custom'
      : undefined,
    copilotstudio: hasCopilotStudioConfig(),
    dataverseRemote: repository.mode === 'dataverse-webapi',
    dataverseMode: repository.mode,
    dataverseOk,
    promptVersion: config.promptVersion,
    accounts,
    agents: catalog.agents.length,
    skills: catalog.skills.length,
    note:
      hasOpenAI()
        ? 'openai=true 表示当前选用 OpenAI；若聊天仍规则兜底，多为无法访问 OPENAI_BASE_URL（需代理/网关）。配置了多个厂商 Key 时可在聊天头切换模型，无需改 AI_PROVIDER。'
        : hasZhipu()
          ? 'zhipu=true 表示当前选用智谱 GLM。配置了多个厂商 Key 时可在聊天头切换模型，无需改 AI_PROVIDER。'
          : undefined,
    speechProvider: resolveSpeechProvider(),
    iflytek: hasIFlytek(),
    /** 听写 + 合成共用密钥；合成需在控制台开通「在线语音合成」。 */
    iflytekTts: hasIFlytek(),
    capabilities: {
      activityInsight: true,
      opportunityInsight: true,
      generalAssist: true,
      webSearch: hasWebSearch(),
      webFetch: hasWebFetch(),
      speechIFlytek: hasIFlytek(),
      speechTtsIFlytek: hasIFlytek(),
    },
  })
})

/** Switch the active chat LLM model/provider for this server process (in-memory). */
apiRouter.put('/llm/model', (req, res) => {
  if (listAvailableLlmModels().length === 0) {
    res.status(503).json({ error: 'LLM_UNAVAILABLE', detail: '当前未配置可用的 LLM' })
    return
  }
  const model = typeof req.body?.model === 'string' ? req.body.model.trim() : ''
  if (!model) {
    res.status(400).json({ error: 'MODEL_REQUIRED', detail: '请提供 model' })
    return
  }
  try {
    const selected = setActiveLlmModel(model)
    const vision = resolveVisionConfig()
    res.json({
      ok: true,
      llmModel: selected.id,
      llmModelLabel: selected.label,
      llmProvider: selected.provider,
      llmProviderLabel: chatProviderLabel(selected.provider),
      activeChatProvider: activeChatProvider(),
      llmModels: listAvailableLlmModels(),
      vision: hasVisionModel(),
      visionModel: vision?.model,
    })
  } catch {
    res.status(400).json({
      error: 'UNKNOWN_MODEL',
      detail: `不支持的模型：${model}`,
      llmModels: listAvailableLlmModels(),
    })
  }
})

/**
 * 讯飞听写短时签票：APISecret 留在服务端，前端用返回的 url 直连 iat-api.xfyun.cn。
 * 未配置密钥时返回 503，前端应回退 Web Speech。
 */
apiRouter.get('/speech/iat/ticket', (_req, res) => {
  if (!hasIFlytek()) {
    res.status(503).json({
      error: '讯飞语音未配置',
      detail: '请在 server/.env 填写 IFLYTEK_APP_ID / IFLYTEK_API_KEY / IFLYTEK_API_SECRET',
      speechProvider: resolveSpeechProvider(),
    })
    return
  }
  try {
    res.json(issueIFlytekIatTicket())
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : '签发讯飞票据失败',
    })
  }
})

/** HTTPS 会话代理（Power Apps CSP 通常只放行 https，不放行 wss） */
mountIFlytekHttpSessionRoutes(apiRouter)

/**
 * 讯飞在线语音合成：服务端连 tts-api.xfyun.cn，返回 MP3 base64。
 * 前端用 Audio 播放，避开移动端 Google / speechSynthesis 限制。
 */
apiRouter.post('/speech/tts', async (req, res) => {
  if (!hasIFlytek()) {
    res.status(503).json({
      error: '讯飞语音未配置',
      detail: '请在 server/.env 填写 IFLYTEK_*，并在控制台开通「在线语音合成」',
    })
    return
  }
  const text = typeof req.body?.text === 'string' ? req.body.text : ''
  const voice = typeof req.body?.voice === 'string' ? req.body.voice : undefined
  const rate = typeof req.body?.rate === 'number' ? req.body.rate : undefined
  if (!text.trim()) {
    res.status(400).json({ error: 'text 不能为空' })
    return
  }
  try {
    const result = await synthesizeIFlytekTts(text, { voice, rate })
    res.json(result)
  } catch (error) {
    const message = error instanceof Error ? error.message : '讯飞合成失败'
    const authFail = /10005|11200|授权|license/i.test(message)
    res.status(authFail ? 502 : 500).json({
      error: message,
      detail: authFail
        ? '请确认该 AppID 已在讯飞控制台开通「在线语音合成（流式版）」并添加发音人'
        : undefined,
    })
  }
})

/** Unified agent management entry — Domain Agents + IntentRouter skills. */
apiRouter.get('/agents', (_req, res) => {
  const catalog = getCatalogSummary()
  res.json({ agents: catalog.agents, skills: catalog.skills })
})

async function handleOrchestrate(req: import('express').Request, res: import('express').Response, useCopilotStudio = false) {
  try {
    const utterance = String(req.body?.utterance || '').trim()
    const attachments = normalizeAttachments(req.body?.attachments)
    if (!utterance && attachments.length === 0) {
      res.status(400).json({ error: 'utterance or attachments required' })
      return
    }
    const llmModel =
      typeof req.body?.llmModel === 'string' ? req.body.llmModel.trim().slice(0, 80) : undefined
    // Keep chat provider aligned with the header picker even after API restarts.
    if (llmModel) applyClientLlmModel(llmModel)
    const payload = {
      utterance: utterance || '请根据附件内容协助处理',
      locale: req.body?.locale,
      context: req.body?.context,
      turnId: typeof req.body?.turnId === 'string' ? req.body.turnId.slice(0, 100) : undefined,
      attachments: attachments.length ? attachments : undefined,
      llmModel: llmModel || undefined,
    }
    const result = useCopilotStudio
      ? await copilotStudioOrchestrate(payload)
      : await orchestrate(payload)
    res.json(result)
  } catch (err) {
    await repository.writeLog({
      agentName: 'Orchestrator',
      inputSummary: String(req.body?.utterance || ''),
      latencyMs: 0,
      success: false,
      errorMessage: err instanceof Error ? err.message : 'unknown',
    })
    const status = err instanceof CopilotStudioConfigurationError ? 503 : 500
    res.status(status).json({ error: err instanceof Error ? err.message : 'orchestrate failed' })
  }
}

apiRouter.post('/orchestrate', (req, res) => handleOrchestrate(req, res))
/** Explicit Copilot Studio SDK endpoint. DeepSeek remains available through /orchestrate when enabled. */
apiRouter.post('/copilot/message', (req, res) => handleOrchestrate(req, res, true))

/** Activity detail → AI 洞察（商机完成状况 + 近期拜访 + 结果 → 中文建议） */
apiRouter.post('/activity-insight', async (req, res) => {
  try {
    const activity = req.body?.activity
    if (!activity || typeof activity !== 'object' || !String(activity.orgName || '').trim()) {
      res.status(400).json({ error: 'activity.orgName required' })
      return
    }
    const result = await generateActivityInsight({
      activity: {
        id: String(activity.id || 'activity'),
        title: String(activity.title || ''),
        type: String(activity.type || 'visit'),
        status: String(activity.status || ''),
        time: activity.time ? String(activity.time) : undefined,
        location: activity.location ? String(activity.location) : undefined,
        orgName: String(activity.orgName),
        orgIndustry: activity.orgIndustry ? String(activity.orgIndustry) : undefined,
        notes: activity.notes ? String(activity.notes) : undefined,
        contacts: Array.isArray(activity.contacts)
          ? activity.contacts
              .filter((c: unknown) => c && typeof c === 'object')
              .map((c: { name?: string; role?: string }) => ({
                name: String(c.name || ''),
                role: c.role ? String(c.role) : undefined,
              }))
              .filter((c: { name: string }) => c.name)
          : undefined,
      },
      recentVisits: Array.isArray(req.body?.recentVisits)
        ? req.body.recentVisits
            .filter((v: unknown) => v && typeof v === 'object')
            .map((v: { title?: string; time?: string; status?: string; notes?: string }) => ({
              title: String(v.title || ''),
              time: v.time ? String(v.time) : undefined,
              status: v.status ? String(v.status) : undefined,
              notes: v.notes ? String(v.notes) : undefined,
            }))
            .filter((v: { title: string }) => v.title)
        : undefined,
      refreshNonce:
        typeof req.body?.refreshNonce === 'string'
          ? req.body.refreshNonce.slice(0, 64)
          : undefined,
    })
    res.json(result)
  } catch (err) {
    await repository.writeLog({
      agentName: 'ActivityInsight',
      inputSummary: String(req.body?.activity?.title || req.body?.activity?.orgName || ''),
      latencyMs: 0,
      success: false,
      errorMessage: err instanceof Error ? err.message : 'unknown',
    })
    res.status(500).json({ error: err instanceof Error ? err.message : 'activity insight failed' })
  }
})

/** Opportunity detail → AI 洞察（阶段缺口 + 近期拜访 + 草稿提示 → 中文建议） */
apiRouter.post('/opportunity-insight', async (req, res) => {
  try {
    const opportunity = req.body?.opportunity
    if (!opportunity || typeof opportunity !== 'object' || !String(opportunity.accountName || '').trim()) {
      res.status(400).json({ error: 'opportunity.accountName required' })
      return
    }
    if (!String(opportunity.name || '').trim() && !String(opportunity.id || '').trim()) {
      res.status(400).json({ error: 'opportunity.name or opportunity.id required' })
      return
    }
    const result = await generateOpportunityInsight({
      opportunity: {
        id: String(opportunity.id || 'opportunity'),
        name: String(opportunity.name || ''),
        accountName: String(opportunity.accountName),
        accountRef: opportunity.accountRef ? String(opportunity.accountRef) : undefined,
        stage: String(opportunity.stage || 'Identify'),
        amount: typeof opportunity.amount === 'number' ? opportunity.amount : undefined,
        currency: opportunity.currency ? String(opportunity.currency) : undefined,
        closeDate: opportunity.closeDate ? String(opportunity.closeDate) : undefined,
        productLine: opportunity.productLine ? String(opportunity.productLine) : undefined,
        quantity: typeof opportunity.quantity === 'number' ? opportunity.quantity : undefined,
        ownerName: opportunity.ownerName ? String(opportunity.ownerName) : undefined,
        contactName: opportunity.contactName ? String(opportunity.contactName) : undefined,
        syncLabel: opportunity.syncLabel ? String(opportunity.syncLabel) : undefined,
        kind: opportunity.kind === 'draft' || opportunity.kind === 'pipeline' ? opportunity.kind : undefined,
        budgetStatus: opportunity.budgetStatus ? String(opportunity.budgetStatus) : undefined,
        competition: opportunity.competition ? String(opportunity.competition) : undefined,
        missingForNextStage: Array.isArray(opportunity.missingForNextStage)
          ? opportunity.missingForNextStage.map((s: unknown) => String(s || '')).filter(Boolean)
          : undefined,
        supervisorHints: Array.isArray(opportunity.supervisorHints)
          ? opportunity.supervisorHints.map((s: unknown) => String(s || '')).filter(Boolean)
          : undefined,
        lastVisit:
          opportunity.lastVisit && typeof opportunity.lastVisit === 'object'
            ? {
                date: String(opportunity.lastVisit.date || ''),
                sentiment:
                  opportunity.lastVisit.sentiment === 'positive' ||
                  opportunity.lastVisit.sentiment === 'risk' ||
                  opportunity.lastVisit.sentiment === 'neutral'
                    ? opportunity.lastVisit.sentiment
                    : undefined,
                summary: opportunity.lastVisit.summary
                  ? String(opportunity.lastVisit.summary)
                  : undefined,
              }
            : null,
        winForecast:
          opportunity.winForecast &&
          typeof opportunity.winForecast === 'object' &&
          typeof opportunity.winForecast.probability === 'number'
            ? {
                probability: opportunity.winForecast.probability,
                source: opportunity.winForecast.source === 'crm' ? 'crm' : 'ai',
              }
            : null,
        contacts: Array.isArray(opportunity.contacts)
          ? opportunity.contacts
              .filter((c: unknown) => c && typeof c === 'object')
              .map((c: { name?: string; role?: string; title?: string }) => ({
                name: String(c.name || ''),
                role: c.role ? String(c.role) : undefined,
                title: c.title ? String(c.title) : undefined,
              }))
              .filter((c: { name: string }) => c.name)
          : undefined,
      },
      recentVisits: Array.isArray(req.body?.recentVisits)
        ? req.body.recentVisits
            .filter((v: unknown) => v && typeof v === 'object')
            .map((v: { title?: string; time?: string; status?: string; notes?: string }) => ({
              title: String(v.title || ''),
              time: v.time ? String(v.time) : undefined,
              status: v.status ? String(v.status) : undefined,
              notes: v.notes ? String(v.notes) : undefined,
            }))
            .filter((v: { title: string }) => v.title)
        : undefined,
      refreshNonce:
        typeof req.body?.refreshNonce === 'string'
          ? req.body.refreshNonce.slice(0, 64)
          : undefined,
    })
    res.json(result)
  } catch (err) {
    await repository.writeLog({
      agentName: 'OpportunityInsight',
      inputSummary: String(req.body?.opportunity?.name || req.body?.opportunity?.accountName || ''),
      latencyMs: 0,
      success: false,
      errorMessage: err instanceof Error ? err.message : 'unknown',
    })
    res.status(500).json({ error: err instanceof Error ? err.message : 'opportunity insight failed' })
  }
})

apiRouter.get('/drafts', async (_req, res) => {
  res.json({ drafts: await repository.listAllDrafts() })
})

apiRouter.put('/drafts/:key', async (req, res) => {
  const key = req.params.key
  const body = req.body as DraftPayload
  if (!body || body.idempotencyKey !== key) {
    res.status(400).json({ error: 'idempotencyKey mismatch' })
    return
  }
  if (body.kind === 'activity') {
    res.json(await repository.upsertActivity(body))
    return
  }
  res.json(await repository.upsertOpportunityDraft(body))
})

apiRouter.post('/drafts/:key/confirm', async (req, res) => {
  try {
    const fail = Boolean(req.body?.fail)
    const draft = await repository.confirmAndSync(req.params.key, { fail })
    if (!draft) {
      res.status(404).json({ error: 'not found' })
      return
    }
    res.json(draft)
  } catch (err) {
    res.status(404).json({ error: err instanceof Error ? err.message : 'not found' })
  }
})

apiRouter.post('/drafts/:key/discard', async (req, res) => {
  const draft = await repository.discardDraft(req.params.key)
  if (!draft) {
    res.status(404).json({ error: 'not found' })
    return
  }
  res.json(draft)
})

apiRouter.get('/opportunities', async (_req, res) => {
  const opportunities = await repository.listOpportunities()
  const items = await Promise.all(opportunities.map(async (opp) => {
    const [account, contacts] = await Promise.all([
      repository.getAccount(opp.accountId),
      repository.getContactsForAccount(opp.accountId),
    ])
    const contact = contacts[0]
    return {
      ...opp,
      accountExternalKey: account?.externalKey,
      accountLastVisitAt: account?.lastVisitAt,
      accountVisitCount30d: account?.visitCount30d,
      accountNpsDelta: account?.npsDelta,
      accountNotes: account?.notes,
      primaryContact: contact
        ? { name: contact.name, title: contact.title || '' }
        : null,
      // Seed CRM records do not carry an official win-rate forecast field.
      crmWinProbability: null as number | null,
      ownerName: null as string | null,
    }
  }))
  res.json({
    opportunities: items,
    dataSource: repository.mode,
    note: '管线来自 Dataverse 种子/内存库；无 CRM 赢单预测字段时前端应显示「暂无可靠预测」。',
  })
})

apiRouter.get('/accounts', async (_req, res) => {
  res.json({ accounts: await repository.listAccounts() })
})

apiRouter.post('/accounts/:id/contacts', async (req, res) => {
  const account = await repository.getAccount(req.params.id) || await resolveAccount(req.params.id)
  if (!account) {
    res.status(404).json({ error: 'account not found' })
    return
  }
  const body = (req.body || {}) as {
    name?: unknown
    title?: unknown
    phone?: unknown
  }
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  if (!name) {
    res.status(400).json({ error: 'name is required' })
    return
  }
  if (name.length > 100) {
    res.status(400).json({ error: 'name is too long' })
    return
  }
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  const phone = typeof body.phone === 'string' ? body.phone.trim() : ''
  try {
    const contact = await repository.createContact({
      accountId: account.id,
      name,
      title: title || undefined,
      phone: phone || undefined,
    })
    res.status(201).json({
      contact,
      meta: {
        dataSource: repository.mode,
        accountId: account.id,
        accountRef: account.externalKey,
        note: '联系人已写入 Dataverse；部门/角色等扩展字段仍可能显示为待补充。',
      },
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'create contact failed'
    res.status(502).json({ error: message })
  }
})

apiRouter.get('/accounts/:id', async (req, res) => {
  const account = await repository.getAccount(req.params.id) || await resolveAccount(req.params.id)
  if (!account) {
    res.status(404).json({ error: 'account not found' })
    return
  }
  const { message: profileMsg, mode: profileMode } = await synthesizeAccountProfile(account)
  const [orders, activitiesAll, opportunityDraftsAll, contacts, opportunities] = await Promise.all([
    repository.getOrdersForAccount(account.id),
    repository.listActivityDrafts(),
    repository.listOpportunityDrafts(),
    repository.getContactsForAccount(account.id),
    repository.getOpportunitiesForAccount(account.id),
  ])
  const shipments = (await Promise.all(orders.map((o) => repository.getShipmentForOrder(o.id))))
    .filter((shipment) => shipment !== undefined)
  const activities = activitiesAll.filter(
      (a) =>
        a.accountId === account.id ||
        a.accountRef === account.externalKey ||
        a.accountName === account.name,
    )
  const opportunityDrafts = opportunityDraftsAll.filter(
      (d) =>
        d.accountId === account.id ||
        d.accountRef === account.externalKey ||
        d.accountName === account.name,
    )
  res.json({
    account,
    contacts,
    opportunities: opportunities.map((opp) => ({
      ...opp,
      // Seed CRM records do not carry an official win-rate forecast field.
      crmWinProbability: null as number | null,
      ownerName: null as string | null,
      nextAction: null as { label: string; dueAt: string } | null,
    })),
    opportunityDrafts,
    orders,
    shipments,
    activities,
    profile: profileMsg,
    meta: {
      dataSource: repository.mode,
      profileMode,
      asOf: new Date().toISOString(),
      // Fields not yet modeled in seed / Dataverse demo tables
      missingFields: [
        'accountType',
        'accountStatus',
        'ownerName',
        'address',
        'contact.department',
        'contact.role',
        'contact.lastContactAt',
        'crmWinProbability',
        'equipmentInstalled',
        'serviceTickets',
      ],
      note: '客户画像读路径来自 Dataverse 种子/内存库；缺失字段前端应显示「待补充」，不可编造。',
    },
  })
})

apiRouter.get('/orders', async (req, res) => {
  const q = String(req.query.account || '')
  const account = q ? await resolveAccount(q) || await repository.getAccount(q) : undefined
  if (!account) {
    const [orders, shipments] = await Promise.all([repository.listOrders(), repository.listShipments()])
    res.json({ orders, shipments })
    return
  }
  const orders = await repository.getOrdersForAccount(account.id)
  const shipments = (await Promise.all(orders.map((o) => repository.getShipmentForOrder(o.id))))
    .filter((shipment) => shipment !== undefined)
  res.json({ account, orders, shipments })
})

apiRouter.get('/logs', async (_req, res) => {
  res.json({ logs: await repository.listLogs(50) })
})

/** Aggregate invocation metrics by promptVersion / agent / success. */
apiRouter.get('/metrics', async (_req, res) => {
  const logs = await repository.listLogs(200)
  const byPrompt = new Map<string, { count: number; success: number; latencyMs: number }>()
  const byAgent = new Map<string, { count: number; success: number; fallback: number }>()
  for (const log of logs) {
    const pv = log.promptVersion || 'unknown'
    const promptRow = byPrompt.get(pv) || { count: 0, success: 0, latencyMs: 0 }
    promptRow.count += 1
    if (log.success) promptRow.success += 1
    promptRow.latencyMs += log.latencyMs || 0
    byPrompt.set(pv, promptRow)

    const agentRow = byAgent.get(log.agentName) || { count: 0, success: 0, fallback: 0 }
    agentRow.count += 1
    if (log.success) agentRow.success += 1
    if (log.fallbackReason) agentRow.fallback += 1
    byAgent.set(log.agentName, agentRow)
  }
  const business = await repository.computeMetrics()
  res.json({
    invocationCount: logs.length,
    byPromptVersion: Object.fromEntries(
      [...byPrompt.entries()].map(([key, value]) => [
        key,
        {
          ...value,
          avgLatencyMs: value.count ? Math.round(value.latencyMs / value.count) : 0,
        },
      ]),
    ),
    byAgent: Object.fromEntries(byAgent),
    business,
  })
})

apiRouter.get('/conversations/:sessionKey', async (req, res) => {
  const conv = await repository.getConversation(req.params.sessionKey)
  if (!conv) {
    res.status(404).json({ error: 'not found' })
    return
  }
  res.json({
    ...conv,
    context: parseConversationContext(conv.contextJson),
    messages: JSON.parse(conv.messagesJson),
  })
})

function readConversationId(body: unknown) {
  if (!body || typeof body !== 'object') return ''
  const record = body as Record<string, unknown>
  return String(record.conversationId || '').trim()
}

function readExpectedVersion(body: unknown) {
  if (!body || typeof body !== 'object') return NaN
  const record = body as Record<string, unknown>
  return Number(record.expectedVersion)
}

function sendWorkflowError(res: import('express').Response, err: unknown) {
  if (isWorkflowError(err)) {
    res.status(err.status).json({
      error: err.message,
      code: err.code,
      ...(err.workflow ? { workflow: err.workflow } : {}),
    })
    return
  }
  res.status(500).json({ error: err instanceof Error ? err.message : 'workflow failed' })
}

apiRouter.get('/workflows/:workflowId', async (req, res) => {
  try {
    const conversationId = String(req.query.conversationId || '').trim()
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId required' })
      return
    }
    const workflow = await loadWorkflowForConversation(conversationId, req.params.workflowId)
    res.json({ workflow })
  } catch (err) {
    sendWorkflowError(res, err)
  }
})

apiRouter.patch('/workflows/:workflowId/steps/:stepId', async (req, res) => {
  try {
    const conversationId = readConversationId(req.body)
    const expectedVersion = readExpectedVersion(req.body)
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId required' })
      return
    }
    if (!Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion required' })
      return
    }
    const workflow = await patchWorkflowStep({
      conversationId,
      workflowId: req.params.workflowId,
      stepId: req.params.stepId,
      expectedVersion,
      payload: req.body?.payload,
    })
    res.json({ workflow })
  } catch (err) {
    sendWorkflowError(res, err)
  }
})

apiRouter.post('/workflows/:workflowId/steps/:stepId/confirm', async (req, res) => {
  try {
    const conversationId = readConversationId(req.body)
    const expectedVersion = readExpectedVersion(req.body)
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId required' })
      return
    }
    if (!Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion required' })
      return
    }
    const workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: req.params.workflowId,
      stepId: req.params.stepId,
      expectedVersion,
      payload: req.body?.payload,
    })
    res.json({ workflow })
  } catch (err) {
    sendWorkflowError(res, err)
  }
})

apiRouter.post('/workflows/:workflowId/steps/:stepId/retry', async (req, res) => {
  try {
    const conversationId = readConversationId(req.body)
    const expectedVersion = readExpectedVersion(req.body)
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId required' })
      return
    }
    if (!Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion required' })
      return
    }
    const workflow = await retryWorkflowStep({
      conversationId,
      workflowId: req.params.workflowId,
      stepId: req.params.stepId,
      expectedVersion,
    })
    res.json({ workflow })
  } catch (err) {
    sendWorkflowError(res, err)
  }
})

apiRouter.post('/workflows/:workflowId/steps/:stepId/skip', async (req, res) => {
  try {
    const conversationId = readConversationId(req.body)
    const expectedVersion = readExpectedVersion(req.body)
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId required' })
      return
    }
    if (!Number.isFinite(expectedVersion)) {
      res.status(400).json({ error: 'expectedVersion required' })
      return
    }
    const workflow = await skipWorkflowStep({
      conversationId,
      workflowId: req.params.workflowId,
      stepId: req.params.stepId,
      expectedVersion,
      reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
    })
    res.json({ workflow })
  } catch (err) {
    sendWorkflowError(res, err)
  }
})

apiRouter.get('/dataverse/status', async (_req, res) => {
  const accounts = await repository.listAccounts()
  res.json({
    ok: true,
    mode: repository.mode,
    url: config.dataverseUrl,
    prefix: config.dataversePrefix,
    accounts: accounts.length,
  })
})
