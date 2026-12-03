import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import type { LlmModelOption } from '../api/client'
import { IconCheck, IconChevronDown } from './DashIcons'
import './ModelSwitcher.css'

export type ModelSwitcherOption = LlmModelOption & {
  provider?: 'deepseek' | 'openai' | 'zhipu'
  tag?: string
}

type ProviderId = 'zhipu' | 'deepseek' | 'openai' | 'other'

type ProviderGroup = {
  id: ProviderId
  label: string
  options: Array<ModelSwitcherOption & { tag: string; displayName: string }>
}

const PROVIDER_ORDER: ProviderId[] = ['zhipu', 'deepseek', 'openai', 'other']
const PROVIDER_LABEL: Record<ProviderId, string> = {
  zhipu: '智谱',
  deepseek: 'DeepSeek',
  openai: 'OpenAI',
  other: '其他',
}
const RECENT_KEY = 'salescompanion.llm.recent'
const RECENT_MAX = 3
const SEARCH_THRESHOLD = 8
const MOBILE_MQ = '(max-width: 640px)'

function resolveProvider(option: ModelSwitcherOption): ProviderId {
  if (option.provider === 'zhipu' || option.provider === 'deepseek' || option.provider === 'openai') {
    return option.provider
  }
  const blob = `${option.id} ${option.label}`.toLowerCase()
  if (/glm|zhipu|智谱|bigmodel/.test(blob)) return 'zhipu'
  if (/deepseek/.test(blob)) return 'deepseek'
  if (/gpt|openai|luna/.test(blob)) return 'openai'
  return 'other'
}

function displayName(option: ModelSwitcherOption): string {
  return (
    option.label
      .replace(/\s*[·•]\s*(智谱|DeepSeek|OpenAI)\s*$/i, '')
      .replace(/\s*\((?:智谱|DeepSeek|OpenAI)\)\s*$/i, '')
      .trim() || option.id
  )
}

function resolveTag(option: ModelSwitcherOption): string {
  if (option.tag?.trim()) return option.tag.trim()
  const blob = `${option.id} ${option.label}`.toLowerCase()
  if (/flash|mini|turbo|air(?!x)/i.test(blob)) return '极速'
  if (/reasoner|thinking|luna|o1|推理/.test(blob)) return '推理'
  if (/plus|pro|4o(?!-mini)|旗舰/.test(blob)) return '旗舰'
  return '通用'
}

function readRecentIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string').slice(0, RECENT_MAX)
  } catch {
    return []
  }
}

function writeRecentId(modelId: string) {
  const next = [modelId, ...readRecentIds().filter((id) => id !== modelId)].slice(0, RECENT_MAX)
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next))
  } catch {
    /* ignore quota */
  }
}

function buildGroups(options: ModelSwitcherOption[]): ProviderGroup[] {
  const buckets = new Map<ProviderId, ProviderGroup['options']>()
  for (const option of options) {
    const provider = resolveProvider(option)
    const list = buckets.get(provider) || []
    list.push({
      ...option,
      tag: resolveTag(option),
      displayName: displayName(option),
    })
    buckets.set(provider, list)
  }
  return PROVIDER_ORDER.flatMap((id) => {
    const list = buckets.get(id)
    if (!list?.length) return []
    return [{ id, label: PROVIDER_LABEL[id], options: list }]
  })
}

function useMobileSheet() {
  const [mobile, setMobile] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(MOBILE_MQ).matches : false,
  )
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_MQ)
    const sync = () => setMobile(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  return mobile
}

type Props = {
  modelId: string
  modelLabel: string
  models: ModelSwitcherOption[]
  open: boolean
  switching?: boolean
  disabled?: boolean
  pickerRef?: RefObject<HTMLDivElement | null>
  onToggle: () => void
  onSelect: (modelId: string) => void
  /** Compact trigger for chat header; default true. */
  compact?: boolean
  className?: string
}

