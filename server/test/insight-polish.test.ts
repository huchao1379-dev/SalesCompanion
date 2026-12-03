import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ensureMinActions,
  polishInsightActions,
  polishInsightSummary,
  polishPendingChecks,
} from '../src/agents/insightPolish.js'

test('polishInsightSummary trims fluff and keeps up to 3 sentences', () => {
  const raw =
    '综合来看，本次拜访结果良好。关联商机仍在识别阶段。预算与决策人待确认。额外第四句应被裁掉。'
  const out = polishInsightSummary(raw)
  assert.match(out, /本次拜访结果良好/)
  assert.doesNotMatch(out, /综合来看/)
  assert.doesNotMatch(out, /第四句/)
})

test('polishInsightActions drops vague titles and normalizes due labels', () => {
  const actions = polishInsightActions([
    {
      id: 'a1',
      title: '持续关注客户',
      description: '加强关系',
      priority: 'immediate',
      ownerName: null,
      contactName: null,
      dueAt: null,
      dueLabel: null,
      source: 'ai',
      actionType: 'follow_up',
    },
    {
      id: 'a2',
      title: '回复张主任兼容性问题',
      description: '关闭演示未决技术点',
      priority: 'immediate',
      ownerName: null,
      contactName: null,
      dueAt: null,
      dueLabel: null,
      source: 'activity_notes',
      actionType: 'follow_up',
    },
  ])
  assert.equal(actions.length, 1)
  assert.equal(actions[0].title, '回复张主任兼容性问题')
  assert.equal(actions[0].dueLabel, '建议2日内')
})

test('ensureMinActions backfills from heuristic when LLM under-delivers', () => {
  const polished = polishInsightActions([
    {
      id: 'only',
      title: '补齐预算字段',
      description: '晋级缺口',
      priority: 'immediate',
      ownerName: null,
      contactName: null,
      dueAt: null,
      dueLabel: '建议当日',
      source: 'crm',
      actionType: 'opportunity',
    },
  ])
  const fallback = [
    polished[0],
    {
      id: 'f2',
      title: '约器械科确认采购窗口',
      description: '最近拜访提及升级',
      priority: 'this_week' as const,
      ownerName: null,
      contactName: null,
      dueAt: null,
      dueLabel: '本周内',
      source: 'visit',
      actionType: 'meeting' as const,
    },
    {
      id: 'f3',
      title: '准备 N17 方案材料',
      description: '下一阶段演示用',
      priority: 'later' as const,
      ownerName: null,
      contactName: null,
      dueAt: null,
      dueLabel: '后续',
      source: 'opportunity',
      actionType: 'material' as const,
    },
  ]
  const merged = ensureMinActions(polished, fallback, 3)
  assert.equal(merged.length, 3)
})

test('polishPendingChecks shortens and dedupes', () => {
  const long = `待确认事项${'需核实内容'.repeat(20)}`
  assert.ok(long.length > 48)
  const out = polishPendingChecks([
    { id: '1', text: '待核实：预算到位情况尚待确认', source: 'ai' },
    { id: '2', text: '待核实：预算到位情况尚待确认', source: 'ai' },
    { id: '3', text: long, source: 'ai' },
  ])
  assert.equal(out.length, 2)
  assert.equal(out[0].text, '预算到位情况尚待确认')
  assert.ok(out[1].text.endsWith('…'))
  assert.ok(out[1].text.length <= 48)
})
