import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  activeChatProvider,
  activeLlmModelName,
  chatProviderLabel,
  hasLlm,
  joinOpenAiCompatibleUrl,
  listAvailableLlmModels,
  listVisionConfigs,
  setActiveLlmModel,
  visionChatCompletionsUrl,
} from '../src/config.js'

describe('llm model switch + zhipu urls', () => {
  it('builds 智谱 chat completions url without a stray /v1', () => {
    assert.equal(
      joinOpenAiCompatibleUrl('https://open.bigmodel.cn/api/paas/v4', '/chat/completions'),
      'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    )
    assert.equal(
      visionChatCompletionsUrl('https://open.bigmodel.cn/api/paas/v4'),
      'https://open.bigmodel.cn/api/paas/v4/chat/completions',
    )
    assert.equal(
      visionChatCompletionsUrl('https://api.openai.com/v1'),
      'https://api.openai.com/v1/chat/completions',
    )
    assert.equal(
      visionChatCompletionsUrl('https://api.deepseek.com'),
      'https://api.deepseek.com/v1/chat/completions',
    )
  })

  it('lists models for every configured provider and can switch in-memory', () => {
    if (!hasLlm()) {
      // No API keys in this environment — skip behavioral assertions.
      assert.equal(listAvailableLlmModels().length, 0)
      return
    }

    const options = listAvailableLlmModels()
    assert.ok(options.length >= 1)
    assert.ok(options.every((item) => item.id && item.provider))

    const beforeProvider = activeChatProvider()
    const beforeModel = activeLlmModelName()
    assert.ok(beforeProvider)

    const target =
      options.find((item) => item.provider !== beforeProvider) ||
      options.find((item) => item.id !== beforeModel) ||
      options[0]
    assert.ok(target)

    const selected = setActiveLlmModel(target.id)
    assert.equal(selected.id, target.id)
    assert.equal(selected.provider, target.provider)
    assert.equal(activeChatProvider(), target.provider)
    assert.equal(activeLlmModelName(), target.id)
    assert.match(chatProviderLabel(target.provider), /智谱|OpenAI|DeepSeek/)

    // Restore previous selection when still in catalog.
    const restore = options.find((item) => item.id === beforeModel && item.provider === beforeProvider)
    if (restore) setActiveLlmModel(restore.id)
  })

  it('rejects unknown model ids', () => {
    if (!hasLlm()) return
    assert.throws(() => setActiveLlmModel('not-a-real-model-xyz'), /UNKNOWN_MODEL/)
  })

  it('lists vision configs with 智谱 fallback when both keys exist', () => {
    if (!hasLlm()) return
    const visions = listVisionConfigs()
    // With OpenAI + 智谱 keys, vision should have at least one endpoint.
    assert.ok(visions.length >= 1)
    assert.ok(visions.every((item) => item.apiKey && item.baseUrl && item.model))
  })
})
