import { parseOffice } from 'officeparser'
import {
  hasVisionModel,
  listVisionConfigs,
  visionChatCompletionsUrl,
  type VisionConfig,
} from '../config.js'
import type { OrchestratorAttachment } from '../types.js'

const MAX_ATTACHMENTS = 5
const MAX_BYTES_EACH = 10 * 1024 * 1024
const MAX_TEXT_CHARS = 6000
const MAX_VISION_CHARS = 2000
const MAX_DOC_CHARS = 6000

export type AttachmentUnderstanding = {
  /** Merged into the user utterance for downstream agents. */
  contextBlock: string
  /** True when at least one image could not be visually understood. */
  visionDegraded: boolean
  summaries: string[]
}

export type UnderstandAttachmentsOptions = {
  /** User's original question — forwarded to the vision model as-is. */
  userQuestion?: string
}

type DocKind = 'pdf' | 'docx' | 'xlsx' | 'pptx' | 'rtf'

const MIME_BY_EXT: Record<string, string> = {
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  log: 'text/plain',
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rtf: 'application/rtf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  heic: 'image/heic',
  heif: 'image/heif',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  ppt: 'application/vnd.ms-powerpoint',
}

const DOC_MIME: Record<string, DocKind> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
}

const DOC_LABEL: Record<DocKind, string> = {
  pdf: 'PDF',
  docx: 'Word',
  xlsx: 'Excel',
  pptx: 'PPT',
  rtf: 'RTF',
}

function stripDataUrl(dataBase64: string) {
  const trimmed = dataBase64.trim()
  const comma = trimmed.indexOf(',')
  if (trimmed.startsWith('data:') && comma >= 0) return trimmed.slice(comma + 1)
  return trimmed
}

function byteLength(b64: string) {
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding)
}

function fileExt(name: string) {
  const match = /\.([a-z0-9]+)$/i.exec(name.trim())
  return match?.[1]?.toLowerCase() || ''
}

/** Prefer browser MIME; fall back to extension (Windows often sends empty type). */
export function resolveAttachmentMime(name: string, mimeType: string | undefined) {
  const raw = (mimeType || '').trim().toLowerCase()
  if (raw && raw !== 'application/octet-stream') return raw.slice(0, 80)
  const guessed = MIME_BY_EXT[fileExt(name)]
  return (guessed || raw || 'application/octet-stream').slice(0, 80)
}

export function isImageMime(mime: string) {
  return mime.startsWith('image/')
}

export function isTextLikeAttachment(mime: string, name: string) {
  if (mime.startsWith('text/') && mime !== 'text/rtf') return true
  if (mime === 'application/json' || mime === 'application/csv') return true
  return /\.(txt|md|csv|json|log)$/i.test(name)
}

export function detectDocumentKind(mime: string, name: string): DocKind | null {
  const fromMime = DOC_MIME[mime]
  if (fromMime) return fromMime
  const ext = fileExt(name)
  if (ext === 'pdf' || ext === 'docx' || ext === 'xlsx' || ext === 'pptx' || ext === 'rtf') {
    return ext
  }
  return null
}

export function isLegacyOfficeAttachment(mime: string, name: string) {
  if (mime === 'application/msword' || mime === 'application/vnd.ms-excel' || mime === 'application/vnd.ms-powerpoint') {
    return true
  }
  return /\.(doc|xls|ppt)$/i.test(name)
}

function decodeText(b64: string) {
  try {
    const raw = Buffer.from(b64, 'base64').toString('utf8')
    return raw.replace(/\u0000/g, '').slice(0, MAX_TEXT_CHARS)
  } catch {
    return ''
  }
}

async function extractDocumentText(kind: DocKind, buffer: Buffer): Promise<string> {
  const ast = await parseOffice(buffer, {
    fileType: kind,
    extractAttachments: false,
  })
  const result = await ast.to('text')
  const text = typeof result.value === 'string' ? result.value : ''
  return text.replace(/\u0000/g, '').replace(/\s+\n/g, '\n').trim().slice(0, MAX_DOC_CHARS)
}

