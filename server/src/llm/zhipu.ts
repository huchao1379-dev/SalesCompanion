/**
 * 智谱 BigModel OpenAI 兼容客户端。
 * POST {ZHIPU_BASE_URL}/chat/completions
 * 文档：https://docs.bigmodel.cn/cn/api/introduction
 */
import { z } from 'zod'
import {
  activeLlmModelName,
  config,
  hasZhipu,
  joinOpenAiCompatibleUrl,
} from '../config.js'
import { wrapLlmFetchError } from './errors.js'
import { parseJsonLenient } from './jsonRepair.js'
import type { ChatMessage, ChatTool, ToolCall } from './types.js'

type CompletionMessage = {
  content?: string | null
  tool_calls?: ToolCall[]
}

type CompletionResponse = {
  choices?: Array<{ message?: CompletionMessage; finish_reason?: string }>
}

type CompletionOptions = {
  temperature: number
  maxTokens?: number
  responseFormat?: { type: 'json_object' }
  tools?: Array<{
    type: 'function'
    function: { name: string; description: string; parameters: Record<string, unknown> }
  }>
}

const REQUEST_TIMEOUT_MS = 45_000
const MAX_ATTEMPTS = 2

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function chatCompletionsUrl(): string {
  return joinOpenAiCompatibleUrl(config.zhipuBaseUrl, '/chat/completions')
}

async function postCompletion(body: Record<string, unknown>): Promise<Response> {
  let lastError: unknown
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const res = await fetch(chatCompletionsUrl(), {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.zhipuApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (res.ok) return res
      if ((res.status === 429 || res.status >= 500) && attempt < MAX_ATTEMPTS - 1) {
        lastError = new Error(`Zhipu HTTP ${res.status}`)
        await sleep(350 * (attempt + 1))
        continue
      }
      const text = await res.text()
      throw new Error(`Zhipu HTTP ${res.status}: ${text.slice(0, 200)}`)
    } catch (error) {
      lastError = error
      if (attempt >= MAX_ATTEMPTS - 1) break
      await sleep(350 * (attempt + 1))
    }
  }
  throw wrapLlmFetchError(
    'Zhipu',
    lastError instanceof Error ? lastError : new Error('Zhipu request failed'),
  )
}

async function requestCompletion(
  messages: ChatMessage[],
  options: CompletionOptions,
): Promise<CompletionMessage> {
  if (!hasZhipu()) throw new Error('ZHIPU_UNAVAILABLE')

  const res = await postCompletion({
    model: activeLlmModelName(),
    temperature: options.temperature,
    max_tokens: options.maxTokens ?? 800,
    ...(options.responseFormat ? { response_format: options.responseFormat } : {}),
    ...(options.tools?.length
      ? { tools: options.tools, tool_choice: 'auto' }
      : {}),
    messages,
  })

  const body = (await res.json()) as CompletionResponse
  const choice = body.choices?.[0]
  if (!choice?.message) throw new Error('Zhipu returned no message')
  return choice.message
}

function parseStructuredJson<S extends z.ZodTypeAny>(raw: string, schema: S): z.output<S> {
  return schema.parse(parseJsonLenient(raw))
}

export async function chatStructured<S extends z.ZodTypeAny>(params: {
  system: string
  user: string
  temperature?: number
  maxTokens?: number
  schema: S
}): Promise<{ data: z.output<S>; mode: 'zhipu'; raw: string }> {
  const messages: ChatMessage[] = [
    { role: 'system', content: params.system },
    { role: 'user', content: params.user },
  ]
  const options: CompletionOptions = {
    temperature: params.temperature ?? 0.2,
    maxTokens: params.maxTokens ?? 800,
    responseFormat: { type: 'json_object' },
  }
  const first = await requestCompletion(messages, options)
  const raw = first.content ?? '{}'

  try {
    return { data: parseStructuredJson(raw, params.schema), mode: 'zhipu', raw }
  } catch {
    const repaired = await requestCompletion(
      [
        ...messages,
        { role: 'assistant', content: raw },
        {
          role: 'user',
          content:
            '上一次输出不是合法 JSON，或缺少必需字段。请只输出符合要求的 JSON，不要 Markdown、不要解释。',
        },
      ],
      { ...options, temperature: 0 },
    )
    const repairedRaw = repaired.content ?? '{}'
    return {
      data: parseStructuredJson(repairedRaw, params.schema),
      mode: 'zhipu',
      raw: repairedRaw,
    }
  }
}

export async function chatWithTools(params: {
  system: string
  user: string
  tools: ChatTool[]
  temperature?: number
  maxTokens?: number
  maxToolRounds?: number
}): Promise<{
  mode: 'zhipu'
  finalText: string
  toolResults: Array<{ name: string; result: unknown }>
}> {
  const toolsByName = new Map(params.tools.map((tool) => [tool.name, tool]))
  const messages: ChatMessage[] = [
    { role: 'system', content: params.system },
    { role: 'user', content: params.user },
  ]
  const toolResults: Array<{ name: string; result: unknown }> = []
  const maxToolRounds = Math.max(1, Math.min(params.maxToolRounds ?? 3, 8))

  for (let round = 0; round <= maxToolRounds; round += 1) {
    const message = await requestCompletion(messages, {
      temperature: params.temperature ?? 0.1,
      maxTokens: params.maxTokens ?? 700,
      tools: params.tools.map((tool) => ({
        type: 'function',
        function: {
          name: tool.name,
          description: tool.description,
          parameters: tool.parameters,
        },
      })),
    })
    const calls = message.tool_calls ?? []
    if (calls.length === 0) {
      return { mode: 'zhipu', finalText: message.content ?? '', toolResults }
    }
    if (round === maxToolRounds) throw new Error('Zhipu exceeded the tool-call round limit')

    messages.push({ role: 'assistant', content: message.content ?? null, tool_calls: calls })
    for (const call of calls) {
      const tool = toolsByName.get(call.function.name)
      let result: unknown
      if (!tool) {
        result = { error: 'Tool is not available' }
      } else {
        try {
          const args: unknown = JSON.parse(call.function.arguments)
          const validated = tool.inputSchema.parse(args)
          result = await tool.execute(validated)
        } catch (error) {
          result = {
            error:
              error instanceof z.ZodError
                ? 'Invalid tool arguments'
                : error instanceof Error
                  ? error.message
                  : 'Tool execution failed',
          }
        }
      }
      toolResults.push({ name: call.function.name, result })
      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        content: JSON.stringify(result).slice(0, 12000),
      })
    }
  }

  throw new Error('Zhipu tool loop ended unexpectedly')
}
