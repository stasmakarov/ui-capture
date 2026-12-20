import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const DATA_URI_RE = /data:(image\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)/g

const MIME_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
}

export type ExtractedAsset = {
  hash: string
  ext: string
  fileName: string
  bytes: Buffer
}

export function contentHash(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function extForMime(mime: string): string {
  return MIME_EXT[mime.toLowerCase()] ?? 'bin'
}

export function preprocessLegacyHtml(html: string): string {
  let next = html.replace(/\{\{\s*\$page_exit_url\s*\}\}/g, '#')
  if (!/<style[^>]*data-legacy-import/i.test(next)) {
    const hide = '<style data-legacy-import="1">.train-errors{display:none !important;}</style>'
    if (/<\/head>/i.test(next)) next = next.replace(/<\/head>/i, `${hide}</head>`)
    else next = `${hide}${next}`
  }
  return next
}

export async function extractBase64Images(
  html: string,
  assetsDir: string,
  relativePrefix = '../assets/',
): Promise<{ html: string; assets: ExtractedAsset[] }> {
  const assets: ExtractedAsset[] = []
  const seen = new Map<string, string>()
  await mkdir(assetsDir, { recursive: true })

  const rewritten = html.replace(DATA_URI_RE, (full, mime: string, payload: string) => {
    try {
      const bytes = Buffer.from(payload.replace(/\s+/g, ''), 'base64')
      if (bytes.length === 0) return full
      const hash = contentHash(bytes)
      const ext = extForMime(mime)
      const fileName = `${hash}.${ext}`
      const rel = `${relativePrefix}${fileName}`
      if (!seen.has(fileName)) {
        seen.set(fileName, rel)
        assets.push({ hash, ext, fileName, bytes })
      }
      return rel
    } catch {
      return full
    }
  })

  for (const asset of assets) {
    await writeFile(path.join(assetsDir, asset.fileName), asset.bytes)
  }
  return { html: rewritten, assets }
}

export function stripActiveContent(html: string): string {
  let next = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
  next = next.replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
  next = next.replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  next = next.replace(/(href|src)\s*=\s*(['"])\s*javascript:[^'"]*\2/gi, '$1=$2#$2')
  return next
}

export function markHotspots(html: string, hotspots: Array<{ id: string; selector: string }>): string {
  let next = html
  for (const hotspot of hotspots) {
    if (!hotspot.selector) continue
    const nameMatch = /^\[name="([^"]+)"\]$/.exec(hotspot.selector)
    if (nameMatch) {
      const name = nameMatch[1]!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`(<[a-zA-Z0-9:-]+\\b[^>]*\\bname\\s*=\\s*["']${name}["'][^>]*)(>)`, 'i')
      next = next.replace(re, (full, start: string, end: string) => {
        if (/\bdata-hotspot\s*=/.test(start)) return full
        return `${start} data-hotspot="${hotspot.id}"${end}`
      })
      continue
    }
    if (hotspot.selector.startsWith('#')) {
      const id = hotspot.selector.slice(1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const re = new RegExp(`(<[a-zA-Z0-9:-]+\\b[^>]*\\bid\\s*=\\s*["']${id}["'][^>]*)(>)`, 'i')
      next = next.replace(re, (full, start: string, end: string) => {
        if (/\bdata-hotspot\s*=/.test(start)) return full
        return `${start} data-hotspot="${hotspot.id}"${end}`
      })
    }
  }
  return next
}
