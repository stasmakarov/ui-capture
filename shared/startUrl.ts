export function normalizeStudioStartUrl(input: string): { url: string } | { error: string } {
  if (!input.trim()) return { url: 'about:blank' }
  return normalizeStartUrl(input)
}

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

const BLOCKED_SCHEMES = new Set([
  'javascript', 'vbscript', 'data', 'file', 'ftp', 'mailto', 'blob', 'about', 'chrome', 'view-source',
])

function looksLikeNonHttpScheme(value: string): boolean {
  const match = value.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):(.*)$/)
  if (!match) return false
  const scheme = (match[1] ?? '').toLowerCase()
  const rest = match[2] ?? ''
  if (rest.startsWith('//')) return scheme !== 'http' && scheme !== 'https'
  if (BLOCKED_SCHEMES.has(scheme)) return true
  if (/^\d{1,5}([/?#]|$)/.test(rest) && isHostname(scheme)) return false
  return true
}

function isHostname(part: string): boolean {
  const host = part.toLowerCase()
  if (BLOCKED_SCHEMES.has(host)) return false
  if (host === 'localhost') return true
  if (/^[a-z0-9-]+$/.test(host)) return true
  if (part.includes('.')) return true
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(part)) return true
  if (part.startsWith('[') && part.endsWith(']')) return true
  return false
}
