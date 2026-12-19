const DEFAULT_API_BASE_URL = 'http://127.0.0.1:8080'

export function resolveApiBaseUrl(raw: string | undefined = readEnvApiBaseUrl()): string {
  if (raw === '') return ''
  if (typeof raw === 'string' && raw.trim()) return raw.trim().replace(/\/+$/, '')
  return DEFAULT_API_BASE_URL
}

export function joinUrl(base: string, path: string): string {
  const suffix = path.startsWith('/') ? path : `/${path}`
  if (!base) return suffix
  return `${base.replace(/\/+$/, '')}${suffix}`
}

function readEnvApiBaseUrl(): string | undefined {
  try {
    return import.meta.env.VITE_API_BASE_URL
  } catch {
    return undefined
  }
}
