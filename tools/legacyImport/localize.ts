import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { contentHash } from './htmlPrep.ts'

const ATTR_RE = /\b(src|href|poster)\s*=\s*(['"])([^'"]+)\2/gi
const CSS_URL_RE = /url\(\s*(['"]?)([^'")]+)\1\s*\)/gi

function extOf(filePath: string, fallback = 'bin'): string {
  const ext = path.extname(filePath).replace('.', '').toLowerCase()
  return ext || fallback
}

function stripOrigin(raw: string): string {
  try {
    if (/^https?:\/\//i.test(raw)) {
      const url = new URL(raw)
      return url.pathname + url.search
    }
  } catch {
    /* оставляем как есть */
  }
  return raw
}

function resolveWwwFile(wwwRoot: string, raw: string, baseDir: string): string | null {
  if (!raw || raw.startsWith('data:') || raw.startsWith('blob:') || raw.startsWith('#') || raw.startsWith('javascript:')) {
    return null
  }
  if (raw.startsWith('../assets/') || raw.startsWith('assets/')) return null
  const cleaned = stripOrigin(raw).split('#')[0] ?? raw
  const candidates: string[] = []
  if (cleaned.startsWith('/')) candidates.push(path.join(wwwRoot, cleaned))
  else {
    candidates.push(path.join(baseDir, cleaned))
    candidates.push(path.join(wwwRoot, cleaned))
  }
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    const root = path.resolve(wwwRoot)
    if (resolved !== root && !resolved.startsWith(root + path.sep)) continue
    if (existsSync(resolved)) return resolved
  }
  return null
}

export async function localizeWwwAssets(options: {
  html: string
  wwwRoot: string
  assetsDir: string
  relativePrefix?: string
}): Promise<{ html: string; copied: number; missing: string[] }> {
  const prefix = options.relativePrefix ?? '../assets/'
  const missing = new Set<string>()
  const written = new Map<string, string>()
  await mkdir(options.assetsDir, { recursive: true })

  async function copyFileHashed(filePath: string): Promise<string> {
    const cached = written.get(filePath)
    if (cached) return cached
    let bytes = await readFile(filePath)
    const ext = extOf(filePath)
    if (ext === 'css') {
      const rewritten = await rewriteCss(bytes.toString('utf8'), path.dirname(filePath))
      bytes = Buffer.from(rewritten, 'utf8')
    }
    const hash = contentHash(bytes)
    const fileName = `${hash}.${ext}`
    const rel = `${prefix}${fileName}`
    await writeFile(path.join(options.assetsDir, fileName), bytes)
    written.set(filePath, rel)
    return rel
  }

  async function rewriteCss(css: string, baseDir: string): Promise<string> {
    const replacements: Array<{ from: string; to: string }> = []
    const re = new RegExp(CSS_URL_RE.source, 'gi')
    let match: RegExpExecArray | null
    while ((match = re.exec(css))) {
      const raw = match[2]!.trim()
      const file = resolveWwwFile(options.wwwRoot, raw, baseDir)
      if (!file) {
        if (raw && !raw.startsWith('data:') && !raw.startsWith('../assets/')) missing.add(raw)
        continue
      }
      const local = await copyFileHashed(file)
      replacements.push({ from: match[0]!, to: `url("${path.posix.basename(local)}")` })
    }
    let next = css
    for (const item of replacements) next = next.split(item.from).join(item.to)
    return next
  }

  async function replaceAsync(source: string, regex: RegExp, replacer: (match: RegExpExecArray) => Promise<string>): Promise<string> {
    const re = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`)
    let result = ''
    let last = 0
    let match: RegExpExecArray | null
    while ((match = re.exec(source))) {
      result += source.slice(last, match.index)
      result += await replacer(match)
      last = match.index + match[0].length
    }
    result += source.slice(last)
    return result
  }

  let html = await replaceAsync(options.html, ATTR_RE, async (match) => {
    const attr = match[1]!
    const quote = match[2]!
    const raw = match[3]!
    if (attr.toLowerCase() === 'href' && !/\.(css|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|otf)(\?|$)/i.test(raw) && !raw.startsWith('/')) {
      return match[0]!
    }
    const file = resolveWwwFile(options.wwwRoot, raw, options.wwwRoot)
    if (!file) {
      if (raw.startsWith('/') || /^https?:\/\//i.test(raw)) missing.add(raw)
      return match[0]!
    }
    const local = await copyFileHashed(file)
    return `${attr}=${quote}${local}${quote}`
  })

  html = await replaceAsync(html, CSS_URL_RE, async (match) => {
    const raw = match[2]!.trim()
    const file = resolveWwwFile(options.wwwRoot, raw, options.wwwRoot)
    if (!file) {
      if (raw && !raw.startsWith('data:') && !raw.startsWith('../assets/')) missing.add(raw)
      return match[0]!
    }
    const local = await copyFileHashed(file)
    return `url("${local}")`
  })

  return { html, copied: written.size, missing: [...missing] }
}
