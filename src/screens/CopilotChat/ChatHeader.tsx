import type { RefObject } from 'react'
import type { LlmModelOption } from '../../api/client'
import type { ConversationSummary } from '../../data/conversationStore'
import {
  IconBack,
  IconCheck,
  IconChevronDown,
  IconEdit,
  IconMenu,
  IconPlus,
  IconSpark,
  IconTrash,
} from '../../components/DashIcons'
import { IconButton } from '../../components/IconButton'
import { BOT_NAME, formatConversationTime } from './chatHelpers'

type Props = {
  onBack?: () => void
  historyOpen: boolean
  historyPanelRef: RefObject<HTMLDivElement | null>
  conversationList: ConversationSummary[]
  onToggleHistory: () => void
  onNewConversation: () => void
  onSelectConversation: (conversationId: string) => void
  onDeleteConversation: (conversationId: string) => void
  llmModelId: string
  llmModelLabel: string
  llmModels: LlmModelOption[]
  modelMenuOpen: boolean
  modelSwitching: boolean
  modelPickerRef: RefObject<HTMLDivElement | null>
  canSwitchModel: boolean
  onToggleModelMenu: () => void
  onSelectLlmModel: (modelId: string) => void
}

export function ChatHeader({
  onBack,
  historyOpen,
  historyPanelRef,
  conversationList,
  onToggleHistory,
  onNewConversation,
  onSelectConversation,
  onDeleteConversation,
  llmModelId,
  llmModelLabel,
  llmModels,
  modelMenuOpen,
  modelSwitching,
  modelPickerRef,
  canSwitchModel,
  onToggleModelMenu,
  onSelectLlmModel,
}: Props) {
  return (
    <header className="chat-screen__top">
      {onBack ? (
        <IconButton
          className="chat-screen__back"
          squared
          aria-label="返回"
          onClick={onBack}
        >
          <IconBack />
        </IconButton>
      ) : (
        <IconButton
          className={`chat-screen__back chat-screen__menu${historyOpen ? ' is-open' : ''}`}
          squared
          variant="ghost"
          aria-label={historyOpen ? '收起对话列表' : '打开菜单'}
          aria-expanded={historyOpen}
          title={historyOpen ? '收起对话列表' : '对话列表'}
          onClick={onToggleHistory}
        >
          <IconMenu />
        </IconButton>
      )}
      <div className="chat-screen__brand">
        <span className="chat-screen__brand-icon" aria-hidden>
          <IconSpark />
        </span>
        <div className="chat-screen__brand-copy">
          <h1>{BOT_NAME}</h1>
          <div className="chat-screen__model-picker" ref={modelPickerRef}>
            <button
              type="button"
              className={`chat-screen__model-btn${modelMenuOpen ? ' is-open' : ''}`}
              aria-label={`当前模型 ${llmModelLabel}，点击切换`}
              aria-haspopup="menu"
              aria-expanded={modelMenuOpen}
              disabled={!canSwitchModel || modelSwitching}
              title={canSwitchModel ? '切换模型' : llmModelLabel}
              onClick={() => {
                if (!canSwitchModel || modelSwitching) return
                onToggleModelMenu()
              }}
            >
              <span className="chat-screen__model-name">{llmModelLabel}</span>
              {canSwitchModel ? (
                <IconChevronDown className="chat-screen__model-chevron" />
              ) : null}
            </button>
            {modelMenuOpen && llmModels.length > 0 ? (
              <div className="chat-screen__model-menu" role="menu" aria-label="选择模型">
                {llmModels.map((option) => {
                  const selected = option.id === llmModelId
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="menuitemradio"
                      aria-checked={selected}
                      className={selected ? 'is-active' : undefined}
                      disabled={modelSwitching}
                      onClick={() => {
                        onSelectLlmModel(option.id)
                      }}
                    >
                      <span>{option.label}</span>
                      {selected ? <IconCheck className="chat-screen__model-check" /> : null}
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
        </div>
      </div>
      <div className="chat-screen__actions">
        <IconButton
          className="chat-screen__action-btn"
          squared
          variant="ghost"
          aria-label="新建对话"
          title="新建对话"
          onClick={onNewConversation}
        >
          <IconEdit />
        </IconButton>
        {onBack ? (
          <IconButton
            className={`chat-screen__action-btn chat-screen__history-toggle${historyOpen ? ' is-open' : ''}`}
            squared
            variant="ghost"
            aria-label={historyOpen ? '收起对话列表' : '展开对话列表'}
            aria-expanded={historyOpen}
            title={historyOpen ? '收起对话列表' : '对话列表'}
            onClick={onToggleHistory}
          >
            <IconMenu />
          </IconButton>
        ) : null}
      </div>
      {historyOpen ? (
        <div className="chat-history-panel" ref={historyPanelRef} role="listbox" aria-label="对话列表">
          <div className="chat-history-panel__head">
            <strong>对话列表</strong>
            <span>{conversationList.length} 条</span>
          </div>
          {conversationList.length === 0 ? (
            <p className="chat-history-panel__empty">还没有历史对话</p>
          ) : (
            <ul className="chat-history-panel__list">
              {conversationList.map((item) => (
                <li key={item.conversationId}>
                  <button
                    type="button"
                    className={`chat-history-panel__item${item.active ? ' is-active' : ''}`}
                    role="option"
                    aria-selected={item.active}
                    onClick={() => onSelectConversation(item.conversationId)}
                  >
                    <span className="chat-history-panel__title">{item.title}</span>
                    <span className="chat-history-panel__meta">
                      <span>{formatConversationTime(item.updatedAt)}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    className="chat-history-panel__delete"
                    aria-label={`删除对话：${item.title}`}
                    title="删除"
                    onClick={(event) => {
                      event.stopPropagation()
                      onDeleteConversation(item.conversationId)
                    }}
                  >
                    <IconTrash />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            className="chat-history-panel__new"
            onClick={onNewConversation}
          >
            <IconPlus />
            新建对话
          </button>
        </div>
      ) : null}
    </header>
  )
}
