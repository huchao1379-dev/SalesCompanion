import { ApiRequestError } from '../../api/client'
import type {
  AgentMessage,
  DraftPayload,
  MessageAttachmentPreview,
  MessageFailureKind,
  MessageUiBlock,
  OrchestratorAttachment,
  WorkflowRun,
} from '../../agents/types'
import type { InsightAction } from '../../data/activityInsight'

export type PendingAttachment = {
  id: string
  file: File
  name: string
  sizeLabel: string
  kind: 'image' | 'file'
  previewUrl?: string
}

export const ATTACH_ACCEPT =
  'image/*,.pdf,.txt,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.md,.rtf,.json'
export const ATTACH_MAX_COUNT = 5
export const ATTACH_MAX_BYTES = 10 * 1024 * 1024

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  log: 'text/plain',
  rtf: 'application/rtf',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
}

/** Prefer File.type; fall back to extension (Windows / some phones leave type empty). */
export function guessAttachmentMime(file: File): string {
  const typed = (file.type || '').trim().toLowerCase()
  if (typed && typed !== 'application/octet-stream') return typed
  const ext = /\.([a-z0-9]+)$/i.exec(file.name.trim())?.[1]?.toLowerCase() || ''
  return MIME_BY_EXT[ext] || typed || 'application/octet-stream'
}

/** Camera / album picks on phones often omit a reliable type — treat as image when name or MIME says so. */
export function isImageAttachment(file: File, mime = guessAttachmentMime(file)): boolean {
  if (mime.startsWith('image/')) return true
  const name = (file.name || '').toLowerCase()
  return /\.(png|jpe?g|gif|webp|bmp|heic|heif)$/i.test(name)
}

/** Full data: URL for <img> preview — avoids blob: CSP blocks on mobile / Power Apps. */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      if (result.startsWith('data:')) resolve(result)
      else reject(new Error('invalid data url'))
    }
    reader.onerror = () => reject(reader.error || new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

type CompressOpts = { maxEdge?: number; quality?: number; maxChars?: number }

function dataUrlToBase64(dataUrl: string) {
  const comma = dataUrl.indexOf(',')
  return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl
}

function drawToJpegDataUrl(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number,
  quality: number,
): string | null {
  const scale = Math.min(1, maxEdge / Math.max(width, height))
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(source, 0, 0, w, h)
  try {
    return canvas.toDataURL('image/jpeg', quality)
  } catch {
    return null
  }
}

/**
 * Re-encode phone photos to JPEG (handles HEIC via createImageBitmap on iOS).
 * Keeps payloads small enough for mobile networks + vision APIs.
 */
export async function compressImageToJpegDataUrl(
  file: File,
  opts: CompressOpts = {},
): Promise<string | null> {
  const maxEdge = opts.maxEdge ?? 1280
  const quality = opts.quality ?? 0.78
  const maxChars = opts.maxChars ?? 320_000

  const fitMaxChars = async (dataUrl: string): Promise<string | null> => {
    if (dataUrl.length <= maxChars) return dataUrl
    const steps: Array<{ edge: number; quality: number }> = [
      { edge: Math.min(900, maxEdge), quality: 0.65 },
      { edge: 720, quality: 0.55 },
      { edge: 540, quality: 0.45 },
    ]
    return new Promise<string | null>((resolve) => {
      const img = new Image()
      img.onload = () => {
        for (const step of steps) {
          const tighter = drawToJpegDataUrl(img, img.width, img.height, step.edge, step.quality)
          if (tighter && tighter.length <= maxChars) {
            resolve(tighter)
            return
          }
        }
        resolve(null)
      }
      img.onerror = () => resolve(null)
      img.src = dataUrl
    })
  }

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      const drawn = drawToJpegDataUrl(bitmap, bitmap.width, bitmap.height, maxEdge, quality)
      bitmap.close()
      if (drawn) return fitMaxChars(drawn)
    } catch {
      /* HEIC on some Androids / older WebViews — fall through */
    }
  }

  try {
    const raw = await fileToDataUrl(file)
    const drawn = await new Promise<string | null>((resolve) => {
      const img = new Image()
      img.onload = () => {
        resolve(drawToJpegDataUrl(img, img.width, img.height, maxEdge, quality))
      }
      img.onerror = () => resolve(null)
      img.src = raw
    })
    if (drawn) return fitMaxChars(drawn)
  } catch {
    /* ignore */
  }
  return null
}