export function ModelSwitcher({
  modelId,
  modelLabel,
  models,
  open,
  switching = false,
  disabled = false,
  pickerRef,
  onToggle,
  onSelect,
  compact = true,
  className,
}: Props) {
  const [query, setQuery] = useState('')
  const [recentIds, setRecentIds] = useState<string[]>([])
  const searchRef = useRef<HTMLInputElement>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const mobileSheet = useMobileSheet()
  const canSwitch = !disabled && models.length > 1
  const groups = useMemo(() => buildGroups(models), [models])
  const normalizedQuery = query.trim().toLowerCase()

  const filteredGroups = useMemo(() => {
    if (!normalizedQuery) return groups
    return groups
      .map((group) => ({
        ...group,
        options: group.options.filter((option) => {
          const hay = `${option.displayName} ${option.id} ${option.tag} ${group.label}`.toLowerCase()
          return hay.includes(normalizedQuery)
        }),
      }))
      .filter((group) => group.options.length > 0)
  }, [groups, normalizedQuery])

  const recentOptions = useMemo(() => {
    if (normalizedQuery || recentIds.length === 0) return []
    const byId = new Map(models.map((item) => [item.id, item]))
    return recentIds
      .map((id) => byId.get(id))
      .filter((item): item is ModelSwitcherOption => Boolean(item))
      .filter((item) => item.id !== modelId)
      .slice(0, RECENT_MAX)
      .map((option) => ({
        ...option,
        tag: resolveTag(option),
        displayName: displayName(option),
      }))
  }, [models, modelId, normalizedQuery, recentIds])

  useEffect(() => {
    if (!open) {
      setQuery('')
      return
    }
    setRecentIds(readRecentIds())
    if (models.length >= SEARCH_THRESHOLD) {
      const timer = window.setTimeout(() => searchRef.current?.focus(), 40)
      return () => window.clearTimeout(timer)
    }
  }, [open, models.length])

  // Portaled mobile sheet sits outside pickerRef — dismiss on outside tap / Esc.
  useEffect(() => {
    if (!open || !mobileSheet) return
    function onPointerDown(event: MouseEvent | TouchEvent) {
      const target = event.target as Node | null
      if (!target) return
      const el = target as Element
      // Scrim / menu handle their own close; ignore the whole portal.
      if (typeof el.closest === 'function' && el.closest('.model-switcher__portal')) return
      if (pickerRef?.current?.contains(target)) return
      onToggle()
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') onToggle()
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('touchstart', onPointerDown, { passive: true })
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('touchstart', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open, mobileSheet, onToggle, pickerRef])

  function handleSelect(id: string) {
    if (!id || id === modelId || switching) return
    writeRecentId(id)
    setRecentIds(readRecentIds())
    onSelect(id)
  }

  const showSearch = models.length >= SEARCH_THRESHOLD
  const rootClass = [
    'model-switcher',
    compact ? 'is-compact' : 'is-panel',
    open ? 'is-open' : '',
    className || '',
  ]
    .filter(Boolean)
    .join(' ')

  const menu = open && models.length > 0 ? (
    <div
      ref={menuRef}
      className={`model-switcher__menu${mobileSheet ? ' is-sheet' : ''}`}
      role="menu"
      aria-label="选择模型"
    >
      {showSearch ? (
        <div className="model-switcher__search">
          <input
            ref={searchRef}
            type="search"
            value={query}
            placeholder="搜索模型或厂商"
            aria-label="搜索模型"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Escape') onToggle()
            }}
          />
        </div>
      ) : null}

      <div className="model-switcher__scroll">
        {recentOptions.length > 0 ? (
          <section className="model-switcher__group" aria-label="最近使用">
            <p className="model-switcher__group-title">最近使用</p>
            <ul className="model-switcher__list">
              {recentOptions.map((option) => (
                <li key={`recent-${option.id}`}>
                  <ModelOptionButton
                    option={option}
                    selected={option.id === modelId}
                    switching={switching}
                    onSelect={handleSelect}
                  />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {filteredGroups.length === 0 ? (
          <p className="model-switcher__empty">没有匹配的模型</p>
        ) : (
          filteredGroups.map((group) => (
            <section key={group.id} className="model-switcher__group" aria-label={group.label}>
              <p className="model-switcher__group-title">{group.label}</p>
              <ul className="model-switcher__list">
                {group.options.map((option) => (
                  <li key={option.id}>
                    <ModelOptionButton
                      option={option}
                      selected={option.id === modelId}
                      switching={switching}
                      onSelect={handleSelect}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  ) : null

  const portalHost =
    typeof document !== 'undefined'
      ? document.querySelector('.app-shell') || document.body
      : null

  const sheet =
    menu && mobileSheet && portalHost
      ? createPortal(
          <div className="model-switcher__portal" role="presentation">
            <button
              type="button"
              className="model-switcher__scrim"
              aria-label="关闭模型列表"
              onClick={onToggle}
            />
            {menu}
          </div>,
          portalHost,
        )
      : menu

  return (
    <div className={rootClass} ref={pickerRef}>
      <button
        type="button"
        className={`model-switcher__trigger${open ? ' is-open' : ''}`}
        aria-label={`当前模型 ${modelLabel}，点击切换`}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!canSwitch || switching}
        title={canSwitch ? '切换模型' : modelLabel}
        onClick={() => {
          if (!canSwitch || switching) return
          onToggle()
        }}
      >
        <span className="model-switcher__trigger-name">
          {compact ? modelLabel : '切换模型'}
        </span>
        {canSwitch ? <IconChevronDown className="model-switcher__chevron" /> : null}
      </button>

      {sheet}
    </div>
  )
}

function ModelOptionButton({
  option,
  selected,
  switching,
  onSelect,
}: {
  option: ModelSwitcherOption & { tag: string; displayName: string }
  selected: boolean
  switching: boolean
  onSelect: (id: string) => void
}) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      className={`model-switcher__option${selected ? ' is-active' : ''}`}
      disabled={switching}
      onClick={() => onSelect(option.id)}
    >
      <span className="model-switcher__option-copy">
        <span className="model-switcher__option-name">{option.displayName}</span>
        <span className="model-switcher__option-meta">
          <span className="model-switcher__tag">{option.tag}</span>
          <span className="model-switcher__option-id">{option.id}</span>
        </span>
      </span>
      {selected ? <IconCheck className="model-switcher__check" /> : null}
    </button>
  )
}
