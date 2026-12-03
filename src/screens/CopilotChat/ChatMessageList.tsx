import { Fragment, useMemo, type RefObject } from 'react'
import type {
  AgentMessage,
  DraftPayload,
  EmailDraftFields,
  MessageUiBlock,
  WorkflowRun,
  WorkflowStep,
} from '../../agents/types'
import { AiSummaryContent } from '../../components/AiSummaryContent'
import '../../components/AiSummaryModal.css'
import { DraftCard } from '../../components/DraftCard'
import {
  MessageUiCard,
  type MessageUiModelSwitchProps,
} from '../../components/MessageUiCard'
import { SourceChips } from '../../components/SourceChips'
import {
  isWorkflowComplete,
  WorkflowRunCard,
} from '../../components/workflow/WorkflowRunCard'
import { IconCheck, IconSpark } from '../../components/DashIcons'
import {
  BOT_NAME,
  CONTEXT_CHIPS,
  completionStatusLabel,
  failureLabel,
  formatTimeSeparator,
  isAssistantTurnEnd,
  isAssistantTurnStart,
  messageAgentName,
  resolveWorkflowAnchorMessageId,
  shouldRenderRichAssistantContent,
  shouldShowTimeSeparator,
} from './chatHelpers'

type Props = {
  messages: AgentMessage[]
  isEmpty: boolean
  accountKey?: string
  busy: boolean
  generating: boolean
  workflowBusy: boolean
  activeWorkflow: WorkflowRun | null
  workflowAnchorMessageId?: string | null
  visibleDrafts: DraftPayload[]
  sentEmailMessageIds: Set<string>
  draftsStartRef: RefObject<HTMLDivElement | null>
  workflowStartRef: RefObject<HTMLDivElement | null>
  onOpenAccount?: (accountKey: string) => void
  onOpenOpportunity?: () => void
  onCreateFollowupTask?: (ui: MessageUiBlock) => void
  onOpenEmailDraft: (messageId: string, draft: EmailDraftFields) => void
  onSendExample: (text: string) => void
  onRetryMessage: (m: AgentMessage) => void
  onFocusComposerWithPrompt: (text: string) => void
  /** Mirror dock context chips inside rich CRM replies. */
  onContextChip?: (chip: (typeof CONTEXT_CHIPS)[number]) => void
  onPersistWorkflow: (next: WorkflowRun) => void
  onConfirmWorkflowStep: (step: WorkflowStep, payload: unknown) => Promise<void>
  onSkipWorkflowStep: (step: WorkflowStep, reason?: string) => Promise<void>
  onRetryWorkflowStep: (step: WorkflowStep) => Promise<void>
  onEditCompletedWorkflowStep: (step: WorkflowStep, payload: unknown) => Promise<void>
  onUpdateDraft: (next: DraftPayload) => void
  onConfirmDraft: (draft: DraftPayload) => void
  onDiscardDraft: (draft: DraftPayload) => void
  onRetryDraft: (draft: DraftPayload) => void
  modelSwitch?: MessageUiModelSwitchProps
}