/** Bubble / dock thumb — small enough to survive conversation switches in localStorage. */
export async function fileToPreviewDataUrl(file: File): Promise<string> {
  const compressed = await compressImageToJpegDataUrl(file, {
    maxEdge: 960,
    quality: 0.72,
    maxChars: 300_000,
  })
  if (compressed) return compressed
  // Last resort: raw data URL (may be stripped on persist).
  return fileToDataUrl(file)
}

export function revokeAttachmentPreview(url: string | undefined) {
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url)
}
/** Fallback display only when envelope lacks agent_name — never mask a real agent. */
export const BOT_NAME = '销售智能体'
export const MODEL_FALLBACK_LABEL = '规则模式'
export const NEAR_BOTTOM_PX = 96
const TIME_GROUP_MS = 2 * 60 * 1000

/** Honest pending labels — replaced by server `steps` when the turn completes. */
export const PROGRESS_PHASES = [
  { afterMs: 0, label: '正在理解你的问题' },
  { afterMs: 1600, label: '正在编排相关 Agent' },
  { afterMs: 4200, label: '正在汇总答复' },
] as const

export const HELP_ITEMS = [
  '一句话录入拜访，按三步确认：记录拜访 → 更新商机 → 预约下次',
  '查询客户画像、信用与开放商机（带来源）',
  '查询订单物流，或把今日跟进写成日报素材',
  '写话术/跟进邮件、会议准备；可检索公开网页资料（需配置联网）',
]

export const QUICK_CHIPS = [
  {
    label: '仁济拜访录入',
    prompt:
      '刚拜访完上海仁济医院张主任，他对监护仪 N17 感兴趣，要 12 台，下周三再约一次定标书细节。',
  },
  { label: '仁济客户速览', prompt: '仁济医院最近怎么样？' },
  { label: '查订单物流', prompt: '查一下仁济医院上个订单的物流' },
  { label: '写跟进邮件', prompt: '帮我写一封拜访后的跟进邮件，语气专业简洁。' },
  { label: '那它的商机呢', prompt: '那它的商机呢？' },
  { label: '写今日小结', prompt: '帮我写今日工作小结' },
] as const

export const CONTEXT_CHIPS = [
  {
    id: 'script',
    label: '生成跟进话术',
    prompt: '帮我生成一段跟进话术，简洁专业。',
  },
  {
    id: 'profile',
    label: '查看客户全貌',
    prompt: '帮我看一下当前客户全貌和下一步建议。',
  },
  { id: 'more', label: '更多' },
] as const

export function progressPhasesFor(utterance: string, hasAttachments: boolean) {
  if (hasAttachments) {
    return [
      { afterMs: 0, label: '正在理解附件与问题' },
      { afterMs: 1800, label: '正在编排相关 Agent' },
      { afterMs: 4500, label: '正在汇总答复' },
    ]
  }
  const t = utterance.trim()
  if (/写.*(邮件|信|话术|开场)|会议准备|卖点|异议|翻译|搜索|搜一下|查一下网上|https?:\/\//i.test(t)) {
    return [
      { afterMs: 0, label: '正在理解助手请求' },
      { afterMs: 1500, label: '正在检索或起草内容' },
      { afterMs: 4000, label: '正在汇总助手答复' },
    ]
  }
  if (/拜访|录入|记一下|建草稿|刚见|刚拜访/.test(t)) {
    return [
      { afterMs: 0, label: '正在抽取拜访要素' },
      { afterMs: 1600, label: '正在生成拜访记录草稿' },
      { afterMs: 4200, label: '正在核对并组织三步流程' },
    ]
  }
  if (/订单|物流|发货|清关|运单|ETA/i.test(t)) {
    return [
      { afterMs: 0, label: '正在识别订单问题' },
      { afterMs: 1500, label: '正在查询订单与物流' },
      { afterMs: 3800, label: '正在整理物流答复' },
    ]
  }
  if (/日报|周报|工作总结|工作小结|今日小结/.test(t)) {
    return [
      { afterMs: 0, label: '正在汇总今日跟进' },
      { afterMs: 1600, label: '正在整理工作小结' },
      { afterMs: 3800, label: '正在生成总结文案' },
    ]
  }
  if (/怎么样|画像|信用|商机|近访|客户|医院/.test(t)) {
    return [
      { afterMs: 0, label: '正在识别客户' },
      { afterMs: 1400, label: '正在并行查询画像与商机' },
      { afterMs: 3800, label: '正在合成客户速览' },
    ]
  }
  return [...PROGRESS_PHASES]
}

export function workflowErrorMessage(err: unknown) {
  if (err instanceof ApiRequestError) {
    try {
      const parsed = JSON.parse(err.detail || '') as { error?: string }
      if (parsed.error) return parsed.error
    } catch {
      /* body may be plain text */
    }
    if (err.status === 409) return '工作流版本冲突，请刷新后重试'
    if (err.status === 422) return err.detail || '字段或业务校验未通过'
    return err.detail || err.message
  }
  return err instanceof Error ? err.message : '工作流操作失败'
}