async function callVisionDescribe(
  vision: VisionConfig,
  att: Pick<OrchestratorAttachment, 'mimeType'>,
  b64: string,
  userQuestion?: string,
) {
  const dataUrl = `data:${att.mimeType || 'image/jpeg'};base64,${b64}`
  const endpoint = visionChatCompletionsUrl(vision.baseUrl)
  const usesLuna = /gpt-6-luna/i.test(vision.model)
  const question = (userQuestion || '').trim() || '请描述这张图片里看到的内容。'
  // No sales/CRM system prompt — ask the vision model with the user's question only.
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${vision.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: vision.model,
      temperature: 0.2,
      ...(usesLuna ? { max_completion_tokens: 700 } : { max_tokens: 700 }),
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: question },
            { type: 'image_url', image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(20_000),
  })

  if (!res.ok) {
    const body = await res.text()
    throw new Error(`Vision HTTP ${res.status}: ${body.slice(0, 160)}`)
  }

  const json = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ type?: string; text?: string }> } }>
  }
  const content = json.choices?.[0]?.message?.content
  const text =
    typeof content === 'string'
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text || '').join('')
        : ''
  const cleaned = text.replace(/\s+/g, ' ').trim()
  if (!cleaned) throw new Error('Vision returned empty content')
  return cleaned.slice(0, MAX_VISION_CHARS)
}

function isTransientVisionError(error: unknown) {
  const msg = error instanceof Error ? error.message : String(error)
  return /fetch failed|AbortError|TimeoutError|timed out|ECONNRESET|ECONNREFUSED|ENOTFOUND|network|502|503|504|429/i.test(
    msg,
  )
}

async function describeImage(
  att: OrchestratorAttachment,
  b64: string,
  userQuestion?: string,
): Promise<string> {
  const candidates = listVisionConfigs()
  if (!candidates.length) {
    return '（当前无可用视觉模型：可切换到 OpenAI/智谱，或设置 VISION_MODEL 后重试；也可在文字里说明图片内容。）'
  }

  const errors: string[] = []
  for (const vision of candidates) {
    try {
      return await callVisionDescribe(vision, att, b64, userQuestion)
    } catch (error) {
      const detail = error instanceof Error ? error.message.slice(0, 120) : 'unknown'
      const kind = isTransientVisionError(error) ? 'transient' : 'hard'
      errors.push(`${vision.model}[${kind}]: ${detail}`)
      // Keep trying alternates — OpenAI often times out while 智谱 remains reachable.
    }
  }

  throw new Error(errors.join(' | ') || 'Vision failed')
}

/**
 * Turn raw attachments into text context that text-only agents can consume.
 * Images call the vision API with the user's question (no sales-biased prompt);
 * text files are inlined; PDF/Office OOXML are parsed.
 */