export function ChatMessageList({
  messages,
  isEmpty,
  accountKey,
  busy,
  generating,
  workflowBusy,
  activeWorkflow,
  workflowAnchorMessageId,
  visibleDrafts,
  sentEmailMessageIds,
  draftsStartRef,
  workflowStartRef,
  onOpenAccount,
  onOpenOpportunity,
  onCreateFollowupTask,
  onOpenEmailDraft,
  onSendExample,
  onRetryMessage,
  onFocusComposerWithPrompt,
  onContextChip,
  onPersistWorkflow,
  onConfirmWorkflowStep,
  onSkipWorkflowStep,
  onRetryWorkflowStep,
  onEditCompletedWorkflowStep,
  onUpdateDraft,
  onConfirmDraft,
  onDiscardDraft,
  onRetryDraft,
  modelSwitch,
}: Props) {
  const blocked = busy || generating || workflowBusy
  const workflowAnchorIndex = useMemo(() => {
    if (!activeWorkflow) return -1
    const anchorId = resolveWorkflowAnchorMessageId(messages, workflowAnchorMessageId)
    if (!anchorId) return -1
    return messages.findIndex((message) => message.id === anchorId)
  }, [activeWorkflow, messages, workflowAnchorMessageId])

  return (
    <div className="chat-screen__feed">
      {!isEmpty ? (
        <div className="chat__thread" role="log" aria-relevant="additions">
          {messages.map((m, index) => {
            const isUser = m.role === 'user'
            const showSeparator = shouldShowTimeSeparator(messages, index)
            const pending = m.deliveryStatus === 'pending'
            const stopped = m.deliveryStatus === 'stopped'
            const errored = m.deliveryStatus === 'error'
            const turnStart = !isUser && isAssistantTurnStart(messages, index)
            const turnEnd = !isUser && isAssistantTurnEnd(messages, index)
            const uiRendersCard = Boolean(
              m.ui &&
                (m.ui.body?.trim() ||
                  m.ui.sections?.some((s) => s.bullets?.length) ||
                  m.ui.metrics?.length ||
                  m.ui.items?.length ||
                  m.ui.facts?.length ||
                  m.ui.followUps?.length ||
                  m.ui.examples?.length ||
                  m.ui.emailDraft ||
                  m.ui.question ||
                  m.ui.type === 'account_pulse' ||
                  m.ui.type === 'opportunity_list' ||
                  m.ui.type === 'order_status' ||
                  m.ui.type === 'capture_result' ||
                  m.ui.type === 'review' ||
                  m.ui.type === 'clarify'),
            )
            const hasUiCard = Boolean(!isUser && !pending && !errored && uiRendersCard)
            /** Answer already lives inside the UI card — avoid duplicate prose above it. */
            const contentInUi = Boolean(hasUiCard && m.ui?.body?.trim())
            let turnHasUiCard = hasUiCard
            if (!isUser && !turnHasUiCard) {
              for (let i = index - 1; i >= 0; i--) {
                if (messages[i]?.role === 'user') break
                if (messages[i]?.ui) {
                  turnHasUiCard = true
                  break
                }
              }
              if (!turnHasUiCard) {
                for (let i = index + 1; i < messages.length; i++) {
                  if (messages[i]?.role === 'user') break
                  if (messages[i]?.ui) {
                    turnHasUiCard = true
                    break
                  }
                }
              }
            }
            const uiHasAccountAction = Boolean(
              m.ui?.actions?.some((a) => a.id === 'open_account') ||
                m.ui?.type === 'account_pulse',
            )
            const isModelIdentityReply = /底层聊天模型|当前未配置聊天模型/.test(m.content || '')
            const showAccountLink =
              Boolean(accountKey && onOpenAccount) &&
              !isUser &&
              turnEnd &&
              !pending &&
              !errored &&
              !uiHasAccountAction &&
              !isModelIdentityReply
            const statusLabel = (() => {
              if (isUser || pending || !turnStart) return null
              const own = completionStatusLabel(m)
              if (own) return own
              for (let i = index + 1; i < messages.length; i++) {
                const next = messages[i]
                if (!next || next.role === 'user') break
                const label = completionStatusLabel(next)
                if (label) return label
              }
              return null
            })()
            const realSources = (m.sources || []).filter(
              (s) => s.ref !== 'none' && s.label !== '无来源',
            )
            const showSourceRow =
              !isUser &&
              !pending &&
              !errored &&
              realSources.length > 0 &&
              !hasUiCard &&
              !turnHasUiCard
            const flatAssistant = !isUser && !pending && !errored && !stopped
            const showWorkflowAfterMessage =
              Boolean(activeWorkflow) && index === workflowAnchorIndex

            return (
              <Fragment key={m.id}>
                {showSeparator ? (
                  <time className="chat-time-sep" dateTime={m.createdAt}>
                    {formatTimeSeparator(m.createdAt)}
                  </time>
                ) : null}
                <div
                  className={`chat-row chat-row--${isUser ? 'user' : 'assistant'}${turnStart ? ' is-turn-start' : ''}${turnEnd ? ' is-turn-end' : ''}`}
                >
                  {turnStart ? (
                    <div className="chat-row__identity">
                      <span className="chat-row__avatar" aria-hidden>
                        <IconSpark />
                      </span>
                      <div className="chat-row__identity-copy">
                        <span className="chat-row__bot-name">{messageAgentName(m)}</span>
                        {m.agent_id &&
                        m.agent_id !== 'Orchestrator' &&
                        m.agent_id !== messageAgentName(m) ? (
                          <span className="chat-row__agent-id">{m.agent_id}</span>
                        ) : null}
                      </div>
                      {pending ? (
                        <span className="chat-row__live" aria-live="polite">
                          正在处理
                        </span>
                      ) : statusLabel ? (
                        <span
                          className={`chat-row__status${errored ? ' is-error' : ''}${stopped ? ' is-stopped' : ''}`}
                        >
                          {!errored && !stopped ? (
                            <IconCheck className="chat-row__status-icon" />
                          ) : null}
                          {statusLabel}
                        </span>
                      ) : null}
                    </div>
                  ) : null}

                  <article
                    className={[
                      'chat-bubble',
                      `chat-bubble--${isUser ? 'user' : 'assistant'}`,
                      flatAssistant ? 'is-flat' : '',
                      hasUiCard ? 'has-ui' : '',
                      pending ? 'is-pending' : '',
                      stopped ? 'is-stopped' : '',
                      errored ? 'is-error' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                  >
                    {pending ? (
                      <div className="chat-progress" role="status">
                        <span className="chat-progress__dot" aria-hidden />
                        <span>{m.progressLabel || '正在处理'}</span>
                      </div>
                    ) : null}

                    {isUser && m.attachments?.length ? (
                      <div className="chat-bubble__attachments" aria-label="附件">
                        {m.attachments.map((att, idx) =>
                          att.kind === 'image' && att.previewUrl ? (
                            // Avoid <a href="data:..."> — mobile Safari often refuses huge data: hrefs.
                            <figure
                              key={`${att.name}-${idx}`}
                              className="chat-bubble__attach-image"
                              title={att.name}
                            >
                              <img
                                src={att.previewUrl}
                                alt={att.name}
                                loading="lazy"
                                decoding="async"
                              />
                            </figure>
                          ) : (
                            <span
                              key={`${att.name}-${idx}`}
                              className="chat-bubble__attach-file"
                              title={att.sizeLabel ? `${att.name} · ${att.sizeLabel}` : att.name}
                            >
                              {att.name}
                            </span>
                          ),
                        )}
                      </div>
                    ) : null}

                    {m.content && !contentInUi ? (
                      !isUser &&
                      !errored &&
                      !pending &&
                      shouldRenderRichAssistantContent(m.content) ? (
                        <div
                          className={`chat-bubble__rich${hasUiCard ? ' is-with-ui' : ''}`}
                        >
                          <AiSummaryContent
                            text={m.content}
                            actions={
                              turnEnd && onContextChip
                                ? CONTEXT_CHIPS.filter((chip) => chip.id !== 'more').map(
                                    (chip) => ({
                                      id: chip.id,
                                      label: chip.label,
                                      onClick: () => onContextChip(chip),
                                    }),
                                  )
                                : undefined
                            }
                          />
                        </div>
                      ) : (
                        <p
                          className={`chat-bubble__text${errored ? ' is-error-text' : ''}${hasUiCard ? ' is-with-ui' : ''}${isUser && m.attachments?.length ? ' has-attachments' : ''}`}
                        >
                          {m.content}
                        </p>
                      )
                    ) : null}

                    {hasUiCard && m.ui ? (
                      <MessageUiCard
                        ui={m.ui}
                        emailSent={sentEmailMessageIds.has(m.id)}
                        onOpenAccount={onOpenAccount}
                        onOpenOpportunity={onOpenOpportunity}
                        onCreateFollowupTask={onCreateFollowupTask}
                        onOpenEmailDraft={(draft) => onOpenEmailDraft(m.id, draft)}
                        onSendExample={onSendExample}
                        modelSwitch={
                          m.ui.title === '当前模型' ? modelSwitch : undefined
                        }
                      />
                    ) : null}

                    {stopped ? (
                      <p className="chat-bubble__stopped" role="status">
                        已停止生成
                      </p>
                    ) : null}

                    {errored ? (
                      <div className="chat-bubble__error-actions">
                        <span className="chat-bubble__error-kind">
                          {failureLabel(m.failureKind)}
                        </span>
                        <button
                          type="button"
                          className="chat-bubble__retry"
                          onClick={() => onRetryMessage(m)}
                          disabled={busy || generating || !m.retryUtterance}
                        >
                          重试
                        </button>
                        {m.failureKind === 'query' || m.failureKind === 'unknown' ? (
                          <button
                            type="button"
                            className="chat-bubble__retry is-secondary"
                            onClick={() => {
                              onFocusComposerWithPrompt('换个说法：请说明客户名称和我想查的内容')
                            }}
                          >
                            换种说法
                          </button>
                        ) : null}
                        {accountKey && onOpenAccount ? (
                          <button
                            type="button"
                            className="chat-bubble__retry is-secondary"
                            onClick={() => onOpenAccount(accountKey)}
                          >
                            去客户画像
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {showAccountLink && accountKey ? (
                      <div className="chat-bubble__meta">
                        <button
                          type="button"
                          className="chat-action-link"
                          onClick={() => onOpenAccount?.(accountKey)}
                        >
                          查看客户画像
                        </button>
                      </div>
                    ) : null}
                  </article>

                  {showSourceRow ? (
                    <div className="chat-row__footer">
                      <div className="chat-row__sources" aria-label="信息来源">
                        <SourceChips sources={realSources} />
                      </div>
                    </div>
                  ) : null}
                </div>

                {showWorkflowAfterMessage && activeWorkflow ? (
                  isWorkflowComplete(activeWorkflow) ? (
                    <div className="chat-row chat-row--assistant is-turn-start is-turn-end chat-row--workflow-done">
                      <div ref={workflowStartRef} className="chat-drafts__anchor" aria-hidden />
                      <div className="chat-row__identity">
                        <span className="chat-row__avatar" aria-hidden>
                          <IconSpark />
                        </span>
                        <div className="chat-row__identity-copy">
                          <span className="chat-row__bot-name">{BOT_NAME}</span>
                        </div>
                        <span className="chat-row__status">
                          <IconCheck className="chat-row__status-icon" />
                          已完成
                        </span>
                      </div>
                      <WorkflowRunCard
                        workflow={activeWorkflow}
                        busy={blocked}
                        onChange={onPersistWorkflow}
                        onConfirmStep={onConfirmWorkflowStep}
                        onSkipStep={onSkipWorkflowStep}
                        onRetryStep={onRetryWorkflowStep}
                        onEditCompletedStep={onEditCompletedWorkflowStep}
                      />
                    </div>
                  ) : (
                    <section className="chat-drafts chat-drafts--inline" aria-label="拜访跟进流程">
                      <div ref={workflowStartRef} className="chat-drafts__anchor" aria-hidden />
                      <WorkflowRunCard
                        workflow={activeWorkflow}
                        busy={blocked}
                        onChange={onPersistWorkflow}
                        onConfirmStep={onConfirmWorkflowStep}
                        onSkipStep={onSkipWorkflowStep}
                        onRetryStep={onRetryWorkflowStep}
                        onEditCompletedStep={onEditCompletedWorkflowStep}
                      />
                    </section>
                  )
                ) : null}
              </Fragment>
            )
          })}
        </div>
      ) : null}

      {/* Fallback only when the owning visit bubble is missing from history. */}
      {activeWorkflow && workflowAnchorIndex < 0 ? (
        isWorkflowComplete(activeWorkflow) ? (
          <div className="chat-row chat-row--assistant is-turn-start is-turn-end chat-row--workflow-done">
            <div ref={workflowStartRef} className="chat-drafts__anchor" aria-hidden />
            <div className="chat-row__identity">
              <span className="chat-row__avatar" aria-hidden>
                <IconSpark />
              </span>
              <div className="chat-row__identity-copy">
                <span className="chat-row__bot-name">{BOT_NAME}</span>
              </div>
              <span className="chat-row__status">
                <IconCheck className="chat-row__status-icon" />
                已完成
              </span>
            </div>
            <WorkflowRunCard
              workflow={activeWorkflow}
              busy={blocked}
              onChange={onPersistWorkflow}
              onConfirmStep={onConfirmWorkflowStep}
              onSkipStep={onSkipWorkflowStep}
              onRetryStep={onRetryWorkflowStep}
              onEditCompletedStep={onEditCompletedWorkflowStep}
            />
          </div>
        ) : (
          <section className="chat-drafts" aria-label="拜访跟进流程">
            <div ref={workflowStartRef} className="chat-drafts__anchor" aria-hidden />
            <WorkflowRunCard
              workflow={activeWorkflow}
              busy={blocked}
              onChange={onPersistWorkflow}
              onConfirmStep={onConfirmWorkflowStep}
              onSkipStep={onSkipWorkflowStep}
              onRetryStep={onRetryWorkflowStep}
              onEditCompletedStep={onEditCompletedWorkflowStep}
            />
          </section>
        )
      ) : null}

      {visibleDrafts.length > 0 ? (
        <section className="chat-drafts" aria-label="本轮草稿">
          <div ref={draftsStartRef} className="chat-drafts__anchor" aria-hidden />
          <div className="chat-drafts__head">
            <strong>本轮草稿</strong>
            {visibleDrafts.some((d) => d.kind === 'opportunity') && onOpenOpportunity ? (
              <button type="button" className="chat-action-link" onClick={onOpenOpportunity}>
                打开商机屏
                <span aria-hidden>→</span>
              </button>
            ) : null}
          </div>
          <div className="chat-drafts__list">
            {visibleDrafts.map((d) => (
              <DraftCard
                key={d.idempotencyKey}
                draft={d}
                busy={blocked}
                onChange={onUpdateDraft}
                onConfirm={onConfirmDraft}
                onDiscard={onDiscardDraft}
                onRetry={onRetryDraft}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}
