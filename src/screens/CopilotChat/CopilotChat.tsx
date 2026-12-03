import './CopilotChat.css'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { ApiRequestError, api, type LlmModelOption } from '../../api/client'
import type {
  AccountProfile,
  AgentMessage,
  DraftPayload,
  EmailDraftFields,
  MessageUiBlock,
  OrchestratorAttachment,
  WorkflowRun,
  WorkflowStep,
} from '../../agents/types'
import { listAccountsFromApi } from '../../data/accounts'
import { copilotOrchestrate } from '../../agents/copilotStudioClient'
import { getOrchestratorMode, orchestrate } from '../../agents/orchestratorClient'
import { AddInsightTaskSheet } from '../../components/AddInsightTaskSheet'
import { EmailComposeModal } from '../../components/EmailComposeModal'
import type { InsightAction } from '../../data/activityInsight'
import {
  appendMessages,
  createConversation,
  deleteConversation,
  listConversations,
  loadConversation,
  replaceMessage,
  saveConversation,
  setAccountContext,
  switchConversation,
  updateMessage,
  type ConversationState,
  type ConversationSummary,
} from '../../data/conversationStore'
import {
  confirmAndSyncDetailed,
  discardDraft,
  refreshDraftsFromApi,
  upsertDraft,
} from '../../data/dataverse'
import { sendEmailViaPowerAutomate } from '../../data/sendEmailFlow'
import { canConfirmDraft } from '../../data/syncStatus'
import {
  readActiveWorkflow,
  readActiveWorkflowMessageId,
  writeActiveWorkflow,
} from '../../data/workflowContext'
import { useSpeechRecognition } from '../../speech/useSpeechRecognition'
import {
  armSpeechGate,
  cancelSpeech,
  disarmSpeechGate,
  speakText,
  unlockSpeech,
} from '../../speech/tts'
import { ChatContextBar } from './ChatContextBar'
import { ChatDock } from './ChatDock'
import { ChatEmpty } from './ChatEmpty'
import { ChatHeader } from './ChatHeader'
import { ChatMessageList } from './ChatMessageList'
import { ChatNotice } from './ChatNotice'
import { formatDueDateLabel } from '../../data/insightTasks'
import {
  ATTACH_MAX_BYTES,
  ATTACH_MAX_COUNT,
  BOT_NAME,
  CONTEXT_CHIPS,
  MODEL_FALLBACK_LABEL,
  NEAR_BOTTOM_PX,
  PROGRESS_PHASES,
  classifyFailure,
  followupActionFromPulse,
  formatBytes,
  fileToPreviewDataUrl,
  guessAttachmentMime,
  isImageAttachment,
  isWorkflowOwnedDraft,
  normalizeAssistantMessages,
  progressPhasesFor,
  resolveWorkflowAnchorMessageId,
  revokeAttachmentPreview,
  stripSpeakable,
  toMessageAttachmentPreviews,
  toOrchestratorAttachments,
  uid,
  workflowErrorMessage,
  type PendingAttachment,
} from './chatHelpers'

type GenerationHandle = {
  id: number
  controller: AbortController
  stopped: boolean
  completed: boolean
  assistantId: string
}

type Props = {
  initialPrompt?: string
  onBack?: () => void
  onOpenAccount?: (accountKey: string) => void
  onOpenOpportunity?: () => void
}

/** DeepSeek is the demo default; Copilot Studio remains available behind an explicit flag. */
const CHAT_PROVIDER =
  import.meta.env.VITE_CHAT_PROVIDER?.trim().toLowerCase() === 'copilotstudio'
    ? 'copilotstudio'
    : 'deepseek'

export function CopilotChat(props: Props) {
  return <NativeChat {...props} />
}

