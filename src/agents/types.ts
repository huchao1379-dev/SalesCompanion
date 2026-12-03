/**
 * Message Envelope — aligns with docs/03 and server/src/shared/envelope.ts.
 * Keep ENVELOPE_REQUIRED_KEYS in sync with the server contract test.
 */

export const ENVELOPE_REQUIRED_KEYS = [
  'id',
  'role',
  'agent_name',
  'content',
  'sources',
  'confidence',
  'createdAt',
] as const

export type AgentRole = 'user' | 'assistant' | 'system' | 'tool'

export type SourceKind = 'dataverse' | 'sap' | 'knowledge' | 'other'

export type SourceRef = {
  kind: SourceKind
  label: string
  ref?: string
  entity?: string
  id?: string
}

export type ConfidenceKind = 'answer' | 'extraction' | 'composite'

export type ReviewSeverity = 'info' | 'warn' | 'block'

export type ReviewAction = 'create' | 'link_existing' | 'update_stage' | 'edit'

export type ReviewFinding = {
  code: string
  severity: ReviewSeverity
  field?: string
  message: string
  suggestedAction?: ReviewAction
}

export type AgentStepStatus = 'ok' | 'fallback' | 'error' | 'skipped'

export type AgentStep = {
  agentId: string
  agentName: string
  status: AgentStepStatus
  latencyMs: number
  summary?: string
  errorCode?: string
}

/** Draft → Confirmed → Syncing → Synced | SyncFailed | Discarded */
export type SyncStatus =
  | 'Draft'
  | 'Confirmed'
  | 'Syncing'
  | 'Synced'
  | 'SyncFailed'
  | 'Discarded'

export type ActivityDraftPayload = {
  kind: 'activity'
  id?: string
  subject: string
  summary: string
  visitType: string
  accountName: string
  accountRef?: string
  accountId?: string
  contactName: string
  contactId?: string
  occurredAt?: string
  scheduledStart?: string
  scheduledEnd?: string
  followUpAt: string
  transcript: string
  syncStatus: SyncStatus
  confidence: number
  sources: SourceRef[]
  agentName: string
  idempotencyKey: string
  sapExternalId?: string
  syncError?: string
  sessionKey?: string
  promptVersion?: string
  reviewStatus?: 'passed' | 'warn' | 'blocked'
  reviewFindings?: ReviewFinding[]
  pipelineStatus?: 'ok' | 'partial'
  createdAt?: string
  updatedAt?: string
}

export type OpportunityDraftPayload = {
  kind: 'opportunity'
  id?: string
  name: string
  accountName: string
  accountRef?: string
  accountId?: string
  productLine: string
  productModel?: string
  quantity: number
  estimatedValue: number
  currency: string
  stage: string
  closeDate: string
  confidence: number
  reuseExisting: boolean
  existingOpportunityRef?: string
  supervisorHints: string[]
  syncStatus: SyncStatus
  sources: SourceRef[]
  agentName: string
  idempotencyKey: string
  linkedActivityKey?: string
  linkedActivityId?: string
  sapExternalId?: string
  syncError?: string
  sessionKey?: string
  reviewStatus?: 'passed' | 'warn' | 'blocked'
  reviewFindings?: ReviewFinding[]
  recommendedAction?: ReviewAction
  confirmedAction?: 'create' | 'link_existing'
  linkedExistingOpportunityId?: string
  pipelineStatus?: 'ok' | 'partial'
  createdAt?: string
  updatedAt?: string
}

export type DraftPayload = ActivityDraftPayload | OpportunityDraftPayload

/** UI delivery state for assistant turns — not model internal reasoning. */
export type MessageDeliveryStatus = 'pending' | 'complete' | 'stopped' | 'error'

export type MessageFailureKind = 'network' | 'query' | 'generation' | 'write' | 'unknown'

export type MessageUiMetricTone = 'good' | 'warn' | 'neutral' | 'accent'

export type MessageUiMetric = {
  label: string
  value: string
  tone?: MessageUiMetricTone
  /** Primary metrics stay large; secondary render as a compact strip. */
  priority?: 'primary' | 'secondary'
}

export type MessageUiItem = {
  title: string
  subtitle?: string
  badge?: string
  kind?: 'opportunity' | 'contact' | 'other'
}

export type MessageUiAction = {
  id: 'open_account' | 'open_opportunity' | 'edit_send_email' | string
  label: string
}

/** Editable email draft returned by general_assist for Power Automate send. */
export type EmailDraftFields = {
  to: string
  subject: string
  body: string
}

/** Structured blocks for rich chat rendering (not raw JSON dump). */
export type MessageUiBlock = {
  type:
    | 'account_pulse'
    | 'opportunity_list'
    | 'order_status'
    | 'metric_strip'
    | 'clarify'
    | 'work_summary'
    | 'capture_result'
    | 'review'
    | 'general_assist'
  title?: string
  /** Main answer prose for general_assist / similar cards (rendered inside the UI card). */
  body?: string
  metrics?: MessageUiMetric[]
  items?: MessageUiItem[]
  actions?: MessageUiAction[]
  accountKey?: string
  /** Business data provenance, e.g. "CRM 数据". */
  originLabel?: string
  /** Freshness line, e.g. "数据更新于 2026-11-18（种子演示数据，请核实）". */
  footnote?: string
  /** Explicit AI suggestion — never mix into confirmed facts. */
  hint?: string
  /** Unverified memo/notes — rendered separately from facts. */
  unverifiedNotes?: string
  /** Clarify card: one focused question plus tappable examples. */
  question?: string
  examples?: string[]
  /** Dynamic follow-up chips under any rich answer. */
  followUps?: string[]
  /** Work summary / capture result structured sections. */
  sections?: Array<{
    heading?: string
    bullets: Array<{ text: string; activityId?: string; status?: string }>
  }>
  /** Capture result facts grid. */
  facts?: Array<{ label: string; value: string; tone?: MessageUiMetricTone }>
  /** Supervisor findings (non-blocking unless severity=block). */
  findings?: ReviewFinding[]
  /** Follow-up / outreach email draft — open in modal then send via cloud flow. */
  emailDraft?: EmailDraftFields
  tone?: 'info' | 'warn' | 'success'
}

