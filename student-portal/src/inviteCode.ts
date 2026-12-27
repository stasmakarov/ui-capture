const PENDING_INVITE_KEY = 'uitrainer.portal.pendingInvite'

export function normalizeInviteCode(raw: string | null | undefined): string {
  if (!raw) return ''
  let value = raw.trim()
  const joinAt = value.toLowerCase().lastIndexOf('/join/')
  if (joinAt >= 0) {
    value = value.slice(joinAt + 6)
    const cut = value.search(/[/?#]/)
    if (cut >= 0) value = value.slice(0, cut)
  }
  return value.replace(/[\s\-_]/g, '').toUpperCase()
}

export function rememberPendingInvite(code: string): void {
  const normalized = normalizeInviteCode(code)
  if (!normalized) {
    sessionStorage.removeItem(PENDING_INVITE_KEY)
    return
  }
  sessionStorage.setItem(PENDING_INVITE_KEY, normalized)
}

export function readPendingInvite(): string {
  return normalizeInviteCode(sessionStorage.getItem(PENDING_INVITE_KEY))
}

export function clearPendingInvite(): void {
  sessionStorage.removeItem(PENDING_INVITE_KEY)
}
