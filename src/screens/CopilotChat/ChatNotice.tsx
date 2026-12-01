type Props = {
  message: string
  onClose: () => void
}

export function ChatNotice({ message, onClose }: Props) {
  return (
    <div className="chat-notice" role="status" aria-live="polite">
      <span className="chat-notice__text">{message}</span>
      <button
        type="button"
        className="chat-notice__close"
        aria-label="关闭提示"
        onClick={onClose}
      >
        ×
      </button>
    </div>
  )
}
