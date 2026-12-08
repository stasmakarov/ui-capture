export function normalizeStartUrl(input: string): { url: string } | { error: string } {
  const trimmed = input.trim()
  if (!trimmed) return { error: 'Укажите адрес сайта' }
  if (looksLikeNonHttpScheme(trimmed)) {
    return { error: 'Поддерживаются адреса http:// и https://' }
  }
  let raw = trimmed
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    /* already has a scheme */
  } else if (raw.startsWith('//')) {
    raw = `https:${raw}`
  } else {
    raw = `https://${raw}`
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    return { error: 'Некорректный адрес сайта' }
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { error: 'Поддерживаются адреса http:// и https://' }
  }
  if (!parsed.host) return { error: 'Некорректный адрес сайта' }
  return { url: parsed.href }
}

function looksLikeNonHttpScheme(value: string): boolean {
  const match = value.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/)
  if (!match) return false
  const scheme = (match[1] ?? '').toLowerCase()
  const rest = match[2] ?? ''
  if (rest.startsWith('//')) return scheme !== 'http' && scheme !== 'https'
  if (/^\d{1,5}([/?#]|$)/.test(rest)) return false
  return true
}
