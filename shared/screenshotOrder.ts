/** Натуральное сравнение относительных путей: `2.png` раньше `10.png`. */
const PATH_COLLATOR = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })

export type IndexOrderWarningKind = 'unlisted' | 'missing'

export type IndexOrderWarning = {
  kind: IndexOrderWarningKind
  path: string
}

export type OrderByIndexResult<T> = {
  ordered: T[]
  warnings: IndexOrderWarning[]
}

export function naturalComparePaths(a: string, b: string): number {
  const byPath = PATH_COLLATOR.compare(normalizeOrderPath(a), normalizeOrderPath(b))
  if (byPath !== 0) return byPath
  return a < b ? -1 : a > b ? 1 : 0
}

export function normalizeOrderPath(value: string): string {
  return value.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+/g, '/').replace(/\/$/, '')
}

export function decodeIndexFileBytes(bytes: Uint8Array): string {
  let offset = 0
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) offset = 3
  return new TextDecoder('utf-8').decode(bytes.subarray(offset))
}

/**
 * Разбор корневого index.txt: UTF-8, BOM уже снят, LF/CRLF,
 * пустые строки и комментарии `#` пропускаются, повторы — по первому вхождению.
 */
export function parseIndexFile(text: string): string[] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const seen = new Set<string>()
  const entries: string[] = []
  for (const rawLine of source.split(/\r\n|\n|\r/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const key = normalizeOrderPath(line)
    if (!key || seen.has(key)) continue
    seen.add(key)
    entries.push(line.trim())
  }
  return entries
}

export function isRootIndexPath(relativePath: string, rootPrefix = ''): boolean {
  const normalized = normalizeOrderPath(relativePath)
  const expected = rootPrefix ? `${normalizeOrderPath(rootPrefix)}/index.txt` : 'index.txt'
  return normalized.toLowerCase() === expected.toLowerCase()
}

export function commonArchiveRootPrefix(paths: string[]): string {
  const normalized = paths.map(normalizeOrderPath).filter(Boolean)
  if (normalized.length === 0) return ''
  const first = normalized[0]!.split('/')[0] ?? ''
  if (!first) return ''
  const nested = normalized.every((item) => item === first || item.startsWith(`${first}/`))
  if (!nested) return ''
  if (!normalized.some((item) => item.includes('/'))) return ''
  return first
}

function stripRootPrefix(relativePath: string, rootPrefix: string): string {
  const normalized = normalizeOrderPath(relativePath)
  if (!rootPrefix) return normalized
  const prefix = `${normalizeOrderPath(rootPrefix)}/`
  if (normalized === normalizeOrderPath(rootPrefix)) return ''
  if (normalized.toLowerCase().startsWith(prefix.toLowerCase())) return normalized.slice(prefix.length)
  return normalized
}

function matchIndexEntry<T>(
  entry: string,
  items: T[],
  pathOf: (item: T) => string,
  rootPrefix: string,
  used: Set<T>,
): T | undefined {
  const wanted = normalizeOrderPath(entry)
  const wantedLower = wanted.toLowerCase()
  const available = items.filter((item) => !used.has(item))

  const exact = available.find((item) => {
    const full = normalizeOrderPath(pathOf(item))
    const stripped = stripRootPrefix(full, rootPrefix)
    return full.toLowerCase() === wantedLower || stripped.toLowerCase() === wantedLower
  })
  if (exact) return exact

  if (wanted.includes('/')) return undefined

  const byName = available.filter((item) => {
    const base = normalizeOrderPath(pathOf(item)).split('/').pop() ?? ''
    return base.toLowerCase() === wantedLower
  })
  return byName.length === 1 ? byName[0] : undefined
}

/**
 * Порядок скриншотов: при наличии index.txt — по списку, остальные в конец
 * натуральной сортировкой; без index.txt — натуральная сортировка по пути.
 */
export function orderByIndexFile<T>(
  items: readonly T[],
  pathOf: (item: T) => string,
  indexText?: string | null,
  rootPrefix = '',
): OrderByIndexResult<T> {
  const remaining = [...items]
  if (indexText == null || indexText === '') {
    remaining.sort((a, b) => naturalComparePaths(pathOf(a), pathOf(b)))
    return { ordered: remaining, warnings: [] }
  }

  const listed = parseIndexFile(indexText)
  const used = new Set<T>()
  const ordered: T[] = []
  const warnings: IndexOrderWarning[] = []

  for (const entry of listed) {
    const match = matchIndexEntry(entry, remaining, pathOf, rootPrefix, used)
    if (!match) {
      warnings.push({ kind: 'missing', path: entry })
      continue
    }
    used.add(match)
    ordered.push(match)
  }

  const unlisted = remaining.filter((item) => !used.has(item))
  unlisted.sort((a, b) => naturalComparePaths(pathOf(a), pathOf(b)))
  for (const item of unlisted) {
    warnings.push({ kind: 'unlisted', path: pathOf(item) })
    ordered.push(item)
  }

  return { ordered, warnings }
}