export async function understandAttachments(
  attachments: OrchestratorAttachment[] | undefined,
  options?: UnderstandAttachmentsOptions,
): Promise<AttachmentUnderstanding> {
  const list = (attachments || []).slice(0, MAX_ATTACHMENTS)
  if (!list.length) {
    return { contextBlock: '', visionDegraded: false, summaries: [] }
  }

  const summaries: string[] = []
  let visionDegraded = false
  const userQuestion = options?.userQuestion?.trim()

  for (const att of list) {
    const name = (att.name || '未命名附件').slice(0, 120)
    const mime = resolveAttachmentMime(name, att.mimeType)
    const b64 = stripDataUrl(att.dataBase64 || '')
    if (!b64) {
      summaries.push(`- ${name}（${mime}）：内容为空，已忽略`)
      continue
    }
    if (byteLength(b64) > MAX_BYTES_EACH) {
      summaries.push(`- ${name}（${mime}）：超过 10MB，已忽略`)
      continue
    }

    if (isTextLikeAttachment(mime, name)) {
      const text = decodeText(b64)
      summaries.push(
        text
          ? `- ${name}（文本）：\n${text}`
          : `- ${name}（文本）：无法解码为 UTF-8 文本`,
      )
      continue
    }

    if (isImageMime(mime)) {
      if (/image\/hei[cf]/i.test(mime) || /\.hei[cf]$/i.test(name)) {
        visionDegraded = true
        summaries.push(
          `- ${name}（图片）：HEIC/HEIF 格式多数视觉模型无法识别。请在手机上改为「兼容性最好」拍照，或导出为 JPG/PNG 后再传。`,
        )
        continue
      }
      try {
        const description = await describeImage({ ...att, mimeType: mime }, b64, userQuestion)
        if (!hasVisionModel()) visionDegraded = true
        summaries.push(`- ${name}（图片识别结果）：\n${description}`)
      } catch (error) {
        visionDegraded = true
        const detail = error instanceof Error ? error.message.slice(0, 160) : 'unknown'
        summaries.push(
          `- ${name}（图片）：视觉识别失败（${detail}）。未能看到图中内容；请如实告知用户识别失败，不要编造画面。`,
        )
      }
      continue
    }

    const docKind = detectDocumentKind(mime, name)
    if (docKind) {
      try {
        const text = await extractDocumentText(docKind, Buffer.from(b64, 'base64'))
        const label = DOC_LABEL[docKind]
        summaries.push(
          text
            ? `- ${name}（${label}）：\n${text}`
            : `- ${name}（${label}）：未能提取到可读文本（可能是扫描件/纯图片页）。请用文字补充要点，或改传截图。`,
        )
      } catch (error) {
        const detail = error instanceof Error ? error.message.slice(0, 120) : 'unknown'
        summaries.push(
          `- ${name}（${DOC_LABEL[docKind]}）：解析失败（${detail}）。请改用文字说明文档要点，或导出为 PDF/文本后再传。`,
        )
      }
      continue
    }

    if (isLegacyOfficeAttachment(mime, name)) {
      summaries.push(
        `- ${name}（旧版 Office）：暂不解析 .doc/.xls/.ppt 二进制格式；请另存为 .docx/.xlsx/.pptx 或 PDF 后重试。`,
      )
      continue
    }

    summaries.push(
      `- ${name}（${mime}）：暂不支持解析该格式，仅记录文件名；请用文字补充要点，或改传 PDF/图片/文本。`,
    )
  }

  const contextBlock = [
    '【附件识别结果】以下为视觉/文档解析接口的原始输出，请据此回答用户；不要另编与识别结果矛盾的内容：',
    ...summaries,
  ].join('\n')

  return { contextBlock, visionDegraded, summaries }
}

export function mergeUtteranceWithAttachments(utterance: string, understanding: AttachmentUnderstanding) {
  const text = utterance.trim()
  if (!understanding.contextBlock) return text
  if (!text) {
    return `${understanding.contextBlock}\n\n请根据以上识别结果作答。`
  }
  return `${understanding.contextBlock}\n\n【用户原话】\n${text}`
}

/**
 * Pull successful vision/document text out of an enriched utterance / memory summary.
 * Used when the chat LLM falls back to heuristics so recognition is not discarded.
 */
export function extractAttachmentVisionAnswer(text: string): string | null {
  const raw = String(text || '')
  if (!raw.trim()) return null

  const chunks: string[] = []
  const patterns = [
    /（图片识别结果）：\s*([\s\S]*?)(?=\n-\s|\n【用户原话】|$)/g,
    /（PDF|Word|Excel|PPT|RTF|文本）：\s*([\s\S]*?)(?=\n-\s|\n【用户原话】|$)/g,
  ]
  for (const pattern of patterns) {
    for (const match of raw.matchAll(pattern)) {
      const body = String(match[1] || '')
        .replace(/\u0000/g, '')
        .trim()
      if (!body) continue
      if (/视觉识别失败|未能看到图中内容|解析失败|内容为空|超过 10MB|暂不/.test(body)) continue
      chunks.push(body.slice(0, MAX_VISION_CHARS))
    }
  }

  if (!chunks.length) return null
  return chunks.join('\n\n').slice(0, MAX_VISION_CHARS)
}
