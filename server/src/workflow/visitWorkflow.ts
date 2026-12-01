/**
 * Visit follow-up 3-step workflow: log visit → update opportunity → schedule follow-up.
 * Each write requires explicit user confirm; completed steps never roll back.
 */
import { createOpportunityDraft } from '../agents/opportunityCreate.js'
import { opportunitySupervisorAgent } from '../agents/opportunitySupervisor.agent.js'
import { ensureAgentsRegistered } from '../agents/catalog.js'
import type { AgentContext, PipelineState } from '../agents/agentTypes.js'
import { repository } from '../store/dataverseStore.js'
import type {
  ActivityDraft,
  ExtractedVisit,
  FollowUpActivityPayload,
  OpportunityDraft,
  OpportunityPatchProposal,
  ReviewFinding,
  WorkflowRun,
  WorkflowStep,
} from '../types.js'
import {
  clearActiveWorkflow,
  parseConversationContext,
  readActiveWorkflow,
  serializeConversationContext,
  writeActiveWorkflow,
} from './conversationContext.js'
import { WorkflowError } from './errors.js'
import { addDays, toIsoDate, todayIsoDate, zonedParts } from '../util/datetime.js'

function uid(prefix: string) {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`
}

function nowIso() {
  return new Date().toISOString()
}

function confirmKey(workflowId: string, stepId: string, version: number) {
  return `${workflowId}:${stepId}:v${version}`
}

function bumpVersion(workflow: WorkflowRun): WorkflowRun {
  const stamp = nowIso()
  return {
    ...workflow,
    version: workflow.version + 1,
    updatedAt: stamp,
  }
}

function stepByKind(workflow: WorkflowRun, kind: WorkflowStep['kind']) {
  return workflow.steps.find((step) => step.kind === kind)
}

function replaceStep(workflow: WorkflowRun, stepId: string, patch: Partial<WorkflowStep>): WorkflowRun {
  return {
    ...workflow,
    steps: workflow.steps.map((step) => (step.id === stepId ? { ...step, ...patch } : step)),
  }
}

function currentStepIndex(workflow: WorkflowRun): 1 | 2 | 3 {
  const ready = workflow.steps.findIndex(
    (step) =>
      step.status === 'ready' ||
      step.status === 'saving' ||
      step.status === 'failed' ||
      step.status === 'needs_review',
  )
  if (ready >= 0) return (ready + 1) as 1 | 2 | 3
  if (workflow.steps.every((step) => step.status === 'completed' || step.status === 'skipped')) {
    return 3
  }
  return Math.min(3, Math.max(1, workflow.currentStep)) as 1 | 2 | 3
}

function deriveStatus(workflow: WorkflowRun): WorkflowRun['status'] {
  const statuses = workflow.steps.map((step) => step.status)
  if (statuses.some((s) => s === 'failed')) return 'failed'
  if (statuses.every((s) => s === 'completed' || s === 'skipped')) return 'completed'
  if (statuses.some((s) => s === 'completed' || s === 'skipped') && statuses.some((s) => s === 'failed')) {
    return 'partial'
  }
  return 'in_progress'
}

async function persistWorkflow(conversationId: string, workflow: WorkflowRun) {
  const conversation = await repository.getConversation(conversationId)
  const prev = parseConversationContext(conversation?.contextJson)
  const messages = conversation ? (JSON.parse(conversation.messagesJson) as unknown[]) : []
  const ctx = writeActiveWorkflow(prev, workflow)
  await repository.saveConversation(conversationId, ctx, messages)
  return workflow
}

export async function loadWorkflowForConversation(
  conversationId: string,
  workflowId: string,
): Promise<WorkflowRun> {
  const conversation = await repository.getConversation(conversationId)
  if (!conversation) {
    throw new WorkflowError(404, 'conversation_not_found', '会话不存在')
  }
  const ctx = parseConversationContext(conversation.contextJson)
  if (ctx.activeWorkflowId && ctx.activeWorkflowId !== workflowId) {
    throw new WorkflowError(409, 'workflow_mismatch', 'workflowId 与当前会话活动工作流不匹配')
  }
  const workflow = readActiveWorkflow(ctx)
  if (!workflow || workflow.id !== workflowId) {
    throw new WorkflowError(404, 'workflow_not_found', '工作流不存在或已结束')
  }
  return workflow
}

export function createVisitFollowupWorkflow(params: {
  conversationId: string
  activity: ActivityDraft
  extracted?: ExtractedVisit
}): WorkflowRun {
  const stamp = nowIso()
  const step1Id = uid('wfs')
  const step2Id = uid('wfs')
  const step3Id = uid('wfs')
  return {
    id: uid('wf'),
    type: 'visit_followup',
    conversationId: params.conversationId,
    status: 'in_progress',
    currentStep: 1,
    version: 1,
    createdAt: stamp,
    updatedAt: stamp,
    confirmLedger: {},
    steps: [
      {
        id: step1Id,
        kind: 'log_visit',
        title: '确认并记录本次拜访',
        status: 'ready',
        requiresApproval: true,
        payload: {
          ...params.activity,
          extracted: params.extracted,
        },
      },
      {
        id: step2Id,
        kind: 'update_opportunity',
        title: '审阅并更新商机',
        status: 'locked',
        requiresApproval: true,
        dependsOn: step1Id,
        payload: null,
      },
      {
        id: step3Id,
        kind: 'schedule_followup',
        title: '安排下一次拜访',
        status: 'locked',
        requiresApproval: true,
        dependsOn: step2Id,
        payload: null,
      },
    ],
  }
}

function asActivityPayload(raw: unknown): ActivityDraft {
  if (!raw || typeof raw !== 'object') {
    throw new WorkflowError(422, 'invalid_payload', '拜访步骤缺少有效草稿')
  }
  const draft = raw as ActivityDraft & { extracted?: ExtractedVisit }
  if (!draft.subject?.trim()) {
    throw new WorkflowError(422, 'missing_subject', '请填写拜访主题')
  }
  if (!draft.accountName?.trim() || draft.accountName === '待确认客户') {
    throw new WorkflowError(422, 'missing_account', '请填写客户名称')
  }
  if (draft.reviewStatus === 'blocked') {
    throw new WorkflowError(422, 'blocked_by_review', '督导存在阻断项，请先补全后再确认')
  }
  return draft
}

function asOpportunityProposal(raw: unknown): OpportunityPatchProposal {
  if (!raw || typeof raw !== 'object') {
    throw new WorkflowError(422, 'invalid_payload', '商机步骤缺少更新建议')
  }
  const proposal = raw as OpportunityPatchProposal
  if (!['update_existing', 'create_new', 'skip'].includes(proposal.action)) {
    throw new WorkflowError(422, 'invalid_action', '商机动作无效')
  }
  return proposal
}

function asFollowUpPayload(raw: unknown): FollowUpActivityPayload {
  if (!raw || typeof raw !== 'object') {
    throw new WorkflowError(422, 'invalid_payload', '预约步骤缺少有效草稿')
  }
  return raw as FollowUpActivityPayload
}

function hasClockTime(iso?: string) {
  if (!iso) return false
  // Accept full ISO with time; reject date-only YYYY-MM-DD
  return /T\d{2}:\d{2}/.test(iso)
}

function stageLabel(stage?: string) {
  const map: Record<string, string> = {
    Identify: '识别',
    Qualify: '资格确认',
    Propose: '方案报价',
    Negotiate: '谈判',
    Closed: '成交',
  }
  return stage ? map[stage] || stage : undefined
}

export async function buildOpportunityProposal(params: {
  activity: ActivityDraft
  extracted?: ExtractedVisit
  utterance?: string
  sessionKey?: string
}): Promise<OpportunityPatchProposal> {
  ensureAgentsRegistered()
  const account =
    (params.activity.accountId
      ? await repository.getAccount(params.activity.accountId)
      : undefined) ||
    (params.activity.accountRef
      ? await repository.getAccount(params.activity.accountRef)
      : undefined) ||
    (params.activity.accountName
      ? (await repository.searchAccounts(params.activity.accountName))[0]
      : undefined)

  const productHint = [params.extracted?.productLine, params.extracted?.productModel]
    .filter(Boolean)
    .join(' ')
  const existing = account
    ? await repository.findMatchingOpportunity(account.id, productHint || undefined)
    : undefined

  const extracted: ExtractedVisit = params.extracted || {
    accountName: params.activity.accountName,
    contactName: params.activity.contactName,
    confidence: params.activity.confidence,
    followUpAt: params.activity.followUpAt,
    summary: params.activity.summary,
    visitType: params.activity.visitType,
  }

  const opportunity = createOpportunityDraft({
    extracted,
    account,
    existing,
    activity: params.activity,
    sessionKey: params.sessionKey,
    idempotencyKey: `opp_wf_${params.activity.idempotencyKey}`,
  })

  const ctx: AgentContext = {
    utterance: params.utterance || params.activity.transcript || params.activity.summary,
    intent: 'capture_visit',
    memory: { workflowDryRun: '1' },
    state: {
      extracted,
      account,
      activity: params.activity,
      opportunity,
      existingOpportunity: existing,
    } as PipelineState,
    modes: new Set(),
    sessionKey: params.sessionKey,
  }

  const supervisor = await opportunitySupervisorAgent.run(ctx)
  const findings: ReviewFinding[] =
    supervisor.review ||
    supervisor.statePatch?.opportunity?.reviewFindings ||
    opportunity.reviewFindings ||
    []
  const finalOpp = supervisor.statePatch?.opportunity || opportunity

  if (existing) {
    const suggestedStage =
      existing.stage === 'Identify' &&
      ((finalOpp.quantity || existing.quantity) >= 8 || account?.creditLevel === 'A')
        ? 'Qualify'
        : existing.stage
    return {
      action: 'update_existing',
      opportunityId: existing.id,
      opportunityName: existing.name,
      before: {
        stage: existing.stage,
        quantity: existing.quantity,
        estimatedValue: existing.amount,
        closeDate: existing.closeDate,
      },
      after: {
        stage: suggestedStage,
        quantity: finalOpp.quantity || existing.quantity,
        estimatedValue:
          finalOpp.estimatedValue || existing.amount || (finalOpp.quantity || 0) * 12000,
        closeDate: finalOpp.closeDate || existing.closeDate,
        nextAction: params.activity.followUpAt
          ? `${params.activity.followUpAt} 跟进`
          : '跟进沟通',
      },
      findings,
    }
  }

  return {
    action: 'create_new',
    opportunityName: finalOpp.name,
    before: {},
    after: {
      stage: finalOpp.stage,
      quantity: finalOpp.quantity,
      estimatedValue: finalOpp.estimatedValue,
      closeDate: finalOpp.closeDate,
      nextAction: params.activity.followUpAt
        ? `${params.activity.followUpAt} 跟进`
        : '跟进沟通',
    },
    findings,
    createDraft: finalOpp,
  }
}

export function buildFollowUpSuggestion(params: {
  visit: ActivityDraft
  opportunityId?: string
  opportunityName?: string
  proposal?: OpportunityPatchProposal
}): FollowUpActivityPayload {
  const stamp = nowIso()
  const followHint = params.visit.followUpAt || ''
  const dateOnly = Boolean(followHint && !hasClockTime(followHint))
  let scheduledStart = ''
  if (followHint && hasClockTime(followHint)) {
    scheduledStart = followHint
  } else if (followHint && /^\d{4}-\d{2}-\d{2}$/.test(followHint)) {
    // Date known, time must be chosen by user — prefill date via scheduledStart date-only flag
    scheduledStart = ''
  } else if (!followHint) {
    const p = zonedParts()
    const next = addDays(p.year, p.month, p.day, 7)
    // Prefer next week same weekday feel; still require explicit time
    scheduledStart = ''
    void toIsoDate(next.year, next.month, next.day)
  }

  const subjectBase = params.opportunityName
    ? `跟进拜访 · ${params.visit.accountName} · ${params.opportunityName}`
    : `跟进拜访 · ${params.visit.accountName}`

  const payload: FollowUpActivityPayload = {
    kind: 'activity',
    id: uid('act'),
    subject: subjectBase,
    summary:
      params.proposal?.after?.nextAction ||
      `基于本次拜访安排跟进：${params.visit.summary}`.slice(0, 240),
    visitType: 'FollowUp',
    accountName: params.visit.accountName,
    accountRef: params.visit.accountRef,
    accountId: params.visit.accountId,
    contactName: params.visit.contactName,
    contactId: params.visit.contactId,
    scheduledStart: scheduledStart || (dateOnly ? `${followHint}T00:00:00+08:00` : ''),
    scheduledEnd: '',
    followUpAt: '',
    transcript: params.visit.transcript,
    syncStatus: 'Draft',
    confidence: Math.min(0.9, params.visit.confidence),
    sources: params.visit.sources,
    agentName: '活动创建 Agent',
    idempotencyKey: uid('actkey'),
    sessionKey: params.visit.sessionKey,
    createdAt: stamp,
    updatedAt: stamp,
    activityRole: 'follow_up',
    parentActivityId: params.visit.id,
    linkedOpportunityId: params.opportunityId,
    dateOnly: dateOnly || Boolean(followHint && /^\d{4}-\d{2}-\d{2}/.test(followHint) && !hasClockTime(followHint)),
    occurredAt: undefined,
  }

  // If only a calendar date was known, keep scheduledStart empty so UI forces time pick,
  // but stash the date in a synthetic field via followUpAt for the form.
  if (payload.dateOnly && followHint) {
    payload.followUpAt = followHint.slice(0, 10)
    payload.scheduledStart = ''
  }

  return payload
}

async function unlockStep2(workflow: WorkflowRun, visit: ActivityDraft): Promise<WorkflowRun> {
  const step2 = stepByKind(workflow, 'update_opportunity')
  if (!step2) throw new WorkflowError(500, 'missing_step', '缺少商机步骤')
  const extracted = (visit as ActivityDraft & { extracted?: ExtractedVisit }).extracted
  const proposal = await buildOpportunityProposal({
    activity: visit,
    extracted,
    utterance: visit.transcript || visit.summary,
    sessionKey: workflow.conversationId,
  })
  let next = replaceStep(workflow, step2.id, {
    status: 'ready',
    payload: proposal,
    error: undefined,
  })
  next = {
    ...next,
    currentStep: 2,
    status: 'in_progress',
  }
  return next
}

async function unlockStep3(
  workflow: WorkflowRun,
  visit: ActivityDraft,
  proposal: OpportunityPatchProposal,
  opportunityId?: string,
): Promise<WorkflowRun> {
  const step3 = stepByKind(workflow, 'schedule_followup')
  if (!step3) throw new WorkflowError(500, 'missing_step', '缺少预约步骤')
  const followUp = buildFollowUpSuggestion({
    visit,
    opportunityId: opportunityId || proposal.opportunityId,
    opportunityName: proposal.opportunityName,
    proposal,
  })
  return {
    ...replaceStep(workflow, step3.id, {
      status: 'ready',
      payload: followUp,
      error: undefined,
    }),
    currentStep: 3,
    status: 'in_progress',
  }
}

export async function patchWorkflowStep(params: {
  conversationId: string
  workflowId: string
  stepId: string
  expectedVersion: number
  payload: unknown
}): Promise<WorkflowRun> {
  const workflow = await loadWorkflowForConversation(params.conversationId, params.workflowId)
  if (workflow.version !== params.expectedVersion) {
    throw new WorkflowError(409, 'version_conflict', '工作流版本冲突，请刷新后重试')
  }
  const step = workflow.steps.find((item) => item.id === params.stepId)
  if (!step) throw new WorkflowError(404, 'step_not_found', '步骤不存在')
  if (step.status === 'locked') {
    throw new WorkflowError(422, 'step_locked', '步骤尚未解锁，无法编辑')
  }

  // Re-edit completed upstream: invalidate downstream that has not executed.
  if (step.status === 'completed' || step.status === 'skipped') {
    const stepIndex = workflow.steps.findIndex((item) => item.id === step.id)
    const downstreamDone = workflow.steps
      .slice(stepIndex + 1)
      .some((item) => item.status === 'completed' || item.status === 'skipped')
    if (downstreamDone) {
      throw new WorkflowError(
        422,
        'upstream_locked',
        '后续步骤已完成，不能静默修改上游。请新建修正动作。',
      )
    }
    let next = replaceStep(workflow, step.id, {
      status: 'needs_review',
      payload: params.payload,
      error: undefined,
      resultRef: undefined,
    })
    for (const downstream of next.steps.slice(stepIndex + 1)) {
      next = replaceStep(next, downstream.id, {
        status: downstream.kind === 'update_opportunity' || downstream.kind === 'schedule_followup'
          ? 'locked'
          : 'locked',
        payload: null,
        error: undefined,
        resultRef: undefined,
      })
    }
    next = bumpVersion({
      ...next,
      currentStep: (stepIndex + 1) as 1 | 2 | 3,
      status: 'in_progress',
    })
    // After invalidation, mark edited step ready for re-confirm
    next = replaceStep(next, step.id, { status: 'ready' })
    return persistWorkflow(params.conversationId, next)
  }

  if (!['ready', 'failed', 'needs_review', 'saving'].includes(step.status)) {
    throw new WorkflowError(422, 'step_not_editable', '当前步骤状态不可编辑')
  }

  let next = replaceStep(workflow, step.id, {
    payload: params.payload,
    status: step.status === 'failed' ? 'ready' : step.status === 'saving' ? 'ready' : step.status,
    error: undefined,
  })
  next = bumpVersion(next)
  return persistWorkflow(params.conversationId, next)
}

async function confirmLogVisit(
  workflow: WorkflowRun,
  step: WorkflowStep,
  ledgerKey: string,
): Promise<WorkflowRun> {
  const draft = asActivityPayload(step.payload)
  const saved = await repository.upsertActivity({
    ...draft,
    syncStatus: 'Confirmed',
    updatedAt: nowIso(),
  })
  // Mark saved without claiming real SAP sync.
  const finalized = await repository.upsertActivity({
    ...saved,
    syncStatus: 'Synced',
    sapExternalId: saved.sapExternalId || `LOCAL-${saved.id.slice(0, 8).toUpperCase()}`,
    updatedAt: nowIso(),
  })

  let next = replaceStep(workflow, step.id, {
    status: 'completed',
    payload: { ...draft, ...finalized, id: finalized.id },
    resultRef: { entity: 'activity', id: finalized.id },
    error: undefined,
  })
  next = {
    ...next,
    confirmLedger: {
      ...(next.confirmLedger || {}),
      [ledgerKey]: { entity: 'activity', id: finalized.id },
    },
  }
  // Persist step-1 completion before unlocking step 2 so later failures cannot roll it back.
  next = bumpVersion(next)
  await persistWorkflow(workflow.conversationId, next)

  try {
    next = await unlockStep2(next, { ...draft, ...finalized, id: finalized.id })
  } catch (error) {
    const step2 = stepByKind(next, 'update_opportunity')
    if (step2) {
      next = replaceStep(next, step2.id, {
        status: 'failed',
        error: error instanceof Error ? error.message : '生成商机建议失败',
      })
    }
  }
  next = {
    ...next,
    currentStep: currentStepIndex(next),
    status: deriveStatus(next),
    updatedAt: nowIso(),
  }
  return next
}

async function confirmOpportunity(
  workflow: WorkflowRun,
  step: WorkflowStep,
  ledgerKey: string,
): Promise<WorkflowRun> {
  const proposal = asOpportunityProposal(step.payload)
  const step1 = stepByKind(workflow, 'log_visit')
  if (!step1 || step1.status !== 'completed' || !step1.resultRef?.id) {
    throw new WorkflowError(422, 'dependency', '请先确认并记录本次拜访')
  }
  const visit = asActivityPayload(step1.payload)

  let opportunityId: string | undefined
  if (proposal.action === 'update_existing') {
    if (!proposal.opportunityId) {
      throw new WorkflowError(422, 'missing_opportunity', '缺少要更新的商机')
    }
    const patched = await repository.patchOpportunityFields(proposal.opportunityId, {
      stage: proposal.after?.stage,
      quantity: proposal.after?.quantity,
      amount: proposal.after?.estimatedValue,
      closeDate: proposal.after?.closeDate,
      linkedActivityId: step1.resultRef.id,
    })
    opportunityId = patched.id
  } else if (proposal.action === 'create_new') {
    const createDraft: OpportunityDraft =
      proposal.createDraft ||
      createOpportunityDraft({
        extracted: {
          accountName: visit.accountName,
          contactName: visit.contactName,
          quantity: proposal.after?.quantity,
          confidence: visit.confidence,
        },
        activity: visit,
        sessionKey: workflow.conversationId,
        idempotencyKey: `opp_create_${workflow.id}_${step.id}`,
      })
    const saved = await repository.upsertOpportunityDraft({
      ...createDraft,
      quantity: proposal.after?.quantity ?? createDraft.quantity,
      estimatedValue: proposal.after?.estimatedValue ?? createDraft.estimatedValue,
      stage: proposal.after?.stage ?? createDraft.stage,
      closeDate: proposal.after?.closeDate ?? createDraft.closeDate,
      linkedActivityId: step1.resultRef.id,
      syncStatus: 'Confirmed',
      idempotencyKey: createDraft.idempotencyKey || `opp_create_${workflow.id}_${step.id}`,
    })
    const finalized = await repository.upsertOpportunityDraft({
      ...saved,
      syncStatus: 'Synced',
      sapExternalId: saved.sapExternalId || `LOCAL-${saved.id.slice(0, 8).toUpperCase()}`,
    })
    opportunityId = finalized.id
  } else {
    // skip — keep reason, no write
    opportunityId = proposal.opportunityId
  }

  let next = replaceStep(workflow, step.id, {
    status: proposal.action === 'skip' ? 'skipped' : 'completed',
    payload: {
      ...proposal,
      skipReason: proposal.action === 'skip' ? proposal.skipReason || '用户选择暂不更新' : undefined,
    },
    resultRef: opportunityId
      ? { entity: 'opportunity', id: opportunityId }
      : undefined,
    error: undefined,
  })
  next = {
    ...next,
    confirmLedger: {
      ...(next.confirmLedger || {}),
      [ledgerKey]: opportunityId
        ? { entity: 'opportunity', id: opportunityId }
        : { entity: 'opportunity', id: 'skipped' },
    },
  }
  next = bumpVersion(next)
  await persistWorkflow(workflow.conversationId, next)

  try {
    next = await unlockStep3(next, visit, proposal, opportunityId)
  } catch (error) {
    const step3 = stepByKind(next, 'schedule_followup')
    if (step3) {
      next = replaceStep(next, step3.id, {
        status: 'failed',
        error: error instanceof Error ? error.message : '生成预约建议失败',
      })
    }
  }
  next = {
    ...next,
    currentStep: currentStepIndex(next),
    status: deriveStatus(next),
    updatedAt: nowIso(),
  }
  return next
}

async function confirmFollowUp(
  workflow: WorkflowRun,
  step: WorkflowStep,
  ledgerKey: string,
): Promise<WorkflowRun> {
  const step1 = stepByKind(workflow, 'log_visit')
  if (!step1 || (step1.status !== 'completed' && step1.status !== 'skipped')) {
    throw new WorkflowError(422, 'dependency', '请先完成拜访记录')
  }
  const step2 = stepByKind(workflow, 'update_opportunity')
  if (!step2 || (step2.status !== 'completed' && step2.status !== 'skipped')) {
    throw new WorkflowError(422, 'dependency', '请先完成商机审阅')
  }

  const payload = asFollowUpPayload(step.payload)
  if (!payload.scheduledStart || !hasClockTime(payload.scheduledStart)) {
    throw new WorkflowError(
      422,
      'missing_scheduled_start',
      '请选择具体预约时间（仅有日期时不能自动猜测时刻）',
    )
  }

  const draft: ActivityDraft = {
    ...payload,
    visitType: payload.visitType || 'FollowUp',
    occurredAt: undefined,
    scheduledStart: payload.scheduledStart,
    scheduledEnd:
      payload.scheduledEnd ||
      new Date(new Date(payload.scheduledStart).getTime() + 60 * 60 * 1000).toISOString(),
    followUpAt: '',
    syncStatus: 'Confirmed',
    idempotencyKey: payload.idempotencyKey || `followup_${workflow.id}_${step.id}`,
    updatedAt: nowIso(),
  }

  const saved = await repository.upsertActivity(draft)
  const finalized = await repository.upsertActivity({
    ...saved,
    syncStatus: 'Synced',
    sapExternalId: saved.sapExternalId || `LOCAL-${saved.id.slice(0, 8).toUpperCase()}`,
  })

  let next = replaceStep(workflow, step.id, {
    status: 'completed',
    payload: {
      ...payload,
      ...finalized,
      activityRole: 'follow_up',
      parentActivityId: payload.parentActivityId || step1.resultRef?.id,
      linkedOpportunityId: payload.linkedOpportunityId || step2.resultRef?.id,
    },
    resultRef: { entity: 'activity', id: finalized.id },
    error: undefined,
  })
  next = {
    ...next,
    confirmLedger: {
      ...(next.confirmLedger || {}),
      [ledgerKey]: { entity: 'activity', id: finalized.id },
    },
    currentStep: 3,
    status: 'completed',
  }
  next = bumpVersion(next)
  next.status = 'completed'
  return next
}

export async function confirmWorkflowStep(params: {
  conversationId: string
  workflowId: string
  stepId: string
  expectedVersion: number
  payload?: unknown
}): Promise<WorkflowRun> {
  let workflow = await loadWorkflowForConversation(params.conversationId, params.workflowId)
  const ledgerKey = confirmKey(params.workflowId, params.stepId, params.expectedVersion)
  const prior = workflow.confirmLedger?.[ledgerKey]
  if (prior) {
    return workflow
  }
  if (workflow.version !== params.expectedVersion) {
    throw new WorkflowError(409, 'version_conflict', '工作流版本冲突，请刷新后重试')
  }

  const step = workflow.steps.find((item) => item.id === params.stepId)
  if (!step) throw new WorkflowError(404, 'step_not_found', '步骤不存在')
  if (step.status === 'locked') {
    throw new WorkflowError(422, 'step_locked', '步骤尚未解锁，无法确认')
  }
  if (step.status === 'completed' || step.status === 'skipped') {
    return workflow
  }
  if (!['ready', 'failed', 'needs_review', 'saving'].includes(step.status)) {
    throw new WorkflowError(422, 'step_not_confirmable', '当前步骤不可确认')
  }

  // Apply latest payload from request body when provided
  if (params.payload !== undefined) {
    workflow = replaceStep(workflow, step.id, { payload: params.payload })
  }

  const liveStep = workflow.steps.find((item) => item.id === params.stepId)!
  // Claim idempotency key before writes so double-submit cannot fork.
  workflow = {
    ...replaceStep(workflow, step.id, { status: 'saving', error: undefined }),
    confirmLedger: {
      ...(workflow.confirmLedger || {}),
      [ledgerKey]: { entity: 'activity', id: 'pending' },
    },
  }
  await persistWorkflow(params.conversationId, workflow)

  try {
    let next: WorkflowRun
    if (liveStep.kind === 'log_visit') {
      next = await confirmLogVisit(workflow, { ...liveStep, payload: liveStep.payload }, ledgerKey)
    } else if (liveStep.kind === 'update_opportunity') {
      next = await confirmOpportunity(workflow, { ...liveStep, payload: liveStep.payload }, ledgerKey)
    } else {
      next = await confirmFollowUp(workflow, { ...liveStep, payload: liveStep.payload }, ledgerKey)
    }
    return persistWorkflow(params.conversationId, next)
  } catch (error) {
    // Reload so a completed upstream step is never overwritten after a later failure.
    const latest = await loadWorkflowForConversation(params.conversationId, params.workflowId)
    const latestStep = latest.steps.find((item) => item.id === params.stepId)
    if (latestStep?.status === 'completed' || latestStep?.status === 'skipped') {
      if (error instanceof WorkflowError) throw error
      throw new WorkflowError(
        500,
        'downstream_failed',
        error instanceof Error ? error.message : '后续步骤准备失败',
      )
    }
    const message =
      error instanceof WorkflowError
        ? error.message
        : error instanceof Error
          ? error.message
          : '保存失败'
    const failed = bumpVersion(
      replaceStep(latest, step.id, {
        status: 'failed',
        error: message,
      }),
    )
    failed.status = deriveStatus(failed)
    // Drop pending claim so retry can re-confirm with a new version key.
    if (failed.confirmLedger?.[ledgerKey]?.id === 'pending') {
      const ledger = { ...failed.confirmLedger }
      delete ledger[ledgerKey]
      failed.confirmLedger = ledger
    }
    const persisted = await persistWorkflow(params.conversationId, failed)
    // Return the bumped workflow so the client can resync instead of 409 on the next action.
    if (error instanceof WorkflowError) {
      throw new WorkflowError(error.status, error.code, error.message, persisted)
    }
    throw new WorkflowError(500, 'confirm_failed', message, persisted)
  }
}

export async function skipWorkflowStep(params: {
  conversationId: string
  workflowId: string
  stepId: string
  expectedVersion: number
  reason?: string
}): Promise<WorkflowRun> {
  const workflow = await loadWorkflowForConversation(params.conversationId, params.workflowId)
  if (workflow.version !== params.expectedVersion) {
    throw new WorkflowError(409, 'version_conflict', '工作流版本冲突，请刷新后重试')
  }
  const step = workflow.steps.find((item) => item.id === params.stepId)
  if (!step) throw new WorkflowError(404, 'step_not_found', '步骤不存在')
  if (step.status === 'locked') {
    throw new WorkflowError(422, 'step_locked', '步骤尚未解锁，无法跳过')
  }
  if (step.kind === 'log_visit') {
    throw new WorkflowError(422, 'cannot_skip', '拜访记录步骤不可跳过')
  }
  if (step.status === 'completed' || step.status === 'skipped') {
    return workflow
  }

  const step1 = stepByKind(workflow, 'log_visit')
  const visit = step1 ? asActivityPayload(step1.payload) : undefined

  if (step.kind === 'update_opportunity') {
    const proposal = asOpportunityProposal({
      ...(typeof step.payload === 'object' && step.payload ? step.payload : {}),
      action: 'skip',
      skipReason: params.reason || '用户选择暂不更新',
      findings:
        (step.payload as OpportunityPatchProposal | null)?.findings || ([] as ReviewFinding[]),
    })
    let next = replaceStep(workflow, step.id, {
      status: 'skipped',
      payload: proposal,
      error: undefined,
    })
    if (visit) {
      next = await unlockStep3(next, visit, proposal)
    }
    next = bumpVersion(next)
    next.currentStep = currentStepIndex(next)
    next.status = deriveStatus(next)
    return persistWorkflow(params.conversationId, next)
  }

  // schedule_followup — 稍后安排
  let next = replaceStep(workflow, step.id, {
    status: 'skipped',
    payload: {
      ...(typeof step.payload === 'object' && step.payload ? step.payload : {}),
      skipReason: params.reason || '用户选择稍后安排',
    },
    error: undefined,
  })
  next = bumpVersion({
    ...next,
    status: 'completed',
    currentStep: 3,
  })
  return persistWorkflow(params.conversationId, next)
}

export async function retryWorkflowStep(params: {
  conversationId: string
  workflowId: string
  stepId: string
  expectedVersion: number
}): Promise<WorkflowRun> {
  const workflow = await loadWorkflowForConversation(params.conversationId, params.workflowId)
  if (workflow.version !== params.expectedVersion) {
    throw new WorkflowError(409, 'version_conflict', '工作流版本冲突，请刷新后重试')
  }
  const step = workflow.steps.find((item) => item.id === params.stepId)
  if (!step) throw new WorkflowError(404, 'step_not_found', '步骤不存在')
  if (step.status !== 'failed') {
    throw new WorkflowError(422, 'not_failed', '仅失败步骤可重试')
  }
  const next = bumpVersion(
    replaceStep(workflow, step.id, {
      status: 'ready',
      error: undefined,
    }),
  )
  return persistWorkflow(params.conversationId, next)
}

/** Test helper — expose confirm key format. */
export const __test = {
  confirmKey,
  createVisitFollowupWorkflow,
  buildFollowUpSuggestion,
  stageLabel,
  hasClockTime,
  serializeConversationContext,
  clearActiveWorkflow,
  todayIsoDate,
}
