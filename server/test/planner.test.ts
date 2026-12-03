/**
 * Planner bag / intent / message selection — no live LLM required.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { ensureAgentsRegistered } from '../src/agents/catalog.js'
import {
  buildPlannerTools,
  createPlannerBag,
  createPlannerSession,
  dedupeMessagesByAgent,
  parsePlannerFinal,
  resolveIntent,
  selectAutonomousMessages,
  visibleSkillRuns,
} from '../src/agents/planner/index.js'
import type { AgentContext } from '../src/agents/agentTypes.js'
import type { AgentMessage } from '../src/types.js'
import { looksLikeModelQuestion } from '../src/agents/modelQuestion.js'
import { buildPlannerSystem } from '../src/agents/planner/plannerPrompt.js'

function emptyCtx(): AgentContext {
  return {
    utterance: 'test',
    intent: 'general_assist',
    memory: {},
    state: {},
    modes: new Set(),
  }
}

function msg(partial: Partial<AgentMessage> & { id: string; content: string }): AgentMessage {
  return {
    role: 'assistant',
    agent_id: partial.agent_id || 'GeneralAssist',
    agent_name: partial.agent_name || '通用助手',
    sources: [],
    confidence: 0.8,
    confidence_kind: 'answer',
    createdAt: new Date().toISOString(),
    ...partial,
  }
}

describe('planner tools + bag', () => {
  it('dedupes search_accounts across readonly tool lists', () => {
    ensureAgentsRegistered()
    const session = createPlannerSession(emptyCtx())
    const tools = buildPlannerTools(session)
    const names = tools.map((t) => t.name)
    assert.equal(names.filter((n) => n === 'search_accounts').length, 1)
    assert.ok(names.includes('run_capture_visit'))
    assert.ok(names.includes('ask_clarify'))
    assert.ok(names.includes('run_general_assist'))
  })

  it('mergeAgentResultIntoBag merges drafts by idempotencyKey', async () => {
    const { mergeAgentResultIntoBag, createPlannerBag } = await import(
      '../src/agents/planner/plannerBag.js'
    )
    const bag = createPlannerBag()
    const ctx = emptyCtx()
    mergeAgentResultIntoBag(bag, ctx, {
      drafts: [
        {
          kind: 'activity',
          id: 'a1',
          subject: 'v1',
          summary: 's',
          visitType: 'visit',
          accountName: '仁济',
          contactName: '张',
          followUpAt: '',
          transcript: '',
          syncStatus: 'Draft',
          confidence: 0.8,
          sources: [],
          agentName: 'ActivityCreate',
          idempotencyKey: 'key-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    })
    mergeAgentResultIntoBag(bag, ctx, {
      drafts: [
        {
          kind: 'activity',
          id: 'a2',
          subject: 'v2',
          summary: 's2',
          visitType: 'visit',
          accountName: '仁济',
          contactName: '张',
          followUpAt: '',
          transcript: '',
          syncStatus: 'Draft',
          confidence: 0.9,
          sources: [],
          agentName: 'ActivityCreate',
          idempotencyKey: 'key-1',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
    })
    assert.equal(bag.drafts.length, 1)
    assert.equal(bag.drafts[0].id, 'a2')
  })
})

describe('resolveIntent', () => {
  it('prefers captureRan over primaryIntent', () => {
    const bag = createPlannerBag()
    bag.captureRan = true
    bag.primaryIntent = 'query_account'
    assert.equal(
      resolveIntent(bag, { answer: 'ok', primaryIntent: 'general_assist' }),
      'capture_visit',
    )
  })

  it('uses clarify when clarifyRan and no drafts', () => {
    const bag = createPlannerBag()
    bag.clarifyRan = true
    bag.messages = [msg({ id: 'c1', content: '哪家客户？' })]
    assert.equal(resolveIntent(bag, { answer: 'ok', primaryIntent: 'none' }), 'clarify')
  })
})

describe('selectAutonomousMessages', () => {
  it('dedupes by agent_id keeping latest', () => {
    const a = msg({ id: '1', agent_id: 'A', content: 'old' })
    const b = msg({ id: '2', agent_id: 'A', content: 'new' })
    const c = msg({ id: '3', agent_id: 'B', content: 'b' })
    const out = dedupeMessagesByAgent([a, b, c])
    assert.equal(out.length, 2)
    assert.equal(out.find((m) => m.agent_id === 'A')?.content, 'new')
  })

  it('clarify-only wins over earlier skill prose', () => {
    const bag = createPlannerBag()
    bag.clarifyRan = true
    bag.skillRuns.push({
      tool: 'run_general_assist',
      intent: 'general_assist',
      messageIds: ['g1'],
      draftKeys: [],
    })
    bag.skillRuns.push({
      tool: 'ask_clarify',
      intent: 'clarify',
      messageIds: ['c1'],
      draftKeys: [],
    })
    bag.messages = [
      msg({
        id: 'c1',
        agent_id: 'Orchestrator',
        agent_name: '销售 Copilot',
        content: '是哪家客户？',
        ui: { type: 'clarify', title: '补充信息', question: '哪家？' },
      }),
    ]
    const selected = selectAutonomousMessages({
      bag,
      final: { answer: 'fallback', confidence: 0.5 },
      intent: 'clarify',
    })
    assert.equal(selected.messages.length, 1)
    assert.match(selected.messages[0].content, /客户/)
    assert.equal(selected.needsMultiSkillCompose, false)
  })

  it('flags multi-skill compose when two visible skills ran', () => {
    const bag = createPlannerBag()
    bag.skillRuns.push({
      tool: 'run_query_account',
      intent: 'query_account',
      messageIds: ['a'],
      draftKeys: [],
    })
    bag.skillRuns.push({
      tool: 'run_general_assist',
      intent: 'general_assist',
      messageIds: ['b'],
      draftKeys: [],
    })
    bag.messages = [
      msg({ id: 'a', agent_id: 'AccountProfile', content: '画像' }),
      msg({ id: 'b', agent_id: 'GeneralAssist', content: '邮件' }),
    ]
    bag.usedTools = ['run_query_account', 'run_general_assist']
    assert.equal(visibleSkillRuns(bag).length, 2)
    const selected = selectAutonomousMessages({
      bag,
      final: { answer: '综合', primaryIntent: 'general_assist' },
      intent: 'general_assist',
    })
    assert.equal(selected.needsMultiSkillCompose, true)
    assert.equal(selected.needsAccountCompose, false)
  })

  it('uses mounted capture messages when captureRan', () => {
    const bag = createPlannerBag()
    bag.captureRan = true
    const mountedMsg = msg({ id: 'cap', agent_id: 'ActivityCreate', content: '拜访草稿已生成' })
    const selected = selectAutonomousMessages({
      bag,
      final: { answer: 'ignored' },
      intent: 'capture_visit',
      mounted: {
        messages: [mountedMsg],
        drafts: [],
      },
    })
    assert.equal(selected.messages[0].id, 'cap')
  })
})

describe('planner prompt + model question', () => {
  it('buildPlannerSystem includes model identity and multi-skill rules', () => {
    const prompt = buildPlannerSystem()
    assert.match(prompt, /modelId=/)
    assert.match(prompt, /组合/)
    assert.match(prompt, /primaryIntent/)
  })

  it('looksLikeModelQuestion still detects CN/EN', () => {
    assert.equal(looksLikeModelQuestion('你是什么模型？'), true)
    assert.equal(looksLikeModelQuestion('what model are you'), true)
    assert.equal(looksLikeModelQuestion('你是谁'), false)
  })
})

describe('parsePlannerFinal', () => {
  it('accepts GLM output with more than 4 followUps instead of dumping JSON', () => {
    const raw = JSON.stringify({
      answer:
        '你好！作为销售 Copilot，我可以帮你录入拜访草稿、查询客户画像和订单物流信息、生成工作小结，还能提供话术、邮件撰写、会议准备等辅助功能。',
      title: '销售 Copilot 功能介绍',
      followUps: [
        '你想让我帮你做什么？',
        '需要查询哪个客户的资料？',
        '有具体的订单或拜访需要记录吗？',
        '需要写邮件或准备会议吗？',
        '想了解什么公开信息？',
      ],
      usedTools: ['clarify'],
      primaryIntent: 'clarify',
      confidence: 1,
    })
    const final = parsePlannerFinal(raw)
    assert.match(final.answer, /销售 Copilot/)
    assert.equal(final.title, '销售 Copilot 功能介绍')
    assert.equal(final.followUps?.length, 4)
    assert.equal(final.primaryIntent, 'clarify')
    assert.doesNotMatch(final.answer, /"followUps"/)
  })
})