function NativeChat({
  initialPrompt = '',
  onBack,
  onOpenAccount,
  onOpenOpportunity,
}: Props) {
  const speech = useSpeechRecognition()
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const draftsStartRef = useRef<HTMLDivElement | null>(null)
  const workflowStartRef = useRef<HTMLDivElement | null>(null)
  const stickToBottomRef = useRef(true)
  /** After focusing the composer, force pin-to-bottom through keyboard animation. */
  const forcePinBottomUntilRef = useRef(0)
  const genRef = useRef<GenerationHandle | null>(null)
  const genSeqRef = useRef(0)
  const prevDraftCountRef = useRef(0)
  const [input, setInput] = useState(initialPrompt)
  const [conversation, setConversation] = useState<ConversationState>(() => loadConversation())
  const conversationRef = useRef(conversation)
  const [busy, setBusy] = useState(false)
  const [generating, setGenerating] = useState(false)
  const [workflowBusy, setWorkflowBusy] = useState(false)
  const [activeWorkflow, setActiveWorkflow] = useState<WorkflowRun | null>(() =>
    readActiveWorkflow(loadConversation().context) || null,
  )
  const activeWorkflowRef = useRef(activeWorkflow)
  activeWorkflowRef.current = activeWorkflow
  // Chat only shows drafts from this session's turns — not the global draft mirror.
  const [drafts, setDrafts] = useState<DraftPayload[]>([])
  const [attachments, setAttachments] = useState<PendingAttachment[]>([])
  const [showNewMsgHint, setShowNewMsgHint] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [moreChipsOpen, setMoreChipsOpen] = useState(false)
  const [conversationList, setConversationList] = useState<ConversationSummary[]>(() =>
    listConversations(),
  )
  const [composerMode, setComposerMode] = useState<'text' | 'voice'>('text')
  /** When auto-TTS is blocked, keep reply text for one-tap replay inside a user gesture. */
  const [pendingSpeakText, setPendingSpeakText] = useState('')
  const [syncNotice, setSyncNotice] = useState('')
  const [emailDraft, setEmailDraft] = useState<EmailDraftFields | null>(null)
  const [emailSourceMessageId, setEmailSourceMessageId] = useState<string | null>(null)
  const [sentEmailMessageIds, setSentEmailMessageIds] = useState<Set<string>>(() => new Set())
  const [emailModalOpen, setEmailModalOpen] = useState(false)
  const [emailSending, setEmailSending] = useState(false)
  const [emailSendError, setEmailSendError] = useState<string | null>(null)
  const [taskAction, setTaskAction] = useState<InsightAction | null>(null)
  const [taskActivityId, setTaskActivityId] = useState('')
  const [taskActivityTitle, setTaskActivityTitle] = useState('')
  const [taskOrgName, setTaskOrgName] = useState('')
  const [llmModelId, setLlmModelId] = useState('')
  const [llmModelLabel, setLlmModelLabel] = useState(MODEL_FALLBACK_LABEL)
  const [llmModels, setLlmModels] = useState<LlmModelOption[]>([])
  const [modelMenuOpen, setModelMenuOpen] = useState(false)
  const [modelSwitching, setModelSwitching] = useState(false)
  const [accountPickerOpen, setAccountPickerOpen] = useState(false)
  const [accountOptions, setAccountOptions] = useState<AccountProfile[]>([])
  const [accountOptionsLoading, setAccountOptionsLoading] = useState(false)
  const modelPickerRef = useRef<HTMLDivElement | null>(null)
  const accountPickerRef = useRef<HTMLDivElement | null>(null)
  const voicePreferredRef = useRef(false)
  /** After a voice turn, auto-speak the assistant reply (needs unlockSpeech in the mic gesture). */
  const speakReplyAfterTurnRef = useRef(false)
  const stopSpeakRef = useRef<(() => void) | null>(null)
  const composerModeRef = useRef(composerMode)
  const historyPanelRef = useRef<HTMLDivElement | null>(null)
  const syncNoticeTimerRef = useRef<number | null>(null)
  const SYNC_NOTICE_MS = 5000

  function clearSyncNotice() {
    if (syncNoticeTimerRef.current != null) {
      window.clearTimeout(syncNoticeTimerRef.current)
      syncNoticeTimerRef.current = null
    }
    setSyncNotice('')
  }

  function showSyncNotice(message: string) {
    const text = message.trim()
    if (!text) {
      clearSyncNotice()
      return
    }
    if (syncNoticeTimerRef.current != null) {
      window.clearTimeout(syncNoticeTimerRef.current)
    }
    setSyncNotice(text)
    syncNoticeTimerRef.current = window.setTimeout(() => {
      syncNoticeTimerRef.current = null
      setSyncNotice('')
    }, SYNC_NOTICE_MS)
  }

  useEffect(() => {
    composerModeRef.current = composerMode
  }, [composerMode])

  useEffect(() => {
    return () => {
      if (syncNoticeTimerRef.current != null) {
        window.clearTimeout(syncNoticeTimerRef.current)
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    void api
      .health()
      .then((health) => {
        if (cancelled) return
        setLlmModelId(health.llmModel || '')
        setLlmModelLabel(health.llmModelLabel || health.llmModel || MODEL_FALLBACK_LABEL)
        setLlmModels(health.llmModels || [])
      })
      .catch(() => {
        if (cancelled) return
        setLlmModelLabel(MODEL_FALLBACK_LABEL)
        setLlmModels([])
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!modelMenuOpen && !accountPickerOpen) return
    function onPointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null
      if (!target) return
      const el = target as Element
      // Portaled mobile model sheet lives under body, outside pickerRef.
      const inModelMenu =
        typeof el.closest === 'function' &&
        Boolean(el.closest('.model-switcher__menu, .model-switcher__portal'))
      if (modelMenuOpen && !modelPickerRef.current?.contains(target) && !inModelMenu) {
        setModelMenuOpen(false)
      }
      if (accountPickerOpen && !accountPickerRef.current?.contains(target)) {
        setAccountPickerOpen(false)
      }
    }
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if (event.key !== 'Escape') return
      setModelMenuOpen(false)
      setAccountPickerOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown, { passive: true })
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [modelMenuOpen, accountPickerOpen])

  const canSwitchModel = llmModels.length > 1

  async function ensureAccountOptions() {
    if (accountOptions.length > 0 || accountOptionsLoading) return
    setAccountOptionsLoading(true)
    try {
      const list = await listAccountsFromApi()
      setAccountOptions(list)
    } catch {
      setAccountOptions([])
      showSyncNotice('客户列表加载失败，请稍后重试')
    } finally {
      setAccountOptionsLoading(false)
    }
  }

  async function onOpenAccountPicker() {
    setModelMenuOpen(false)
    setAccountPickerOpen(true)
    await ensureAccountOptions()
  }

  function onSelectAccount(account: AccountProfile) {
    const currentRef = conversationRef.current.context.accountRef || conversationRef.current.context.accountId
    if (account.accountRef === currentRef) {
      setAccountPickerOpen(false)
      return
    }
    setConversationState(
      setAccountContext(conversationRef.current, {
        accountRef: account.accountRef,
        accountName: account.accountName,
      }),
    )
    setAccountPickerOpen(false)
    showSyncNotice(`已切换客户：${account.accountName}`)
  }

  async function onSelectLlmModel(modelId: string) {
    if (!modelId || modelId === llmModelId || modelSwitching) {
      setModelMenuOpen(false)
      return
    }
    setModelSwitching(true)
    try {
      const result = await api.setLlmModel(modelId)
      setLlmModelId(result.llmModel)
      setLlmModelLabel(result.llmModelLabel || result.llmModel)
      setLlmModels(result.llmModels || [])
      setModelMenuOpen(false)
      const providerHint = result.llmProviderLabel ? `（${result.llmProviderLabel}）` : ''
      showSyncNotice(`已切换模型：${result.llmModelLabel || result.llmModel}${providerHint}`)
    } catch (err) {
      const detail =
        err instanceof ApiRequestError
          ? err.detail || err.message
          : err instanceof Error
            ? err.message
            : '切换模型失败'
      showSyncNotice(detail)
      setModelMenuOpen(false)
    } finally {
      setModelSwitching(false)
    }
  }

  const messages = useMemo(() => conversation.messages, [conversation.messages])
  const isEmpty = messages.length === 0
  const hasSendable = Boolean(input.trim() || attachments.length)
  const canSend = hasSendable && !busy && !generating && composerMode === 'text'
  const accountKey = conversation.context.accountRef || conversation.context.accountId
  const activeAccountName = conversation.context.accountName?.trim() || ''
  const visibleDrafts = useMemo(
    () => drafts.filter((draft) => !isWorkflowOwnedDraft(draft, activeWorkflow)),
    [drafts, activeWorkflow],
  )

  function persistWorkflow(next: WorkflowRun, messageId?: string) {
    setActiveWorkflow(next)
    const ctx = writeActiveWorkflow(conversationRef.current.context, next, messageId)
    const saved = saveConversation({ ...conversationRef.current, context: ctx })
    setConversationState(saved)
  }

  const workflowAnchorMessageId = useMemo(
    () =>
      resolveWorkflowAnchorMessageId(
        conversation.messages,
        readActiveWorkflowMessageId(conversation.context),
      ) || null,
    [conversation.messages, conversation.context],
  )

  // Rehydrate workflow from API after refresh / conversation switch (local snapshot already applied on switch).
  useEffect(() => {
    const conversationId = conversation.conversationId
    const local = readActiveWorkflow(conversation.context)
    if (!local?.id || !conversationId) return
    let cancelled = false
    void api
      .getWorkflow(local.id, conversationId)
      .then((res) => {
        if (cancelled) return
        persistWorkflow(res.workflow)
      })
      .catch(() => {
        /* Keep local snapshot when API is unreachable. */
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only rehydrate on conversation change
  }, [conversation.conversationId])

  useEffect(() => {
    const isIOS =
      /iP(hone|od|ad)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    if (isIOS) return
    const t = window.setTimeout(() => inputRef.current?.focus(), 60)
    return () => window.clearTimeout(t)
  }, [])

  // Voice-First: prefer mic when ASR is available.
  useEffect(() => {
    if (voicePreferredRef.current) return
    if (!speech.supported) return
    voicePreferredRef.current = true
    const t = window.setTimeout(() => setComposerMode('voice'), 0)
    return () => window.clearTimeout(t)
  }, [speech.supported, speech.provider])

  useEffect(() => {
    return () => {
      stopSpeakRef.current?.()
      stopSpeakRef.current = null
      disarmSpeechGate()
      cancelSpeech()
    }
  }, [])

  // Refresh the global draft mirror for other screens; do not inject into chat UI.
  useEffect(() => {
    void refreshDraftsFromApi().catch(() => {
      /* local mirror stays as-is */
    })
  }, [])

  const attachmentsRef = useRef(attachments)
  useEffect(() => {
    attachmentsRef.current = attachments
  }, [attachments])
  useEffect(() => {
    return () => {
      attachmentsRef.current.forEach((a) => revokeAttachmentPreview(a.previewUrl))
      genRef.current?.controller.abort()
    }
  }, [])

  useEffect(() => {
    if (!historyOpen) return
    function onPointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null
      if (!target) return
      if (historyPanelRef.current?.contains(target)) return
      const actions = (event.target as HTMLElement | null)?.closest?.('.chat-screen__actions')
      if (actions) return
      setHistoryOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
    }
  }, [historyOpen])

  useEffect(() => {
    const el = bodyRef.current
    if (!el) return

    const draftCount = drafts.length
    const draftsJustAppeared = draftCount > prevDraftCountRef.current
    prevDraftCountRef.current = draftCount

    if (!stickToBottomRef.current) {
      setShowNewMsgHint(true)
      return
    }

    // When drafts arrive, pin the draft block under the last message instead of
    // jumping to the card bottom (which made the tall card look like it covered chat).
    const run = () => {
      if (draftsJustAppeared && draftsStartRef.current) {
        draftsStartRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
      } else {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
      }
      setShowNewMsgHint(false)
    }

    // Wait a frame so draft layout height is committed before scrolling.
    const id = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(run)
    })
    return () => window.cancelAnimationFrame(id)
  }, [messages, drafts, generating])

  // Soft keyboard (visualViewport shrink) — keep the latest message above the composer.
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const onViewport = () => {
      if (composerModeRef.current !== 'text') return
      const force = Date.now() < forcePinBottomUntilRef.current
      if (!force && !stickToBottomRef.current) return
      const el = bodyRef.current
      if (!el) return
      stickToBottomRef.current = true
      el.scrollTop = el.scrollHeight
    }
    vv.addEventListener('resize', onViewport)
    vv.addEventListener('scroll', onViewport)
    window.addEventListener('resize', onViewport)
    return () => {
      vv.removeEventListener('resize', onViewport)
      vv.removeEventListener('scroll', onViewport)
      window.removeEventListener('resize', onViewport)
    }
  }, [])

  function onBodyScroll() {
    const el = bodyRef.current
    if (!el) return
    // While the soft keyboard is opening, ignore "not at bottom" readings caused by
    // the viewport shrinking mid-animation — otherwise stickToBottom flips off.
    if (Date.now() < forcePinBottomUntilRef.current) {
      stickToBottomRef.current = true
      return
    }
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    const nearBottom = distance < NEAR_BOTTOM_PX
    stickToBottomRef.current = nearBottom
    if (nearBottom) setShowNewMsgHint(false)
  }

  function scrollToLatest(behavior: ScrollBehavior = 'smooth') {
    const el = bodyRef.current
    if (!el) return
    stickToBottomRef.current = true
    setShowNewMsgHint(false)
    // Immediate jump first (mobile keyboard often ignores a lone smooth scroll).
    el.scrollTop = el.scrollHeight
    if (behavior === 'smooth') {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
    }
  }

  /** Call when opening the soft keyboard — pin chat to the newest message. */
  function pinToLatestForKeyboard() {
    stickToBottomRef.current = true
    forcePinBottomUntilRef.current = Date.now() + 900
    scrollToLatest('auto')
    window.requestAnimationFrame(() => {
      scrollToLatest('auto')
      window.setTimeout(() => scrollToLatest('auto'), 120)
      window.setTimeout(() => scrollToLatest('auto'), 320)
      window.setTimeout(() => scrollToLatest('auto'), 560)
    })
  }

  function setConversationState(next: ConversationState) {
    conversationRef.current = next
    setConversation(next)
    setConversationList(listConversations())
  }

  function clearAttachments(list: PendingAttachment[] = attachments) {
    list.forEach((a) => revokeAttachmentPreview(a.previewUrl))
    setAttachments([])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  async function onPickFiles(fileList: FileList | null) {
    if (!fileList?.length) return
    const incoming = Array.from(fileList)
    const next: PendingAttachment[] = []
    const errors: string[] = []

    for (const file of incoming) {
      if (attachments.length + next.length >= ATTACH_MAX_COUNT) {
        errors.push(`最多 ${ATTACH_MAX_COUNT} 个附件`)
        break
      }
      if (file.size > ATTACH_MAX_BYTES) {
        errors.push(`${file.name} 超过 10MB`)
        continue
      }
      const mime = guessAttachmentMime(file)
      const isImage = isImageAttachment(file, mime)
      // Compressed data: thumb — full camera JPEGs get stripped from storage otherwise.
      let previewUrl: string | undefined
      if (isImage) {
        try {
          previewUrl = await fileToPreviewDataUrl(file)
        } catch {
          previewUrl = undefined
        }
      }
      next.push({
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        file,
        name: file.name || (isImage ? '图片' : '附件'),
        sizeLabel: formatBytes(file.size),
        kind: isImage ? 'image' : 'file',
        previewUrl,
      })
    }

    if (next.length) setAttachments((prev) => [...prev, ...next])
    if (errors.length) console.warn('[chat] attach', errors[0])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  function removeAttachment(id: string) {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id)
      revokeAttachmentPreview(target?.previewUrl)
      return prev.filter((a) => a.id !== id)
    })
  }

  function startProgressTicker(
    assistantId: string,
    generationId: number,
    utterance: string,
    hasAttachments: boolean,
  ) {
    const timers: number[] = []
    const phases = progressPhasesFor(utterance, hasAttachments)
    for (const phase of phases) {
      if (phase.afterMs === 0) continue
      const t = window.setTimeout(() => {
        const handle = genRef.current
        if (!handle || handle.id !== generationId || handle.stopped || handle.completed) return
        const next = updateMessage(conversationRef.current, assistantId, {
          progressLabel: phase.label,
        })
        setConversationState(next)
      }, phase.afterMs)
      timers.push(t)
    }
    return () => timers.forEach((t) => window.clearTimeout(t))
  }

  async function runGeneration(
    utterance: string,
    opts?: { retryAssistantId?: string; attachments?: OrchestratorAttachment[] },
  ) {
    // Guard with refs to avoid double-submit from stale closures.
    if (genRef.current) return

    const stamp = new Date().toISOString()
    const controller = new AbortController()
    const generationId = ++genSeqRef.current
    const assistantId = opts?.retryAssistantId || uid('asst')
    const existing = opts?.retryAssistantId
      ? conversationRef.current.messages.find((m) => m.id === opts.retryAssistantId)
      : undefined
    const requestAttachments =
      opts?.attachments?.length
        ? opts.attachments
        : existing?.retryAttachments?.length
          ? existing.retryAttachments
          : undefined
    const hasAttachments = Boolean(requestAttachments?.length)

    // Reserve the slot immediately so a second Enter cannot start another turn.
    genRef.current = {
      id: generationId,
      controller,
      stopped: false,
      completed: false,
      assistantId,
    }
    setGenerating(true)
    setHistoryOpen(false)
    clearSyncNotice()

    const pendingMsg: AgentMessage = {
      id: assistantId,
      role: 'assistant',
      agent_id: 'Orchestrator',
      agent_name: BOT_NAME,
      content: '',
      sources: [],
      confidence: 0,
      createdAt: stamp,
      deliveryStatus: 'pending',
      progressLabel: progressPhasesFor(utterance, hasAttachments)[0]?.label || PROGRESS_PHASES[0].label,
      retryUtterance: utterance,
      retryAttachments: requestAttachments,
    }

    let base = conversationRef.current
    if (opts?.retryAssistantId) {
      base = updateMessage(base, assistantId, {
        content: '',
        sources: [],
        confidence: 0,
        createdAt: stamp,
        completedAt: undefined,
        deliveryStatus: 'pending',
        progressLabel: progressPhasesFor(utterance, hasAttachments)[0]?.label || PROGRESS_PHASES[0].label,
        failureKind: undefined,
        retryUtterance: utterance,
        retryAttachments: requestAttachments,
        agent_id: 'Orchestrator',
        agent_name: BOT_NAME,
        agent_chain: undefined,
      })
    } else {
      base = appendMessages(base, [pendingMsg])
    }
    setConversationState(base)

    const handle = genRef.current!
    const stopTicker = startProgressTicker(assistantId, generationId, utterance, hasAttachments)

    const runAgent = CHAT_PROVIDER === 'deepseek' ? orchestrate : copilotOrchestrate
    const buildReq = () => ({
      utterance,
      turnId: assistantId,
      llmModel: llmModelId || undefined,
      attachments: requestAttachments,
      context: {
        ...conversationRef.current.context,
        conversationId: conversationRef.current.conversationId,
      },
    })

    try {
      let res: Awaited<ReturnType<typeof runAgent>>
      try {
        res = await runAgent(buildReq(), { signal: controller.signal })
      } catch (firstErr) {
        // Mobile radios often drop the first large POST after idle; one quiet retry.
        const networkish =
          (firstErr instanceof ApiRequestError && firstErr.kind === 'network') ||
          (firstErr instanceof Error &&
            /failed to fetch|network|load failed|连接/i.test(firstErr.message))
        const aborted =
          handle.stopped ||
          controller.signal.aborted ||
          (firstErr instanceof ApiRequestError && firstErr.kind === 'abort')
        if (!networkish || aborted || genRef.current?.id !== generationId) throw firstErr
        await new Promise((r) => window.setTimeout(r, 450))
        if (handle.stopped || controller.signal.aborted || genRef.current?.id !== generationId) {
          throw firstErr
        }
        res = await runAgent(buildReq(), { signal: controller.signal })
      }

      // Superseded by a newer turn — ignore. If stop raced with a finished response,
      // prefer the completed reply over a "stopped" label.
      if (genRef.current?.id !== generationId) return

      handle.completed = true
      handle.stopped = false
      const completedAt = new Date().toISOString()
      res.drafts.forEach((d) => upsertDraft(d))
      setDrafts((prev) => {
        const next = [...prev]
        for (const draft of res.drafts) {
          // Workflow owns its activity draft UI; keep mirror but skip parallel DraftCard.
          if (res.workflow && isWorkflowOwnedDraft(draft, res.workflow)) continue
          const index = next.findIndex((item) => item.idempotencyKey === draft.idempotencyKey)
          if (index >= 0) next[index] = draft
          else next.unshift(draft)
        }
        // Keep confirmed/synced cards; drop discarded; cap list.
        return next
          .filter((draft) => draft.syncStatus !== 'Discarded')
          .slice(0, 8)
      })
      const fallbackSteps = (res.steps || []).filter(
        (step) => step.status === 'fallback' || step.status === 'error',
      )
      showSyncNotice(
        res.degraded_reason ||
          (res.mode === 'heuristic'
            ? '当前为规则兜底模式（模型未成功调用；请检查 API Key / 网络或 OPENAI_BASE_URL 代理）。'
            : '') ||
          (fallbackSteps.length
            ? `部分步骤规则兜底：${fallbackSteps.map((s) => s.agentName).join('、')}`
            : ''),
      )

      const normalized = normalizeAssistantMessages(res.messages, completedAt)
      const withSteps = normalized.map((message, index) =>
        index === normalized.length - 1 && res.steps?.length
          ? {
              ...message,
              steps: res.steps,
              progressLabel: undefined,
              agent_name: message.agent_name?.trim() || BOT_NAME,
            }
          : {
              ...message,
              agent_name: message.agent_name?.trim() || BOT_NAME,
            },
      )
      const next = replaceMessage(
        conversationRef.current,
        assistantId,
        withSteps.length
          ? withSteps
          : [
              {
                id: assistantId,
                role: 'assistant',
                agent_id: 'Orchestrator',
                agent_name: BOT_NAME,
                content: '暂时没有可展示的答复。',
                sources: [{ kind: 'other', label: '无来源', ref: 'none' }],
                confidence: 0.4,
                createdAt: stamp,
                completedAt,
                deliveryStatus: 'complete',
              },
            ],
        res.context,
      )
      setConversationState(next)
      if (res.workflow) {
        const anchorId =
          resolveWorkflowAnchorMessageId(withSteps) ||
          withSteps[withSteps.length - 1]?.id ||
          assistantId
        persistWorkflow(res.workflow, anchorId)
      } else {
        setActiveWorkflow(readActiveWorkflow(next.context) || null)
      }
      console.info(
        `[chat] ok intent=${res.intent || '—'} mode=${res.mode || getOrchestratorMode()} ${res.latencyMs}ms`,
      )

      // Voice turn → auto-speak reply. Gate must stay armed from mic stop gesture.
      if (speakReplyAfterTurnRef.current) {
        speakReplyAfterTurnRef.current = false
        const spoken = stripSpeakable(
          (withSteps.length ? withSteps : next.messages.filter((m) => m.id === assistantId))
            .map((m) => m.content || '')
            .join('。'),
        )
        if (spoken) {
          stopSpeakRef.current?.()
          stopSpeakRef.current = speakText(spoken, {
            lang: 'zh-CN',
            onEnd: () => {
              stopSpeakRef.current = null
            },
            onError: () => {
              stopSpeakRef.current = null
              setPendingSpeakText(spoken)
            },
          })
        } else {
          disarmSpeechGate()
        }
      } else {
        disarmSpeechGate()
      }
    } catch (err) {
      speakReplyAfterTurnRef.current = false
      disarmSpeechGate()
      if (handle.completed || genRef.current?.id !== generationId) return

      const aborted =
        handle.stopped || (err instanceof ApiRequestError && err.kind === 'abort')
      if (aborted) {
        const stoppedAt = new Date().toISOString()
        const current = conversationRef.current.messages.find((m) => m.id === assistantId)
        const next = updateMessage(conversationRef.current, assistantId, {
          deliveryStatus: 'stopped',
          progressLabel: undefined,
          completedAt: stoppedAt,
          content: current?.content?.trim() ? current.content : '',
        })
        setConversationState(next)
        return
      }

      console.error('[chat] orchestrate failed', err)
      const failure = classifyFailure(err)
      const errAt = new Date().toISOString()
      const next = updateMessage(conversationRef.current, assistantId, {
        deliveryStatus: 'error',
        failureKind: failure.kind,
        content: failure.content,
        progressLabel: undefined,
        completedAt: errAt,
        confidence: 0,
        sources: [],
        retryUtterance: utterance,
        retryAttachments: requestAttachments,
      })
      setConversationState(next)
    } finally {
      stopTicker()
      if (genRef.current?.id === generationId) {
        genRef.current = null
      }
      setGenerating(Boolean(genRef.current))
      // Don't steal focus on phones — opening the keyboard mid-flight can cancel fetches.
      const coarse =
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(pointer: coarse)')?.matches)
      if (!coarse && composerModeRef.current !== 'voice') inputRef.current?.focus()
    }
  }

  function enterVoiceMode() {
    if (busy || generating) return
    if (!speech.supported) return
    // Arm TTS inside this tap so later auto-speak after a voice turn is allowed.
    unlockSpeech()
    setPendingSpeakText('')
    setComposerMode('voice')
    inputRef.current?.blur()
  }

  function exitVoiceMode() {
    speakReplyAfterTurnRef.current = false
    disarmSpeechGate()
    if (speech.listening) void speech.stop({ graceMs: 0 })
    setComposerMode('text')
    setPendingSpeakText('')
    // Keyboard opening shrinks the viewport — pin to the newest messages.
    pinToLatestForKeyboard()
    window.setTimeout(() => {
      inputRef.current?.focus()
      pinToLatestForKeyboard()
    }, 40)
  }

  /** Same tap-to-toggle pattern as 新建拜访 MicButton — avoids Android system ASR / long-press menus. */
  function toggleVoicePad() {
    if (busy || generating || !speech.supported) return
    if (pendingSpeakText) {
      replayPendingSpeak()
      return
    }
    if (speech.listening) {
      void finishVoiceTurn()
      return
    }
    beginVoiceTurn()
  }

  function replayPendingSpeak() {
    const text = pendingSpeakText.trim()
    if (!text) return
    unlockSpeech()
    setPendingSpeakText('')
    stopSpeakRef.current?.()
    stopSpeakRef.current = speakText(text, {
      lang: 'zh-CN',
      onEnd: () => {
        stopSpeakRef.current = null
      },
      onError: () => {
        stopSpeakRef.current = null
        setPendingSpeakText(text)
      },
    })
  }

  function beginVoiceTurn() {
    stopSpeakRef.current?.()
    stopSpeakRef.current = null
    cancelSpeech()
    setPendingSpeakText('')
    // Prime TTS inside this tap; keep-alive starts only after stop (mic must stay free).
    unlockSpeech()
    speakReplyAfterTurnRef.current = true
    speech.start('zh-CN')
  }

  async function finishVoiceTurn() {
    // Re-arm inside this tap — most recent gesture before async settle + orchestrate.
    unlockSpeech()
    armSpeechGate()
    speakReplyAfterTurnRef.current = true
    const text = await speech.stop()
    if (text.trim()) {
      void send(text)
    } else {
      speakReplyAfterTurnRef.current = false
      disarmSpeechGate()
    }
  }

  async function send(text: string) {
    const trimmed = text.trim()
    const pending = attachments
    if ((!trimmed && pending.length === 0) || busy || generating) return

    stopSpeakRef.current?.()
    stopSpeakRef.current = null
    // Keep the mobile TTS gate if this send came from a voice turn (auto-speak reply).
    cancelSpeech({ keepGate: speakReplyAfterTurnRef.current })

    let payloadAttachments: OrchestratorAttachment[] = []
    if (pending.length) {
      try {
        payloadAttachments = await toOrchestratorAttachments(pending)
      } catch {
        showSyncNotice('附件读取失败，请重试或改用文字说明。')
        return
      }
    }

    const messageAttachments = pending.length
      ? toMessageAttachmentPreviews(pending, payloadAttachments)
      : []
    // Bubble shows images/files + the user's own words; API gets a fallback when text is empty.
    const displayContent = trimmed
    const utterance = trimmed || (pending.length ? '请结合附件帮我处理' : '')

    const stamp = new Date().toISOString()
    const userMsg: AgentMessage = {
      id: uid('user'),
      role: 'user',
      agent_name: '你',
      content: displayContent,
      attachments: messageAttachments.length ? messageAttachments : undefined,
      sources: pending.map((a) => ({
        kind: 'other' as const,
        label: a.name,
        ref: a.kind,
      })),
      confidence: 1,
      createdAt: stamp,
      deliveryStatus: 'complete',
    }

    clearAttachments(pending)
    setInput('')
    const withUser = appendMessages(conversationRef.current, [userMsg])
    setConversationState(withUser)
    stickToBottomRef.current = true
    await runGeneration(utterance, {
      attachments: payloadAttachments.length ? payloadAttachments : undefined,
    })
  }

  function stopGeneration() {
    speakReplyAfterTurnRef.current = false
    disarmSpeechGate()
    stopSpeakRef.current?.()
    stopSpeakRef.current = null
    cancelSpeech()
    setPendingSpeakText('')
    const handle = genRef.current
    if (!handle || handle.completed) return
    handle.stopped = true
    handle.controller.abort()
    // Optimistic UI while abort settles; success path may still win the race.
    const current = conversationRef.current.messages.find((m) => m.id === handle.assistantId)
    if (current?.deliveryStatus === 'pending') {
      const next = updateMessage(conversationRef.current, handle.assistantId, {
        deliveryStatus: 'stopped',
        progressLabel: undefined,
        completedAt: new Date().toISOString(),
      })
      setConversationState(next)
    }
  }

  function retryMessage(m: AgentMessage) {
    if (busy || generating || !m.retryUtterance) return
    stickToBottomRef.current = true
    void runGeneration(m.retryUtterance, {
      retryAssistantId: m.id,
      attachments: m.retryAttachments,
    })
  }

  function updateDraft(next: DraftPayload) {
    setDrafts((prev) => prev.map((d) => (d.idempotencyKey === next.idempotencyKey ? next : d)))
    upsertDraft({ ...next, updatedAt: new Date().toISOString() })
  }

  function workflowFromError(err: unknown): WorkflowRun | null {
    if (!(err instanceof ApiRequestError) || !err.detail) return null
    try {
      const parsed = JSON.parse(err.detail) as { workflow?: WorkflowRun }
      return parsed.workflow?.type === 'visit_followup' ? parsed.workflow : null
    } catch {
      return null
    }
  }

  async function refreshActiveWorkflow(): Promise<WorkflowRun | null> {
    const current = activeWorkflowRef.current
    const conversationId = conversationRef.current.conversationId
    if (!current?.id || !conversationId) return null
    const res = await api.getWorkflow(current.id, conversationId)
    persistWorkflow(res.workflow)
    return res.workflow
  }

  async function runWorkflowMutation(
    mutate: (version: number) => Promise<{ workflow: WorkflowRun }>,
  ): Promise<WorkflowRun> {
    const current = activeWorkflowRef.current
    if (!current) throw new Error('无活动工作流')

    const syncFromErr = async (err: unknown) => {
      const embedded = workflowFromError(err)
      if (embedded) {
        persistWorkflow(embedded)
        return embedded
      }
      try {
        return await refreshActiveWorkflow()
      } catch {
        return null
      }
    }

    try {
      const res = await mutate(current.version)
      persistWorkflow(res.workflow)
      return res.workflow
    } catch (err) {
      const latest = await syncFromErr(err)
      if (err instanceof ApiRequestError && err.status === 409 && latest) {
        try {
          const retried = await mutate(latest.version)
          persistWorkflow(retried.workflow)
          return retried.workflow
        } catch (retryErr) {
          await syncFromErr(retryErr)
          throw retryErr
        }
      }
      throw err
    }
  }

  async function handleWorkflowConfirm(step: WorkflowStep, payload: unknown) {
    if (!activeWorkflowRef.current || workflowBusy) return
    setWorkflowBusy(true)
    clearSyncNotice()
    try {
      await runWorkflowMutation((expectedVersion) =>
        api.confirmWorkflowStep(activeWorkflowRef.current!.id, step.id, {
          conversationId: conversationRef.current.conversationId,
          expectedVersion,
          payload,
        }),
      )
      showSyncNotice(
        step.kind === 'log_visit'
          ? '拜访已保存，请继续审阅商机。'
          : step.kind === 'update_opportunity'
            ? '商机步骤已完成，请安排下次拜访。'
            : '预约已保存。',
      )
      window.setTimeout(() => {
        workflowStartRef.current?.scrollIntoView({
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'auto'
            : 'smooth',
          block: 'nearest',
        })
      }, 50)
    } catch (err) {
      throw new Error(workflowErrorMessage(err))
    } finally {
      setWorkflowBusy(false)
    }
  }

  async function handleWorkflowSkip(step: WorkflowStep, reason?: string) {
    if (!activeWorkflowRef.current || workflowBusy) return
    setWorkflowBusy(true)
    clearSyncNotice()
    try {
      await runWorkflowMutation((expectedVersion) =>
        api.skipWorkflowStep(activeWorkflowRef.current!.id, step.id, {
          conversationId: conversationRef.current.conversationId,
          expectedVersion,
          reason,
        }),
      )
    } catch (err) {
      throw new Error(workflowErrorMessage(err))
    } finally {
      setWorkflowBusy(false)
    }
  }

  async function handleWorkflowRetry(step: WorkflowStep) {
    if (!activeWorkflowRef.current || workflowBusy) return
    setWorkflowBusy(true)
    clearSyncNotice()
    try {
      await runWorkflowMutation((expectedVersion) =>
        api.retryWorkflowStep(activeWorkflowRef.current!.id, step.id, {
          conversationId: conversationRef.current.conversationId,
          expectedVersion,
        }),
      )
    } catch (err) {
      throw new Error(workflowErrorMessage(err))
    } finally {
      setWorkflowBusy(false)
    }
  }

  async function handleWorkflowEditCompleted(step: WorkflowStep, payload: unknown) {
    if (!activeWorkflowRef.current || workflowBusy) return
    setWorkflowBusy(true)
    clearSyncNotice()
    try {
      await runWorkflowMutation((expectedVersion) =>
        api.patchWorkflowStep(activeWorkflowRef.current!.id, step.id, {
          conversationId: conversationRef.current.conversationId,
          expectedVersion,
          payload,
        }),
      )
      showSyncNotice('已撤回未执行的下游建议，请重新确认本步。')
    } catch (err) {
      throw new Error(workflowErrorMessage(err))
    } finally {
      setWorkflowBusy(false)
    }
  }

  async function handleConfirm(draft: DraftPayload) {
    if (!canConfirmDraft(draft)) {
      showSyncNotice('督导存在阻断项，请先补全必填信息后再确认同步。')
      return
    }
    setBusy(true)
    clearSyncNotice()
    try {
      const { draft: synced, viaApi } = await confirmAndSyncDetailed(draft)
      setDrafts((prev) => prev.map((d) => (d.idempotencyKey === synced.idempotencyKey ? synced : d)))
      if (!viaApi) {
        showSyncNotice(
          '后端确认接口不可用：草稿已保留为同步失败，不会伪造 SAP 成功。请检查 API 后重试。',
        )
      } else if (synced.syncStatus === 'SyncFailed') {
        showSyncNotice(synced.syncError || '同步失败，请修改后重试。')
      } else if (synced.syncStatus === 'Synced' && synced.kind === 'opportunity' && synced.confirmedAction === 'link_existing') {
        showSyncNotice('已按督导建议关联既有商机，并追加本次拜访证据。')
      }
    } catch (err) {
      console.error('[chat] confirm/sync failed', err)
      showSyncNotice('确认失败，请检查网络后重试。')
    } finally {
      setBusy(false)
    }
  }

  function openEmailDraft(messageId: string, draft: EmailDraftFields) {
    setEmailSourceMessageId(messageId)
    setEmailDraft(draft)
    setEmailSendError(null)
    setEmailModalOpen(true)
  }

  function openFollowupTaskSheet(ui: MessageUiBlock) {
    const action = followupActionFromPulse(ui)
    const accountName = ui.title?.trim() || activeAccountName || '客户'
    setTaskAction(action)
    setTaskActivityId(ui.accountKey?.trim() || `chat_${accountName}`)
    setTaskActivityTitle(accountName)
    setTaskOrgName(accountName)
  }

  async function handleSendEmail(next: EmailDraftFields) {
    setEmailSending(true)
    setEmailSendError(null)
    try {
      await sendEmailViaPowerAutomate(next)
      const sourceId = emailSourceMessageId
      if (sourceId) {
        setSentEmailMessageIds((prev) => {
          const nextIds = new Set(prev)
          nextIds.add(sourceId)
          return nextIds
        })
      }
      setEmailModalOpen(false)
      setEmailDraft(null)
      setEmailSourceMessageId(null)
      showSyncNotice('邮件已发送')
    } catch (err) {
      const message = err instanceof Error ? err.message : '发送失败，请稍后重试'
      setEmailSendError(message)
      clearSyncNotice()
    } finally {
      setEmailSending(false)
    }
  }

  async function handleDiscard(draft: DraftPayload) {
    setBusy(true)
    try {
      const discarded = await discardDraft(draft)
      setDrafts((prev) =>
        prev.map((d) => (d.idempotencyKey === discarded.idempotencyKey ? discarded : d)),
      )
    } finally {
      setBusy(false)
    }
  }

  function onChip(chip: { prompt: string }) {
    setMoreChipsOpen(false)
    void send(chip.prompt)
  }

  function onContextChip(chip: (typeof CONTEXT_CHIPS)[number]) {
    if (chip.id === 'more') {
      setMoreChipsOpen((open) => !open)
      return
    }
    if (chip.id === 'profile' && accountKey && onOpenAccount) {
      onOpenAccount(accountKey)
      return
    }
    if ('prompt' in chip && chip.prompt) onChip({ prompt: chip.prompt })
  }

  function onNewConversation() {
    if (generating) stopGeneration()
    clearAttachments()
    setConversationState(createConversation())
    setActiveWorkflow(null)
    setDrafts([])
    setShowNewMsgHint(false)
    setHistoryOpen(false)
    setInput('')
    clearSyncNotice()
  }

  function onToggleHistory() {
    setHistoryOpen((open) => {
      if (!open) setConversationList(listConversations())
      return !open
    })
  }

  function onSelectConversation(conversationId: string) {
    if (conversationId === conversationRef.current.conversationId) {
      setHistoryOpen(false)
      return
    }
    if (generating) stopGeneration()
    clearAttachments()
    const next = switchConversation(conversationId)
    if (!next) return
    setConversationState(next)
    setActiveWorkflow(readActiveWorkflow(next.context) || null)
    setDrafts([])
    setShowNewMsgHint(false)
    setHistoryOpen(false)
    setInput('')
    clearSyncNotice()
  }

  function onDeleteConversation(conversationId: string) {
    const deletingActive = conversationId === conversationRef.current.conversationId
    if (generating && deletingActive) stopGeneration()
    const next = deleteConversation(conversationId)
    setConversationState(next)
    if (deletingActive) {
      clearAttachments()
      setActiveWorkflow(readActiveWorkflow(next.context) || null)
      setDrafts([])
      setInput('')
      clearSyncNotice()
      setShowNewMsgHint(false)
    }
  }

  function onComposerKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (busy || generating) return
      void send(input)
    }
  }

  function resizeComposer() {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 120)}px`
  }

  useEffect(() => {
    resizeComposer()
  }, [input])

  return (
    <section className={`chat-screen${isEmpty ? ' is-empty' : ''}`} aria-busy={busy || generating}>
      <ChatHeader
        onBack={onBack}
        historyOpen={historyOpen}
        historyPanelRef={historyPanelRef}
        conversationList={conversationList}
        onToggleHistory={onToggleHistory}
        onNewConversation={onNewConversation}
        onSelectConversation={onSelectConversation}
        onDeleteConversation={onDeleteConversation}
        llmModelId={llmModelId}
        llmModelLabel={llmModelLabel}
        llmModels={llmModels}
        modelMenuOpen={modelMenuOpen}
        modelSwitching={modelSwitching}
        modelPickerRef={modelPickerRef}
        canSwitchModel={canSwitchModel}
        onToggleModelMenu={() => setModelMenuOpen((open) => !open)}
        onSelectLlmModel={(modelId) => {
          void onSelectLlmModel(modelId)
        }}
      />

      {activeAccountName ? (
        <ChatContextBar
          accountName={activeAccountName}
          accountKey={accountKey}
          open={accountPickerOpen}
          loading={accountOptionsLoading}
          options={accountOptions}
          pickerRef={accountPickerRef}
          onToggle={() => {
            if (accountPickerOpen) {
              setAccountPickerOpen(false)
              return
            }
            void onOpenAccountPicker()
          }}
          onSelect={onSelectAccount}
        />
      ) : null}

      <div
        className="chat-screen__body"
        ref={bodyRef}
        onScroll={onBodyScroll}
        aria-live="polite"
      >
        {isEmpty && visibleDrafts.length === 0 && !activeWorkflow ? (
          <ChatEmpty />
        ) : (
          <ChatMessageList
            messages={messages}
            isEmpty={isEmpty}
            accountKey={accountKey}
            busy={busy}
            generating={generating}
            workflowBusy={workflowBusy}
            activeWorkflow={activeWorkflow}
            workflowAnchorMessageId={workflowAnchorMessageId}
            visibleDrafts={visibleDrafts}
            sentEmailMessageIds={sentEmailMessageIds}
            draftsStartRef={draftsStartRef}
            workflowStartRef={workflowStartRef}
            onOpenAccount={onOpenAccount}
            onOpenOpportunity={onOpenOpportunity}
            onCreateFollowupTask={openFollowupTaskSheet}
            onOpenEmailDraft={openEmailDraft}
            onSendExample={(text) => {
              void send(text)
            }}
            onRetryMessage={retryMessage}
            onFocusComposerWithPrompt={(text) => {
              setInput(text)
              window.setTimeout(() => inputRef.current?.focus(), 40)
            }}
            onContextChip={onContextChip}
            onPersistWorkflow={persistWorkflow}
            onConfirmWorkflowStep={handleWorkflowConfirm}
            onSkipWorkflowStep={handleWorkflowSkip}
            onRetryWorkflowStep={handleWorkflowRetry}
            onEditCompletedWorkflowStep={handleWorkflowEditCompleted}
            onUpdateDraft={updateDraft}
            onConfirmDraft={(draft) => {
              void handleConfirm(draft)
            }}
            onDiscardDraft={(draft) => {
              void handleDiscard(draft)
            }}
            onRetryDraft={(draft) => {
              void handleConfirm({ ...draft, syncStatus: 'Draft' })
            }}
            modelSwitch={{
              modelId: llmModelId,
              modelLabel: llmModelLabel,
              models: llmModels,
              switching: modelSwitching,
              disabled: !canSwitchModel,
              onSelect: (modelId) => {
                void onSelectLlmModel(modelId)
              },
            }}
          />
        )}
      </div>

      {showNewMsgHint ? (
        <button type="button" className="chat-newmsg" onClick={() => scrollToLatest()}>
          有新消息
        </button>
      ) : null}

      {syncNotice ? (
        <ChatNotice
          message={syncNotice}
          durationMs={SYNC_NOTICE_MS}
          onClose={clearSyncNotice}
        />
      ) : null}

      <ChatDock
        isEmpty={isEmpty}
        busy={busy}
        generating={generating}
        canSend={canSend}
        input={input}
        composerMode={composerMode}
        moreChipsOpen={moreChipsOpen}
        attachments={attachments}
        speechSupported={speech.supported}
        speechListening={speech.listening}
        speechReady={speech.ready}
        pendingSpeakText={pendingSpeakText}
        inputRef={inputRef}
        fileInputRef={fileInputRef}
        onChip={onChip}
        onContextChip={onContextChip}
        onRemoveAttachment={removeAttachment}
        onPickFiles={onPickFiles}
        onEnterVoiceMode={enterVoiceMode}
        onExitVoiceMode={exitVoiceMode}
        onToggleVoicePad={toggleVoicePad}
        onInputChange={setInput}
        onComposerKeyDown={onComposerKeyDown}
        onComposerFocus={pinToLatestForKeyboard}
        onSend={() => {
          void send(input)
        }}
        onStopGeneration={stopGeneration}
      />

      <EmailComposeModal
        open={emailModalOpen}
        draft={emailDraft}
        busy={emailSending}
        error={emailSendError}
        onClose={() => {
          if (emailSending) return
          setEmailModalOpen(false)
          setEmailSendError(null)
        }}
        onSend={(next) => {
          void handleSendEmail(next)
        }}
      />

      <AddInsightTaskSheet
        open={Boolean(taskAction)}
        action={taskAction}
        activityId={taskActivityId}
        activityTitle={taskActivityTitle}
        orgName={taskOrgName}
        onClose={() => setTaskAction(null)}
        onAdded={({ dueDate }) => {
          showSyncNotice(`已添加跟进任务 · ${formatDueDateLabel(dueDate)}`)
        }}
      />
    </section>
  )
}
