/**
 * Visit follow-up 3-step workflow — unit tests with repository stubs.
 * Avoids claiming real SAP sync; asserts confirm gates, versioning, and recovery.
 */
import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it } from 'node:test'
import type {
  ActivityDraft,
  OpportunityRecord,
  WorkflowRun,
} from '../src/types.js'
import {
  clearActiveWorkflow,
  parseConversationContext,
  readActiveWorkflow,
  writeActiveWorkflow,
} from '../src/workflow/conversationContext.js'
import { WorkflowError } from '../src/workflow/errors.js'
import {
  confirmWorkflowStep,
  createVisitFollowupWorkflow,
  loadWorkflowForConversation,
  patchWorkflowStep,
  skipWorkflowStep,
  __test,
} from '../src/workflow/visitWorkflow.js'
import { repository } from '../src/store/dataverseStore.js'
import { resolvePipeline } from '../src/agents/pipelines.js'
import { ensureAgentsRegistered } from '../src/agents/catalog.js'

type AnyFn = (...args: never[]) => unknown

const originals: Array<[keyof typeof repository, AnyFn]> = []

function stub<K extends keyof typeof repository>(key: K, impl: AnyFn) {
  const current = repository[key]
  if (typeof current === 'function') {
    originals.push([key, current as AnyFn])
    ;(repository as Record<string, unknown>)[key as string] = impl
  }
}

function restoreStubs() {
  while (originals.length) {
    const [key, fn] = originals.pop()!
    ;(repository as Record<string, unknown>)[key as string] = fn
  }
}

function sampleActivity(overrides: Partial<ActivityDraft> = {}): ActivityDraft {
  const stamp = new Date().toISOString()
  return {
    kind: 'activity',
    id: 'act_test_1',
    subject: '仁济拜访',
    summary: '讨论 CT 增购 12 台',
    visitType: 'Visit',
    accountName: '上海仁济医院',
    accountId: 'acc_renji',
    accountRef: 'ACC-RENJI',
    contactName: '王主任',
    occurredAt: stamp,
    followUpAt: '2026-12-10',
    transcript: '刚拜访完仁济，王主任说 CT 想加到 12 台',
    syncStatus: 'Draft',
    confidence: 0.88,
    sources: [{ kind: 'other', label: 'utterance' }],
    agentName: '活动创建 Agent',
    idempotencyKey: 'actkey_test_1',
    createdAt: stamp,
    updatedAt: stamp,
    ...overrides,
  }
}

