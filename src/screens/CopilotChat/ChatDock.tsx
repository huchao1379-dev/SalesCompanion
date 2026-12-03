import { useState, type KeyboardEvent, type RefObject } from 'react'
import {
  IconChevronRight,
  IconKeyboard,
  IconMic,
  IconPlus,
  IconSendUp,
  IconStop,
} from '../../components/DashIcons'
import {
  ATTACH_ACCEPT,
  ATTACH_MAX_COUNT,
  CONTEXT_CHIPS,
  QUICK_CHIPS,
  type PendingAttachment,
} from './chatHelpers'

function AttachmentThumb({ url, name }: { url?: string; name: string }) {
  const [failed, setFailed] = useState(!url)
  if (failed || !url) {
    return (
      <span className="chat-dock__file-thumb is-fallback" aria-hidden>
        图
      </span>
    )
  }
  return (
    <img
      className="chat-dock__file-thumb"
      src={url}
      alt={name}
      onError={() => setFailed(true)}
    />
  )
}

type Props = {
  isEmpty: boolean
  busy: boolean
  generating: boolean
  canSend: boolean
  input: string
  composerMode: 'text' | 'voice'
  moreChipsOpen: boolean
  attachments: PendingAttachment[]
  speechSupported: boolean
  speechListening: boolean
  speechReady: boolean
  pendingSpeakText: string
  inputRef: RefObject<HTMLTextAreaElement | null>
  fileInputRef: RefObject<HTMLInputElement | null>
  onChip: (chip: { prompt: string }) => void
  onContextChip: (chip: (typeof CONTEXT_CHIPS)[number]) => void
  onRemoveAttachment: (id: string) => void
  onPickFiles: (files: FileList | null) => void
  onEnterVoiceMode: () => void
  onExitVoiceMode: () => void
  onToggleVoicePad: () => void
  onInputChange: (value: string) => void
  onComposerKeyDown: (e: KeyboardEvent<HTMLTextAreaElement>) => void
  onComposerFocus: () => void
  onSend: () => void
  onStopGeneration: () => void
}