/** Client-side preview of a file the user sent in this bubble. */
export type MessageAttachmentPreview = {
  name: string
  kind: 'image' | 'file'
  mimeType: string
  sizeLabel?: string
  /** data: URL (or blob:) for inline image preview in the bubble. */
  previewUrl?: string
}

export type AgentMessage = {
  id: string
  role: AgentRole
  agent_id?: string
  agent_name: string
  content: string
  sources: SourceRef[]
  confidence: number
  confidence_kind?: ConfidenceKind
  draft?: DraftPayload
  agent_chain?: string[]
  createdAt: string
  /** Optional rich UI payload rendered by the chat client. */
  ui?: MessageUiBlock
  /** User-uploaded files shown in the bubble (images render inline). */
  attachments?: MessageAttachmentPreview[]
  steps?: AgentStep[]
  /** When the assistant finished generating (distinct from createdAt / send time). */
  completedAt?: string
  deliveryStatus?: MessageDeliveryStatus
  failureKind?: MessageFailureKind
  /** User-facing progress line while pending (not chain-of-thought). */
  progressLabel?: string
  /** Utterance to re-run on retry without duplicating the user bubble. */
  retryUtterance?: string
  /** In-memory only: attachments to re-send on retry (stripped before localStorage). */
  retryAttachments?: OrchestratorAttachment[]
}

/** Client-supplied file for this turn (base64, no data-URL prefix). */
export type OrchestratorAttachment = {
  name: string
  mimeType: string
  dataBase64: string
}

export type OrchestratorRequest = {
  utterance: string
  locale?: string
  context?: Record<string, string>
  /** Stable per turn for idempotent drafts. */
  turnId?: string
  /** Optional images / text files for this turn. */
  attachments?: OrchestratorAttachment[]
  /** Client-selected chat model id for this turn (keeps UI switch in sync with API). */
  llmModel?: string
}

export type WorkflowStepKind = 'log_visit' | 'update_opportunity' | 'schedule_followup'

export type WorkflowStepStatus =
  | 'locked'
  | 'ready'
  | 'saving'
  | 'completed'
  | 'failed'
  | 'skipped'
  | 'needs_review'

export type WorkflowRunStatus =
  | 'in_progress'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'canceled'

export type WorkflowStep = {
  id: string
  kind: WorkflowStepKind
  title: string
  status: WorkflowStepStatus
  requiresApproval: true
  dependsOn?: string
  payload: unknown
  resultRef?: {
    entity: 'activity' | 'opportunity'
    id: string
  }
  error?: string
}

export type WorkflowRun = {
  id: string
  type: 'visit_followup'
  conversationId: string
  status: WorkflowRunStatus
  currentStep: 1 | 2 | 3
  version: number
  createdAt: string
  updatedAt: string
  steps: WorkflowStep[]
  confirmLedger?: Record<string, { entity: 'activity' | 'opportunity'; id: string }>
}

export type OpportunityPatchProposal = {
  action: 'update_existing' | 'create_new' | 'skip'
  opportunityId?: string
  opportunityName?: string
  before?: {
    stage?: string
    quantity?: number
    estimatedValue?: number
    closeDate?: string
  }
  after?: {
    stage?: string
    quantity?: number
    estimatedValue?: number
    closeDate?: string
    nextAction?: string
  }
  findings: ReviewFinding[]
  skipReason?: string
  createDraft?: OpportunityDraftPayload
}

export type FollowUpActivityPayload = ActivityDraftPayload & {
  activityRole: 'follow_up'
  parentActivityId?: string
  linkedOpportunityId?: string
  dateOnly?: boolean
}

export type OrchestratorResponse = {
  messages: AgentMessage[]
  drafts: DraftPayload[]
  context: Record<string, string>
  latencyMs: number
  intent?: string
  mode?: 'deepseek' | 'openai' | 'zhipu' | 'heuristic' | 'mixed' | 'copilotstudio'
  degraded_reason?: string
  steps?: AgentStep[]
  workflow?: WorkflowRun
}

export type AccountProfile = {
  accountRef: string
  accountName: string
  /** 信用等级，如 A / B / C */
  creditRating: string
  visitCount30d: number
  npsDelta?: string
  lastContactAt?: string
  openOpportunities: Array<{
    name: string
    stage: string
    confidence: number
    productLine: string
  }>
  summary: string
  sources: SourceRef[]
}

export type AgentInvocationRecord = {
  id: string
  conversationId?: string
  agentName: string
  utterance: string
  latencyMs: number
  success: boolean
  confidence?: number
  errorMessage?: string
  creditsEstimate?: number
  createdAt: string
}

export type AIMetadataRecord = {
  id: string
  regardingKey?: string
  regardingKind?: 'activity' | 'opportunity' | 'conversation' | 'other'
  summary?: string
  tags: string[]
  promptVersion?: string
  modelName?: string
  confidence?: number
  createdAt: string
}

export type OfflineUtterance = {
  id: string
  utterance: string
  locale: string
  createdAt: string
  synced: boolean
}
