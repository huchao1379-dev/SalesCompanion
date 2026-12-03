import { useEffect, useState } from 'react'

type Props = {
  message: string
  onClose: () => void
  /** Auto-dismiss duration; drives the countdown bar. */
  durationMs?: number
}

export function ChatNotice({ message, onClose, durationMs = 5000 }: Props) {
  const [remainingMs, setRemainingMs] = useState(durationMs)
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000))
  const progress = Math.max(0, Math.min(1, remainingMs / durationMs))

  useEffect(() => {
    setRemainingMs(durationMs)
    const started = Date.now()
    const id = window.setInterval(() => {
      const left = Math.max(0, durationMs - (Date.now() - started))
      setRemainingMs(left)
      if (left <= 0) window.clearInterval(id)
    }, 100)
    return () => window.clearInterval(id)
  }, [message, durationMs])

  return (
    <div className="chat-notice" role="status" aria-live="polite">
      <div className="chat-notice__body">
        <div className="chat-notice__row">
          <span className="chat-notice__text">{message}</span>
          <span className="chat-notice__timer" aria-label={`${seconds} 秒后关闭`}>
            {seconds}s
          </span>
        </div>
        <div className="chat-notice__rail" aria-hidden>
          <div
            className="chat-notice__countdown"
            style={{ transform: `scaleX(${progress})` }}
          >
            <span className="chat-notice__countdown-shine" />
          </div>
        </div>
      </div>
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