export function isWorkflowOwnedDraft(draft: DraftPayload, workflow: WorkflowRun | null) {
  if (!workflow) return false
  const step1 = workflow.steps.find((step) => step.kind === 'log_visit')
  const payload = step1?.payload as { idempotencyKey?: string } | undefined
  return Boolean(payload?.idempotencyKey && draft.idempotencyKey === payload.idempotencyKey)
}

/** Prefer the capture_result bubble as the inline anchor for the visit follow-up card. */
export function resolveWorkflowAnchorMessageId(
  messages: AgentMessage[],
  preferredId?: string | null,
): string | undefined {
  if (preferredId && messages.some((message) => message.id === preferredId)) return preferredId
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.ui?.type === 'capture_result') return messages[i].id
  }
  return undefined
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / (1024 * 1024)).toFixed(1)} MB`
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(reader.error || new Error('read failed'))
    reader.readAsDataURL(file)
  })
}

function jpegUploadName(name: string) {
  const base = (name || '图片').replace(/\.[a-z0-9]+$/i, '').trim() || '图片'
  return `${base}.jpg`
}

export async function toOrchestratorAttachments(
  list: PendingAttachment[],
): Promise<OrchestratorAttachment[]> {
  const out: OrchestratorAttachment[] = []
  for (const item of list) {
    try {
      const rawMime =
        guessAttachmentMime(item.file) ||
        (item.kind === 'image' ? 'image/jpeg' : 'application/octet-stream')
      if (item.kind === 'image' || rawMime.startsWith('image/')) {
        // Mobile originals (HEIC / 3–8MB JPEG) fail vision + first-send timeouts —
        // always re-encode before upload.
        const jpegDataUrl = await compressImageToJpegDataUrl(item.file, {
          maxEdge: 1600,
          quality: 0.82,
          maxChars: 1_200_000,
        })
        if (jpegDataUrl) {
          out.push({
            name: jpegUploadName(item.name),
            mimeType: 'image/jpeg',
            dataBase64: dataUrlToBase64(jpegDataUrl),
          })
          continue
        }
      }
      out.push({
        name: item.name,
        mimeType: rawMime,
        dataBase64: await fileToBase64(item.file),
      })
    } catch {
      /* Skip unreadable files; user still sees the name in the bubble. */
    }
  }
  return out
}

/** Build bubble previews — always prefer the small thumb so switches keep images. */
export function toMessageAttachmentPreviews(
  pending: PendingAttachment[],
  payload: OrchestratorAttachment[],
): MessageAttachmentPreview[] {
  const unused = [...payload]
  return pending.map((item, index) => {
    let hitIdx = unused.findIndex((p) => p.name === item.name || p.name === jpegUploadName(item.name))
    if (hitIdx < 0 && unused.length === pending.length) hitIdx = index
    if (hitIdx < 0 && unused.length === 1 && pending.length === 1) hitIdx = 0
    const hit = hitIdx >= 0 ? unused.splice(hitIdx, 1)[0] : undefined
    const mimeType =
      hit?.mimeType ||
      guessAttachmentMime(item.file) ||
      (item.kind === 'image' ? 'image/jpeg' : 'application/octet-stream')
    const kind: 'image' | 'file' =
      item.kind === 'image' || mimeType.startsWith('image/') ? 'image' : 'file'
    // Never put full upload payload into previewUrl — it gets stripped on persist
    // and conversation switches then show only the file name.
    const previewUrl =
      kind === 'image'
        ? item.previewUrl ||
          (hit?.dataBase64 && hit.dataBase64.length < 300_000
            ? `data:${mimeType};base64,${hit.dataBase64}`
            : undefined)
        : undefined
    return {
      name: item.name,
      kind,
      mimeType,
      sizeLabel: item.sizeLabel,
      previewUrl,
    }
  })
}

export function uid(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

function isSameDay(a: Date, b: Date) {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  )
}

function formatClock(d: Date) {
  return d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false })
}

export function formatTimeSeparator(iso: string, now = new Date()) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  if (isSameDay(d, now)) return `今天 ${formatClock(d)}`
  const yesterday = new Date(now)
  yesterday.setDate(now.getDate() - 1)
  if (isSameDay(d, yesterday)) return `昨天 ${formatClock(d)}`
  return `${d.getMonth() + 1} 月 ${d.getDate()} 日 ${formatClock(d)}`
}

export function shouldShowTimeSeparator(messages: AgentMessage[], index: number) {
  const current = messages[index]
  if (!current?.createdAt) return false
  if (index === 0) return true
  const prev = messages[index - 1]
  if (!prev?.createdAt) return true
  const a = new Date(prev.createdAt)
  const b = new Date(current.createdAt)
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return true
  if (!isSameDay(a, b)) return true
  return Math.abs(b.getTime() - a.getTime()) > TIME_GROUP_MS
}

export function completionStatusLabel(m: AgentMessage) {
  if (m.deliveryStatus === 'pending') return null
  if (m.deliveryStatus === 'stopped') return '已停止'
  if (m.deliveryStatus === 'error') return failureLabel(m.failureKind)
  if (m.ui?.type === 'account_pulse') return '已完成客户分析'
  if (m.ui?.type === 'opportunity_list') return '已完成商机梳理'
  if (m.ui?.type === 'order_status') return '已完成订单查询'
  if (m.ui?.type === 'work_summary') return '已完成工作小结'
  if (m.ui?.type === 'capture_result') return '已完成拜访抽取'
  if (m.ui) return '已完成分析'
  return null
}

export function normalizeAssistantMessages(messages: AgentMessage[], completedAt: string): AgentMessage[] {
  return messages.map((m) => ({
    ...m,
    deliveryStatus: m.deliveryStatus ?? 'complete',
    completedAt: m.completedAt ?? completedAt,
  }))
}

export function isAssistantTurnStart(messages: AgentMessage[], index: number) {
  if (messages[index]?.role === 'user') return false
  if (index === 0) return true
  return messages[index - 1]?.role === 'user'
}

export function isAssistantTurnEnd(messages: AgentMessage[], index: number) {
  if (messages[index]?.role === 'user') return false
  const next = messages[index + 1]
  return !next || next.role === 'user'
}

export function messageAgentName(m: AgentMessage) {
  return m.agent_name?.trim() || BOT_NAME
}

export function classifyFailure(err: unknown): {
  kind: MessageFailureKind
  content: string
} {
  if (err instanceof ApiRequestError) {
    if (err.kind === 'network') {
      return { kind: 'network', content: '暂时无法连接服务，请检查网络后重试' }
    }
    const detail = `${err.detail || ''} ${err.message}`.toLowerCase()
    if (/query|查询|dataverse|sap|订单|物流/.test(detail)) {
      return { kind: 'query', content: '查询失败，请稍后重试' }
    }
    if (/sync|write|写入|confirm|draft|同步/.test(detail)) {
      return { kind: 'write', content: '业务写入失败，请稍后重试' }
    }
    return { kind: 'generation', content: '回答生成失败，请稍后重试' }
  }
  if (err instanceof Error) {
    const msg = err.message.toLowerCase()
    if (/failed to fetch|network|load failed|连接/.test(msg)) {
      return { kind: 'network', content: '暂时无法连接服务，请检查网络后重试' }
    }
  }
  return { kind: 'unknown', content: '回答生成失败，请稍后重试' }
}

export function failureLabel(kind?: MessageFailureKind) {
  if (kind === 'network') return '网络错误'
  if (kind === 'query') return '查询失败'
  if (kind === 'write') return '写入失败'
  if (kind === 'generation') return '生成失败'
  return '请求失败'
}

/** Prefer rich summary UI when the reply has lists / bold / multi-line structure. */
export function shouldRenderRichAssistantContent(text: string) {
  const t = text.trim()
  if (!t) return false
  if (t.includes('\n')) return true
  if (/\*\*[^*]+\*\*/.test(t)) return true
  if (/^(?:[-*•]|\d+[.)、])\s+/m.test(t)) return true
  return false
}

/** Plain text for mobile TTS — strip markdown noise from assistant replies. */
export function stripSpeakable(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]+`/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function formatConversationTime(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  }
  return date.toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })
}

/** Build the same InsightAction shape AI 洞察 uses for AddInsightTaskSheet. */
export function followupActionFromPulse(ui: MessageUiBlock): InsightAction {
  const accountName = ui.title?.trim() || '客户'
  const accountKey = ui.accountKey?.trim() || accountName
  return {
    id: `chat_followup_${accountKey}`,
    title: `跟进 ${accountName}`,
    description:
      ui.hint?.trim() ||
      ui.footnote?.trim() ||
      `为 ${accountName} 安排今日跟进`,
    priority: 'immediate',
    ownerName: null,
    contactName: null,
    dueAt: null,
    dueLabel: '今天',
    source: 'chat_account_pulse',
    actionType: 'follow_up',
  }
}