function memoryStore() {
  const conversations = new Map<string, { contextJson: string; messagesJson: string }>()
  const activities = new Map<string, ActivityDraft>()
  const opportunities = new Map<string, OpportunityRecord>()
  let oppPatches = 0
  let activityCreates = 0

  stub('getConversation', async (sessionKey: string) => {
    const row = conversations.get(sessionKey)
    if (!row) return undefined
    return {
      id: sessionKey,
      sessionKey,
      contextJson: row.contextJson,
      messagesJson: row.messagesJson,
      lastMessageAt: new Date().toISOString(),
    }
  })

  stub('saveConversation', async (sessionKey: string, context: Record<string, string>, messages: unknown[]) => {
    conversations.set(sessionKey, {
      contextJson: JSON.stringify(context),
      messagesJson: JSON.stringify(messages),
    })
    return {
      id: sessionKey,
      sessionKey,
      contextJson: JSON.stringify(context),
      messagesJson: JSON.stringify(messages),
      lastMessageAt: new Date().toISOString(),
    }
  })

  stub('upsertActivity', async (draft: ActivityDraft) => {
    const existing = [...activities.values()].find((row) => row.idempotencyKey === draft.idempotencyKey)
    if (existing) {
      const next = { ...existing, ...draft, id: existing.id }
      activities.set(existing.id, next)
      return next
    }
    activityCreates += 1
    const id = draft.id || `act_${activityCreates}`
    const next = { ...draft, id }
    activities.set(id, next)
    return next
  })

  stub('patchOpportunityFields', async (id: string, fields: Record<string, unknown>) => {
    oppPatches += 1
    const current = opportunities.get(id)
    if (!current) throw new Error('Opportunity not found')
    const next: OpportunityRecord = {
      ...current,
      stage: typeof fields.stage === 'string' ? fields.stage : current.stage,
      quantity: typeof fields.quantity === 'number' ? fields.quantity : current.quantity,
      amount: typeof fields.amount === 'number' ? fields.amount : current.amount,
      closeDate: typeof fields.closeDate === 'string' ? fields.closeDate : current.closeDate,
      linkedActivityId:
        typeof fields.linkedActivityId === 'string' ? fields.linkedActivityId : current.linkedActivityId,
      // Non-whitelist fields must not change even if passed.
      name: current.name,
      productLine: current.productLine,
    }
    opportunities.set(id, next)
    return next
  })

  stub('upsertOpportunityDraft', async (draft) => {
    const id = draft.id || `opp_draft_${opportunities.size + 1}`
    return { ...draft, id }
  })

  stub('getAccount', async (idOrKey: string) => {
    if (idOrKey === 'acc_renji' || idOrKey === 'ACC-RENJI' || idOrKey.includes('仁济')) {
      return {
        id: 'acc_renji',
        externalKey: 'ACC-RENJI',
        name: '上海仁济医院',
        region: '华东',
        creditLevel: 'A',
        visitCount30d: 3,
        hasMsa: true,
      }
    }
    return undefined
  })

  stub('searchAccounts', async () => [
    {
      id: 'acc_renji',
      externalKey: 'ACC-RENJI',
      name: '上海仁济医院',
      region: '华东',
      creditLevel: 'A',
      visitCount30d: 3,
      hasMsa: true,
    },
  ])

  stub('findMatchingOpportunity', async () => opportunities.get('opp_existing') || undefined)

  stub('listActivityDrafts', async () => [...activities.values()])

  return {
    conversations,
    activities,
    opportunities,
    get oppPatches() {
      return oppPatches
    },
    get activityCreates() {
      return activityCreates
    },
    seedOpportunity(row: OpportunityRecord) {
      opportunities.set(row.id, row)
    },
    async seedWorkflow(conversationId: string, workflow: WorkflowRun) {
      const ctx = writeActiveWorkflow({}, workflow)
      await repository.saveConversation(conversationId, ctx, [])
      return workflow
    },
  }
}

