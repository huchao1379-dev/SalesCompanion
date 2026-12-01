/**
 * Live Maker schema uses Short Text (MaxLength=100) for several JSON/text columns.
 * Clamp before POST/PATCH so capture_visit does not 400 on hc_sourcesjson etc.
 */
export const DV_SHORT_TEXT = 100

export function clipDvText(
  value: string | null | undefined,
  max = DV_SHORT_TEXT,
): string | null {
  if (value == null) return null
  const text = String(value)
  if (text.length <= max) return text
  if (max <= 1) return text.slice(0, max)
  return `${text.slice(0, max - 1)}…`
}

/** Compact SourceRef[] JSON to fit a Short Text column. */
export function compactSourcesJson(sources: unknown[] | undefined, max = DV_SHORT_TEXT): string {
  const list = Array.isArray(sources) ? sources : []
  const full = JSON.stringify(list)
  if (full.length <= max) return full

  const slim = list.map((item) => {
    if (!item || typeof item !== 'object') return item
    const src = item as Record<string, unknown>
    const label = typeof src.label === 'string' ? src.label.slice(0, 20) : src.label
    return { k: src.kind, l: label }
  })

  for (let n = slim.length; n >= 0; n -= 1) {
    const candidate = JSON.stringify(slim.slice(0, n))
    if (candidate.length <= max) return candidate
  }
  return '[]'
}

/** Compact string[] hints JSON to fit a Short Text column. */
export function compactHintsJson(hints: string[] | undefined, max = DV_SHORT_TEXT): string {
  const list = (hints ?? []).map((hint) => String(hint).slice(0, 40))
  const full = JSON.stringify(list)
  if (full.length <= max) return full
  for (let n = list.length; n >= 0; n -= 1) {
    const candidate = JSON.stringify(list.slice(0, n))
    if (candidate.length <= max) return candidate
  }
  return '[]'
}
