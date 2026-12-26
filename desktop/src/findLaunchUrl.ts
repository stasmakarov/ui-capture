/** Достаёт ссылку uitrainer:// из argv Windows/Electron, в том числе в кавычках. */
export function findLaunchUrl(argv: readonly string[]): string | null {
  for (let index = 0; index < argv.length; index += 1) {
    const raw = argv[index]
    if (!raw) continue
    const direct = normalizeLaunchArg(raw)
    if (direct) {
      return joinSplitLaunchUrl(direct, argv.slice(index + 1))
    }
  }
  return null
}

function normalizeLaunchArg(value: string): string | null {
  let text = value.trim()
  if ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'"))) {
    text = text.slice(1, -1).trim()
  }
  if (text.startsWith('--')) {
    const eq = text.indexOf('=')
    if (eq >= 0) text = text.slice(eq + 1).trim()
  }
  try {
    if (/^uitrainer%3A/i.test(text)) text = decodeURIComponent(text)
  } catch {
    /* оставляем исходную строку */
  }
  const start = text.toLowerCase().indexOf('uitrainer:')
  if (start < 0) return null
  return text.slice(start)
}

/** Если Windows разрезал query по «&», собираем ticket/server обратно. */
function joinSplitLaunchUrl(head: string, rest: readonly string[]): string {
  if (/[?&]ticket=/.test(head) && /[?&]server=/.test(head)) return head
  const parts = [head]
  for (const item of rest) {
    const value = item.trim().replace(/^["']|["']$/g, '')
    if (!value || value.startsWith('-') || /^[a-zA-Z]:[\\/]/.test(value) || /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) break
    if (/^(ticket|server|course|mode)=/i.test(value) || parts[parts.length - 1]?.endsWith('&')) {
      parts.push(value)
      continue
    }
    break
  }
  return parts.join('&').replace(/\?&/, '?')
}