describe('visit follow-up workflow', () => {
  let store: ReturnType<typeof memoryStore>

  beforeEach(() => {
    ensureAgentsRegistered()
    store = memoryStore()
  })

  afterEach(() => {
    restoreStubs()
  })

  it('1. capture_visit pipeline initially only prepares step 1; steps 2/3 locked', () => {
    const capture = resolvePipeline('capture_visit')
    assert.deepEqual(capture?.agents, ['EntityExtract', 'ActivityCreate', 'ActivitySupervisor'])

    const workflow = createVisitFollowupWorkflow({
      conversationId: 'conv_1',
      activity: sampleActivity(),
    })
    assert.equal(workflow.steps.length, 3)
    assert.equal(workflow.steps[0].status, 'ready')
    assert.equal(workflow.steps[1].status, 'locked')
    assert.equal(workflow.steps[2].status, 'locked')
    assert.equal(workflow.currentStep, 1)
  })

  it('2. cannot confirm step 2 before step 1', async () => {
    const conversationId = 'conv_gate'
    const workflow = createVisitFollowupWorkflow({
      conversationId,
      activity: sampleActivity(),
    })
    // Force-unlock step 2 without completing step 1 (invalid state probe).
    workflow.steps[1].status = 'ready'
    workflow.steps[1].payload = {
      action: 'skip',
      findings: [],
    }
    await store.seedWorkflow(conversationId, workflow)

    await assert.rejects(
      () =>
        confirmWorkflowStep({
          conversationId,
          workflowId: workflow.id,
          stepId: workflow.steps[1].id,
          expectedVersion: workflow.version,
        }),
      (err: unknown) => err instanceof WorkflowError && err.status === 422,
    )
  })

  it('3. confirming step 1 unlocks opportunity proposal', async () => {
    const conversationId = 'conv_step1'
    store.seedOpportunity({
      id: 'opp_existing',
      name: '仁济 CT 增购',
      accountId: 'acc_renji',
      accountName: '上海仁济医院',
      productLine: 'CT',
      quantity: 8,
      amount: 960000,
      currencyCode: 'CNY',
      stage: 'Identify',
      confidenceScore: 0.7,
    })
    const workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({
        conversationId,
        activity: sampleActivity(),
        extracted: {
          productLine: 'CT',
          quantity: 12,
          confidence: 0.9,
        },
      }),
    )

    const patchesBefore = store.oppPatches
    const next = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })

    assert.equal(next.steps[0].status, 'completed')
    assert.equal(next.steps[1].status, 'ready')
    assert.ok(next.steps[1].payload)
    assert.equal((next.steps[1].payload as { action?: string }).action, 'update_existing')
    assert.equal(store.oppPatches, patchesBefore, 'step1 confirm must not patch opportunity')
  })

  it('4. opportunity record unchanged before step 2 confirm', async () => {
    const conversationId = 'conv_no_silent'
    store.seedOpportunity({
      id: 'opp_existing',
      name: '仁济 CT 增购',
      accountId: 'acc_renji',
      accountName: '上海仁济医院',
      productLine: 'CT',
      quantity: 8,
      amount: 960000,
      currencyCode: 'CNY',
      stage: 'Identify',
      confidenceScore: 0.7,
    })
    const workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    assert.equal(store.oppPatches, 0)
    assert.equal(store.opportunities.get('opp_existing')?.quantity, 8)
    assert.equal(store.opportunities.get('opp_existing')?.stage, 'Identify')
  })

  it('5. step 2 confirm only patches whitelist fields', async () => {
    const conversationId = 'conv_whitelist'
    store.seedOpportunity({
      id: 'opp_existing',
      name: '仁济 CT 增购',
      accountId: 'acc_renji',
      accountName: '上海仁济医院',
      productLine: 'CT',
      quantity: 8,
      amount: 960000,
      currencyCode: 'CNY',
      stage: 'Identify',
      confidenceScore: 0.7,
    })
    let workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    const step2 = workflow.steps[1]
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: step2.id,
      expectedVersion: workflow.version,
      payload: {
        ...(step2.payload as object),
        after: {
          stage: 'Qualify',
          quantity: 12,
          estimatedValue: 1_200_000,
          closeDate: '2026-12-31',
        },
      },
    })
    const opp = store.opportunities.get('opp_existing')!
    assert.equal(opp.stage, 'Qualify')
    assert.equal(opp.quantity, 12)
    assert.equal(opp.amount, 1_200_000)
    assert.equal(opp.closeDate, '2026-12-31')
    assert.equal(opp.name, '仁济 CT 增购')
    assert.equal(opp.productLine, 'CT')
    assert.equal(workflow.steps[1].status, 'completed')
    assert.equal(workflow.steps[2].status, 'ready')
  })

  it('6. skipping step 2 still unlocks step 3', async () => {
    const conversationId = 'conv_skip2'
    let workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    workflow = await skipWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[1].id,
      expectedVersion: workflow.version,
      reason: '暂不更新',
    })
    assert.equal(workflow.steps[1].status, 'skipped')
    assert.equal(workflow.steps[2].status, 'ready')
    assert.ok(workflow.steps[2].payload)
  })

  it('7. step 3 without scheduledStart returns 422', async () => {
    const conversationId = 'conv_time'
    let workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    workflow = await skipWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[1].id,
      expectedVersion: workflow.version,
    })
    await assert.rejects(
      () =>
        confirmWorkflowStep({
          conversationId,
          workflowId: workflow.id,
          stepId: workflow.steps[2].id,
          expectedVersion: workflow.version,
          payload: {
            ...(workflow.steps[2].payload as object),
            scheduledStart: '',
            dateOnly: true,
          },
        }),
      (err: unknown) =>
        err instanceof WorkflowError &&
        err.status === 422 &&
        err.code === 'missing_scheduled_start',
    )
  })

  it('8. step 3 confirm creates a future activity', async () => {
    const conversationId = 'conv_followup'
    let workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    workflow = await skipWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[1].id,
      expectedVersion: workflow.version,
    })
    const before = store.activityCreates
    const start = '2026-12-17T10:00:00+08:00'
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[2].id,
      expectedVersion: workflow.version,
      payload: {
        ...(workflow.steps[2].payload as object),
        scheduledStart: start,
        dateOnly: false,
      },
    })
    assert.equal(workflow.steps[2].status, 'completed')
    assert.equal(workflow.status, 'completed')
    assert.ok(store.activityCreates > before)
    const follow = [...store.activities.values()].find((row) => row.scheduledStart === start)
    assert.ok(follow)
    assert.equal(follow.visitType, 'FollowUp')
    assert.ok(workflow.steps[2].resultRef?.id)
    assert.ok(
      (workflow.steps[2].payload as { parentActivityId?: string }).parentActivityId ||
        workflow.steps[0].resultRef?.id,
    )
  })

  it('9. double confirm does not create duplicate records', async () => {
    const conversationId = 'conv_idem'
    const workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    const stepId = workflow.steps[0].id
    const version = workflow.version
    const first = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId,
      expectedVersion: version,
    })
    const createsAfterFirst = store.activityCreates
    const second = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId,
      expectedVersion: version,
    })
    assert.equal(store.activityCreates, createsAfterFirst)
    assert.equal(first.steps[0].resultRef?.id, second.steps[0].resultRef?.id)
  })

  it('10. expectedVersion mismatch returns 409', async () => {
    const conversationId = 'conv_409'
    const workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    await assert.rejects(
      () =>
        confirmWorkflowStep({
          conversationId,
          workflowId: workflow.id,
          stepId: workflow.steps[0].id,
          expectedVersion: workflow.version + 5,
        }),
      (err: unknown) => err instanceof WorkflowError && err.status === 409,
    )
  })

  it('11. later step failure keeps earlier completed status', async () => {
    const conversationId = 'conv_partial'
    let workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    assert.equal(workflow.steps[0].status, 'completed')
    const completedVisitId = workflow.steps[0].resultRef?.id
    // Force step 3 confirm without scheduledStart after skip step2 → failure path.
    workflow = await skipWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[1].id,
      expectedVersion: workflow.version,
    })
    try {
      await confirmWorkflowStep({
        conversationId,
        workflowId: workflow.id,
        stepId: workflow.steps[2].id,
        expectedVersion: workflow.version,
        payload: { ...(workflow.steps[2].payload as object), scheduledStart: '' },
      })
      assert.fail('expected 422')
    } catch (err) {
      assert.ok(err instanceof WorkflowError)
      assert.equal(err.status, 422)
    }
    const latest = await loadWorkflowForConversation(conversationId, workflow.id)
    assert.equal(latest.steps[0].status, 'completed')
    assert.equal(latest.steps[0].resultRef?.id, completedVisitId)
  })

  it('12. page refresh can restore activeWorkflow from conversation context', async () => {
    const conversationId = 'conv_restore'
    const workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    const conversation = await repository.getConversation(conversationId)
    const ctx = parseConversationContext(conversation?.contextJson)
    const restored = readActiveWorkflow(ctx)
    assert.ok(restored)
    assert.equal(restored!.id, workflow.id)
    const loaded = await loadWorkflowForConversation(conversationId, workflow.id)
    assert.equal(loaded.steps[0].status, 'ready')
  })

  it('13. editing upstream invalidates unexecuted downstream', async () => {
    const conversationId = 'conv_upstream'
    let workflow = await store.seedWorkflow(
      conversationId,
      createVisitFollowupWorkflow({ conversationId, activity: sampleActivity() }),
    )
    workflow = await confirmWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
    })
    assert.equal(workflow.steps[1].status, 'ready')
    const edited = await patchWorkflowStep({
      conversationId,
      workflowId: workflow.id,
      stepId: workflow.steps[0].id,
      expectedVersion: workflow.version,
      payload: {
        ...(workflow.steps[0].payload as object),
        summary: '修正后的拜访摘要',
      },
    })
    assert.equal(edited.steps[0].status, 'ready')
    assert.equal(edited.steps[1].status, 'locked')
    assert.equal(edited.steps[1].payload, null)
    assert.equal(edited.steps[2].status, 'locked')
  })

  it('14. follow-up builder requires explicit clock time when only a date is known', () => {
    const follow = __test.buildFollowUpSuggestion({
      visit: sampleActivity({ followUpAt: '2026-12-10' }),
    })
    assert.equal(follow.dateOnly, true)
    assert.ok(!follow.scheduledStart || !__test.hasClockTime(follow.scheduledStart))
    assert.ok(!clearActiveWorkflow({ activeWorkflowId: 'x', activeWorkflowJson: '{}' }).activeWorkflowId)
  })
})
