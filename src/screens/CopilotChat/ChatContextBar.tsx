import type { RefObject } from 'react'
import type { AccountProfile } from '../../agents/types'
import {
  IconBuilding,
  IconCheck,
  IconChevronRight,
  IconNotes,
} from '../../components/DashIcons'

type Props = {
  accountName: string
  accountKey?: string
  open: boolean
  loading: boolean
  options: AccountProfile[]
  pickerRef: RefObject<HTMLDivElement | null>
  onToggle: () => void
  onSelect: (account: AccountProfile) => void
}

export function ChatContextBar({
  accountName,
  accountKey,
  open,
  loading,
  options,
  pickerRef,
  onToggle,
  onSelect,
}: Props) {
  return (
    <div className="chat-context-bar" ref={pickerRef}>
      <div className="chat-context-bar__inner">
        <span className="chat-context-bar__icon" aria-hidden>
          <IconNotes />
        </span>
        <span className="chat-context-bar__label">当前客户</span>
        <strong className="chat-context-bar__name">{accountName}</strong>
        <button
          type="button"
          className={`chat-context-bar__switch${open ? ' is-open' : ''}`}
          aria-label="切换当前客户"
          aria-haspopup="listbox"
          aria-expanded={open}
          title="切换客户"
          onClick={onToggle}
        >
          切换
          <IconChevronRight className="chat-context-bar__switch-icon" />
        </button>
      </div>
      {open ? (
        <ul className="chat-context-bar__menu" role="listbox" aria-label="选择客户">
          {loading && options.length === 0 ? (
            <li className="chat-context-bar__menu-empty">正在加载客户…</li>
          ) : null}
          {!loading && options.length === 0 ? (
            <li className="chat-context-bar__menu-empty">暂无客户可切换</li>
          ) : null}
          {options.map((account) => {
            const selected =
              account.accountRef === accountKey || account.accountName === accountName
            return (
              <li key={account.accountRef} role="option" aria-selected={selected}>
                <button
                  type="button"
                  className={`chat-context-bar__option${selected ? ' is-selected' : ''}`}
                  onClick={() => onSelect(account)}
                >
                  <span className="chat-context-bar__option-icon" aria-hidden>
                    <IconBuilding />
                  </span>
                  <span className="chat-context-bar__option-body">
                    <strong>{account.accountName}</strong>
                    <span>
                      信用 {account.creditRating}
                      {account.visitCount30d != null
                        ? ` · 近 30 天 ${account.visitCount30d} 次`
                        : ''}
                    </span>
                  </span>
                  {selected ? <IconCheck className="chat-context-bar__option-check" /> : null}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}
