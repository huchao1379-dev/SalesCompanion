/**
 * Shared post-processing for activity / opportunity AI insight copy.
 * Keeps LLM + heuristic output scannable on a phone in ~10 seconds.
 */

const VAGUE_TITLE =
  /^(持续关注|加强关系|积极跟进|保持沟通|及时跟进|密切关注|跟进客户|推进商机|继续跟进)/

const FLUFF_PHRASES = [
  /综合来看[，,]\s*/g,
  /总的来说[，,]\s*/g,
  /需要指出的是[，,]\s*/g,
  /值得注意的是[，,]\s*/g,
  /建议销售同事/g,
  /作为AI[^\s，。]*/g,
]

export type PolishableAction = {
  id: string
  title: string
  description: string
  priority: 'immediate' | 'this_week' | 'later'
  ownerName: string | null
  contactName: string | null
  dueAt: string | null
  dueLabel: string | null
  source: string
  actionType: 'follow_up' | 'log_activity' | 'opportunity' | 'meeting' | 'material' | 'other'
}

export type PolishablePending = {
  id: string
  text: string
  source: string
}

export function polishInsightSummary(raw: string, maxChars = 220): string {
  let text = String(raw || '').replace(/\s+/g, ' ').trim()
  for (const re of FLUFF_PHRASES) text = text.replace(re, '')
  text = text
    .replace(/([。！？])\1+/g, '$1')
    .replace(/\s*([。！？；])\s*/g, '$1')
    .replace(/^[,，、；;\s]+/, '')
    .trim()

  // Prefer 2–3 sentences; if model dumped a wall of text, keep first three clause ends.
  const parts = text.split(/(?<=[。！？])/).map((p) => p.trim()).filter(Boolean)
  if (parts.length > 3) text = parts.slice(0, 3).join('')
  if (text.length > maxChars) {
    const cut = text.slice(0, maxChars - 1)
    const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'))
    text = (lastStop > 40 ? cut.slice(0, lastStop + 1) : `${cut}…`).trim()
  }
  return text
}

export function polishPendingChecks<T extends PolishablePending>(checks: T[], max = 4): T[] {
  const seen = new Set<string>()
  const out: T[] = []
  for (const item of checks) {
    let text = String(item.text || '')
      .replace(/\s+/g, ' ')
      .replace(/^待核实[:：]\s*/i, '')
      .replace(/^待补充[:：]\s*/i, '待补充：')
      .trim()
    if (!text) continue
    // Prefer concise question / check form.
    if (text.length > 48) text = `${text.slice(0, 47)}…`
    const key = text.replace(/\s+/g, '')
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ ...item, text })
    if (out.length >= max) break
  }
  return out
}

function normalizeDueLabel(label: string | null | undefined, priority: PolishableAction['priority']) {
  const raw = (label || '').trim()
  if (raw) {
    if (/当日|今天|2\s*日|两天|本周|下周|后续/.test(raw)) return raw.replace(/^建议\s*/, '建议')
    return raw.startsWith('建议') ? raw : `建议${raw}`
  }
  if (priority === 'immediate') return '建议2日内'
  if (priority === 'this_week') return '本周内'
  return '后续'
}

export function polishInsightActions<T extends PolishableAction>(
  actions: T[],
  opts?: { contactName?: string; max?: number },
): T[] {
  const max = opts?.max ?? 5
  const contact = opts?.contactName
  const seen = new Set<string>()
  const out: T[] = []

  for (const action of actions) {
    let title = String(action.title || '').replace(/\s+/g, ' ').trim()
    if (!title || VAGUE_TITLE.test(title)) continue
    // Drop trailing fluff punctuation / emojis.
    title = title.replace(/[。.!！]+$/g, '').slice(0, 36)
    const key = title.replace(/\s+/g, '')
    if (seen.has(key)) continue
    seen.add(key)

    let description = String(action.description || '').replace(/\s+/g, ' ').trim()
    if (description.length > 72) description = `${description.slice(0, 71)}…`
    if (/空泛|持续关注|加强关系/.test(description)) description = ''

    out.push({
      ...action,
      title,
      description,
      dueLabel: normalizeDueLabel(action.dueLabel, action.priority),
      contactName: action.contactName ?? contact ?? null,
      ownerName: action.ownerName ?? contact ?? null,
    })
    if (out.length >= max) break
  }
  return out
}

/** Ensure at least 3 concrete actions when LLM under-delivers after polish. */
export function ensureMinActions<T extends PolishableAction>(
  polished: T[],
  fallback: T[],
  min = 3,
): T[] {
  if (polished.length >= min) return polished.slice(0, 5)
  const seen = new Set(polished.map((a) => a.title.replace(/\s+/g, '')))
  const merged = [...polished]
  for (const action of fallback) {
    const key = action.title.replace(/\s+/g, '')
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(action)
    if (merged.length >= min) break
  }
  return merged.slice(0, 5)
}
