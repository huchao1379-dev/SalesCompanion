import { HELP_ITEMS } from './chatHelpers'

export function ChatEmpty() {
  return (
    <div className="chat-empty">
      <div className="chat-empty__help">
        <h2>我可以帮你</h2>
        <ol>
          {HELP_ITEMS.map((item, index) => (
            <li key={item}>
              <span className="chat-empty__num" aria-hidden>
                {index + 1}
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ol>
      </div>
      <p className="chat-empty__hint">点快捷入口开始，或直接输入 / 语音提问。</p>
    </div>
  )
}
