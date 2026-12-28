export type ClipboardDesktop = {
  copyText?: (text: string) => Promise<boolean>
}

function fallbackCopy(text: string): boolean {
  if (typeof document === 'undefined' || !document.body) return false
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.top = '0'
  area.style.left = '-9999px'
  area.style.opacity = '0'
  const previous = document.activeElement as HTMLElement | null
  document.body.appendChild(area)
  let ok = false
  try {
    area.focus()
    area.select()
    area.setSelectionRange(0, text.length)
    ok = document.execCommand('copy') === true
  } catch {
    ok = false
  } finally {
    area.remove()
    try {
      previous?.focus?.()
    } catch {
      /* фокус уже потерян */
    }
  }
  return ok
}

/**
 * Копирует текст: сначала нативный буфер Electron, затем navigator.clipboard,
 * затем скрытый textarea + execCommand. Возвращает true только если копирование удалось.
 */
export async function copyTextToClipboard(text: string, desktop?: ClipboardDesktop | null): Promise<boolean> {
  if (!text) return false
  if (desktop?.copyText) {
    try {
      if (await desktop.copyText(text)) return true
    } catch {
      /* пробуем браузерный буфер */
    }
  }
  try {
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
    if (clipboard && typeof clipboard.writeText === 'function') {
      await clipboard.writeText(text)
      return true
    }
  } catch {
    /* нет доступа к navigator.clipboard */
  }
  return fallbackCopy(text)
}