export function ChatDock({
  isEmpty,
  busy,
  generating,
  canSend,
  input,
  composerMode,
  moreChipsOpen,
  attachments,
  speechSupported,
  speechListening,
  speechReady,
  pendingSpeakText,
  inputRef,
  fileInputRef,
  onChip,
  onContextChip,
  onRemoveAttachment,
  onPickFiles,
  onEnterVoiceMode,
  onExitVoiceMode,
  onToggleVoicePad,
  onInputChange,
  onComposerKeyDown,
  onComposerFocus,
  onSend,
  onStopGeneration,
}: Props) {
  const disabled = busy || generating

  return (
    <div className="chat-dock">
      {isEmpty ? (
        <div className="chat-dock__chips">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="chat-dock__chip"
              disabled={disabled}
              onClick={() => onChip(chip)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      ) : (
        <div className="chat-dock__chips chat-dock__chips--context">
          {CONTEXT_CHIPS.map((chip) => (
            <button
              key={chip.id}
              type="button"
              className={`chat-dock__chip chat-dock__chip--context${chip.id === 'more' && moreChipsOpen ? ' is-active' : ''}`}
              disabled={disabled}
              onClick={() => onContextChip(chip)}
            >
              <span>{chip.label}</span>
              {chip.id !== 'more' ? (
                <IconChevronRight className="chat-dock__chip-arrow" />
              ) : null}
            </button>
          ))}
        </div>
      )}

      {!isEmpty && moreChipsOpen ? (
        <div className="chat-dock__chips chat-dock__chips--more">
          {QUICK_CHIPS.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="chat-dock__chip"
              disabled={disabled}
              onClick={() => onChip(chip)}
            >
              {chip.label}
            </button>
          ))}
        </div>
      ) : null}

      {attachments.length > 0 ? (
        <div className="chat-dock__files" aria-label="待发送附件">
          {attachments.map((a) => (
            <span
              key={a.id}
              className={`chat-dock__file${a.kind === 'image' ? ' is-image' : ''}`}
            >
              {a.kind === 'image' ? (
                <AttachmentThumb url={a.previewUrl} name={a.name} />
              ) : null}
              <span className="chat-dock__file-name" title={`${a.name} · ${a.sizeLabel}`}>
                {a.name}
              </span>
              <button
                type="button"
                className="chat-dock__file-remove"
                aria-label={`移除 ${a.name}`}
                onClick={() => onRemoveAttachment(a.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        className="visually-hidden"
        accept={ATTACH_ACCEPT}
        multiple
        hidden
        onChange={(e) => onPickFiles(e.target.files)}
      />

      <form
        className={`chat-dock__composer${composerMode === 'voice' ? ' is-voice' : ''}`}
        onSubmit={(e) => {
          e.preventDefault()
          if (busy || generating || composerMode === 'voice') return
          onSend()
        }}
      >
        {composerMode === 'text' ? (
          <button
            type="button"
            className="chat-dock__mic"
            aria-label="切换到语音输入"
            title="语音输入"
            disabled={disabled}
            onClick={onEnterVoiceMode}
          >
            <IconMic />
          </button>
        ) : (
          <button
            type="button"
            className="chat-dock__mic is-keyboard"
            aria-label="切换键盘输入"
            title="切换键盘输入"
            onClick={onExitVoiceMode}
          >
            <IconKeyboard />
          </button>
        )}

        {composerMode === 'text' ? (
          <textarea
            ref={inputRef}
            value={input}
            placeholder={generating ? '正在生成回复…' : '问客户、记跟进、查商机...'}
            rows={1}
            inputMode="text"
            enterKeyHint="send"
            autoComplete="off"
            autoCorrect="on"
            autoCapitalize="sentences"
            onChange={(e) => onInputChange(e.target.value)}
            onKeyDown={onComposerKeyDown}
            onFocus={onComposerFocus}
            onClick={onComposerFocus}
            aria-label="问客户、记跟进、查商机，Enter 发送，Shift+Enter 换行"
          />
        ) : (
          <button
            type="button"
            className={`chat-dock__voice-pad${speechListening ? ' is-listening' : ''}${
              pendingSpeakText ? ' is-replay' : ''
            }`}
            aria-label={
              pendingSpeakText
                ? '点按播报回复'
                : speechListening
                  ? '点按结束录音'
                  : '点按说话'
            }
            aria-pressed={speechListening}
            disabled={disabled || (!speechSupported && !pendingSpeakText)}
            onClick={(event) => {
              event.preventDefault()
              onToggleVoicePad()
            }}
            onContextMenu={(event) => event.preventDefault()}
          >
            <span className="chat-dock__voice-bars" aria-hidden>
              <i />
              <i />
              <i />
              <i />
            </span>
            <span aria-hidden>
              {pendingSpeakText
                ? '点按播报回复'
                : speechListening
                  ? speechReady
                    ? '点按结束'
                    : '准备中…'
                  : '点按说话'}
            </span>
          </button>
        )}

        <button
          type="button"
          className={`chat-dock__attach${attachments.length ? ' is-active' : ''}`}
          aria-label="添加附件（图片将尝试识别，文本会读入内容）"
          title="可上传图片或文本；图片需服务端配置 VISION_MODEL 才能识图像素"
          disabled={disabled || attachments.length >= ATTACH_MAX_COUNT}
          onClick={() => fileInputRef.current?.click()}
        >
          <IconPlus />
        </button>

        {generating ? (
          <button
            type="button"
            className="chat-dock__send is-stop"
            aria-label="停止生成"
            title="停止生成"
            onClick={onStopGeneration}
          >
            <IconStop />
          </button>
        ) : (
          <button
            type="submit"
            className={`chat-dock__send${canSend ? ' is-ready' : ''}`}
            aria-label="发送"
            title="发送"
            disabled={!canSend}
          >
            <IconSendUp />
          </button>
        )}
      </form>

      {composerMode === 'voice' && !speechSupported ? (
        <p className="chat-dock__voice-status is-warn" role="status">
          当前浏览器不支持语音识别
        </p>
      ) : null}
    </div>
  )
}
