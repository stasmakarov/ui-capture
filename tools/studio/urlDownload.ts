import { createWriteStream } from 'node:fs'
import { mkdir, rm } from 'node:fs/promises'
import dns from 'node:dns/promises'
import net from 'node:net'
import path from 'node:path'
import { finished } from 'node:stream/promises'
import { log } from './log.ts'

export const MAX_URL_REDIRECTS = 8
export const URL_HEADERS_TIMEOUT_MS = 30_000
export const URL_IDLE_TIMEOUT_MS = 60_000
export const URL_VIDEO_TIMEOUT_MS = 30 * 60_000
export const URL_FILE_TIMEOUT_MS = 10 * 60_000

const LOOPBACK_ENV = 'UITRAINER_ALLOW_LOOPBACK_DOWNLOAD'

export class UrlDownloadError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'UrlDownloadError'
    this.status = status
  }
}

export type UrlLookup = (hostname: string) => Promise<string[]>

export type UrlDownloadProgress = {
  loadedBytes: number
  totalBytes: number | null
}

export type UrlDownloadResult = {
  url: string
  finalUrl: string
  status: number
  headers: Headers
  bytes: Buffer
  fileName: string | null
  contentType: string | null
}

export type UrlDownloadFileResult = Omit<UrlDownloadResult, 'bytes'> & {
  dest: string
  sizeBytes: number
}

export type UrlDownloadOptions = {
  maxBytes: number
  timeoutMs?: number
  headersTimeoutMs?: number
  idleTimeoutMs?: number
  signal?: AbortSignal
  headers?: Record<string, string>
  onProgress?: (progress: UrlDownloadProgress) => void
  lookup?: UrlLookup
  fetchImpl?: typeof fetch
  allowLoopback?: boolean
}

export type DetectedKind =
  | 'png'
  | 'jpeg'
  | 'webp'
  | 'bmp'
  | 'gif'
  | 'zip'
  | 'rar'
  | 'mp4'
  | 'webm'
  | 'mkv'
  | 'mov'
  | 'html'
  | 'unknown'

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp'])
const ARCHIVE_EXTS = new Set(['.zip', '.rar'])
const VIDEO_EXTS = new Set(['.mp4', '.webm', '.mov', '.mkv', '.m4v'])

export function loopbackDownloadAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LOOPBACK_ENV] === '1'
}

export function parseHttpUrl(raw: string): URL {
  const trimmed = raw.trim()
  if (!trimmed) throw new UrlDownloadError(400, 'Укажите ссылку')
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    throw new UrlDownloadError(400, 'Некорректная ссылка')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UrlDownloadError(400, 'Разрешены только ссылки http и https')
  }
  if (url.username || url.password) {
    throw new UrlDownloadError(400, 'Ссылки с логином и паролем не поддерживаются')
  }
  if (!url.hostname) throw new UrlDownloadError(400, 'Некорректная ссылка')
  return url
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.')
  if (parts.length !== 4) return null
  let value = 0
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const octet = Number(part)
    if (octet > 255) return null
    value = (value << 8) + octet
  }
  return value >>> 0
}

function inCidr4(ip: string, base: string, bits: number): boolean {
  const addr = ipv4ToInt(ip)
  const netAddr = ipv4ToInt(base)
  if (addr === null || netAddr === null) return false
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0
  return (addr & mask) === (netAddr & mask)
}

function expandIpv6(ip: string): number[] | null {
  const raw = ip.toLowerCase()
  if (raw.includes('.')) {
    const lastColon = raw.lastIndexOf(':')
    const v4 = raw.slice(lastColon + 1)
    const head = raw.slice(0, lastColon)
    const mapped = ipv4ToInt(v4)
    if (mapped === null) return null
    const high = (mapped >>> 16) & 0xffff
    const low = mapped & 0xffff
    const rebuilt = `${head}:${high.toString(16)}:${low.toString(16)}`
    return expandIpv6(rebuilt)
  }
  const sides = raw.split('::')
  if (sides.length > 2) return null
  const parseSide = (side: string): number[] => {
    if (!side) return []
    return side.split(':').map((part) => {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return Number.NaN
      return Number.parseInt(part, 16)
    })
  }
  const left = parseSide(sides[0] ?? '')
  const right = sides.length === 2 ? parseSide(sides[1] ?? '') : []
  if ([...left, ...right].some((part) => !Number.isInteger(part))) return null
  if (sides.length === 1) return left.length === 8 ? left : null
  const fill = 8 - left.length - right.length
  if (fill < 0) return null
  return [...left, ...Array.from({ length: fill }, () => 0), ...right]
}

export function isBlockedIp(ip: string, allowLoopback = loopbackDownloadAllowed()): boolean {
  const version = net.isIP(ip)
  if (version === 4) {
    if (inCidr4(ip, '127.0.0.0', 8) || ip === '0.0.0.0') return !allowLoopback
    if (inCidr4(ip, '10.0.0.0', 8)) return true
    if (inCidr4(ip, '172.16.0.0', 12)) return true
    if (inCidr4(ip, '192.168.0.0', 16)) return true
    if (inCidr4(ip, '169.254.0.0', 16)) return true
    if (inCidr4(ip, '100.64.0.0', 10)) return true
    if (inCidr4(ip, '192.0.0.0', 24)) return true
    if (inCidr4(ip, '198.18.0.0', 15)) return true
    if (inCidr4(ip, '224.0.0.0', 4)) return true
    if (inCidr4(ip, '240.0.0.0', 4)) return true
    return false
  }
  if (version === 6) {
    const parts = expandIpv6(ip)
    if (!parts) return true
    if (parts.every((part) => part === 0)) return true
    const loopback = parts.slice(0, 7).every((part) => part === 0) && parts[7] === 1
    if (loopback) return !allowLoopback
    const first = parts[0] ?? 0
    if ((first & 0xfe00) === 0xfc00) return true
    if ((first & 0xffc0) === 0xfe80) return true
    if ((first & 0xff00) === 0xff00) return true
    if (parts[0] === 0 && parts[1] === 0 && parts[2] === 0 && parts[3] === 0 && parts[4] === 0 && parts[5] === 0xffff) {
      const mapped = `${(parts[6]! >> 8) & 0xff}.${parts[6]! & 0xff}.${(parts[7]! >> 8) & 0xff}.${parts[7]! & 0xff}`
      return isBlockedIp(mapped, allowLoopback)
    }
    return false
  }
  return true
}

async function defaultLookup(hostname: string): Promise<string[]> {
  const results = await dns.lookup(hostname, { all: true, verbatim: true })
  return results.map((item) => item.address)
}

export async function assertPublicHttpUrl(
  raw: string | URL,
  options: { lookup?: UrlLookup; allowLoopback?: boolean } = {},
): Promise<URL> {
  const url = typeof raw === 'string' ? parseHttpUrl(raw) : parseHttpUrl(raw.toString())
  const allowLoopback = options.allowLoopback ?? loopbackDownloadAllowed()
  const host = url.hostname.replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host.endsWith('.localhost') || host === 'localhost.localdomain') {
    if (!allowLoopback) throw new UrlDownloadError(400, 'Ссылки на локальный компьютер запрещены')
  }
  const literal = net.isIP(host)
  const addresses = literal ? [host] : await (options.lookup ?? defaultLookup)(host).catch(() => {
    throw new UrlDownloadError(400, 'Не удалось определить адрес сервера по ссылке')
  })
  if (addresses.length === 0) {
    throw new UrlDownloadError(400, 'Не удалось определить адрес сервера по ссылке')
  }
  for (const address of addresses) {
    if (isBlockedIp(address, allowLoopback)) {
      throw new UrlDownloadError(400, 'Ссылка указывает на внутренний или локальный адрес')
    }
  }
  return url
}

export function filenameFromContentDisposition(header: string | null): string | null {
  if (!header) return null
  const utf = header.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf?.[1]) {
    try {
      return decodeURIComponent(utf[1].trim().replace(/^"+|"+$/g, ''))
    } catch {
      return utf[1]
    }
  }
  const quoted = header.match(/filename="([^"]*)"/i)
  if (quoted?.[1]) return quoted[1]
  const plain = header.match(/filename=([^;]+)/i)
  return plain?.[1]?.trim() ?? null
}

export function filenameFromUrl(url: URL): string | null {
  const base = path.posix.basename(url.pathname)
  if (!base || base === '/' || base === '.' || base === '..') return null
  try {
    return decodeURIComponent(base)
  } catch {
    return base
  }
}

export function detectKindFromBytes(bytes: Buffer): DetectedKind {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png'
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= 12 && bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'webp'
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'bmp'
  if (bytes.length >= 6 && (bytes.subarray(0, 6).toString('ascii') === 'GIF87a' || bytes.subarray(0, 6).toString('ascii') === 'GIF89a')) {
    return 'gif'
  }
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b) return 'zip'
  if (bytes.length >= 7 && bytes.subarray(0, 4).toString('ascii') === 'Rar!') return 'rar'
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    return bytes.includes(Buffer.from('webm')) ? 'webm' : 'mkv'
  }
  if (bytes.length >= 12 && bytes.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = bytes.subarray(8, 12).toString('ascii')
    if (brand.startsWith('qt')) return 'mov'
    return 'mp4'
  }
  const head = bytes.subarray(0, 64).toString('utf8').trim().toLowerCase()
  if (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head')) return 'html'
  return 'unknown'
}

export function extensionOfName(name: string | null | undefined): string {
  if (!name) return ''
  const base = name.replace(/\\/g, '/').split('/').pop() ?? ''
  const idx = base.lastIndexOf('.')
  return idx >= 0 ? base.slice(idx).toLowerCase() : ''
}

export function kindFromHints(input: {
  fileName?: string | null
  contentType?: string | null
  url?: string | URL | null
  bytes?: Buffer
}): DetectedKind {
  if (input.bytes && input.bytes.length > 0) {
    const magic = detectKindFromBytes(input.bytes)
    if (magic !== 'unknown') return magic
  }
  const names = [
    input.fileName,
    input.url ? filenameFromUrl(typeof input.url === 'string' ? parseHttpUrl(input.url) : input.url) : null,
  ]
  for (const name of names) {
    const ext = extensionOfName(name)
    if (ext === '.png') return 'png'
    if (ext === '.jpg' || ext === '.jpeg') return 'jpeg'
    if (ext === '.webp') return 'webp'
    if (ext === '.bmp') return 'bmp'
    if (ext === '.zip') return 'zip'
    if (ext === '.rar') return 'rar'
    if (ext === '.mp4' || ext === '.m4v') return 'mp4'
    if (ext === '.webm') return 'webm'
    if (ext === '.mkv') return 'mkv'
    if (ext === '.mov') return 'mov'
  }
  const type = (input.contentType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
  if (type === 'image/png') return 'png'
  if (type === 'image/jpeg') return 'jpeg'
  if (type === 'image/webp') return 'webp'
  if (type === 'image/bmp' || type === 'image/x-ms-bmp') return 'bmp'
  if (type === 'application/zip' || type === 'application/x-zip-compressed') return 'zip'
  if (type === 'application/vnd.rar' || type === 'application/x-rar-compressed') return 'rar'
  if (type === 'video/mp4') return 'mp4'
  if (type === 'video/webm') return 'webm'
  if (type === 'video/quicktime') return 'mov'
  if (type === 'video/x-matroska') return 'mkv'
  if (type === 'text/html') return 'html'
  return 'unknown'
}

export function isImageKind(kind: DetectedKind): boolean {
  return kind === 'png' || kind === 'jpeg' || kind === 'webp' || kind === 'bmp'
}

export function isArchiveKind(kind: DetectedKind): boolean {
  return kind === 'zip' || kind === 'rar'
}

export function isVideoKind(kind: DetectedKind): boolean {
  return kind === 'mp4' || kind === 'webm' || kind === 'mkv' || kind === 'mov'
}

export function videoExtensionForKind(kind: DetectedKind): '.mp4' | '.webm' | '.mkv' | '.mov' {
  if (kind === 'webm') return '.webm'
  if (kind === 'mkv') return '.mkv'
  if (kind === 'mov') return '.mov'
  return '.mp4'
}

export function looksLikeImageName(name: string | null | undefined): boolean {
  return IMAGE_EXTS.has(extensionOfName(name))
}

export function looksLikeArchiveName(name: string | null | undefined): boolean {
  return ARCHIVE_EXTS.has(extensionOfName(name))
}

export function looksLikeVideoName(name: string | null | undefined): boolean {
  return VIDEO_EXTS.has(extensionOfName(name))
}

function mergeSignals(signals: Array<AbortSignal | undefined>): AbortSignal {
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  for (const signal of signals) {
    if (!signal) continue
    if (signal.aborted) {
      controller.abort()
      break
    }
    signal.addEventListener('abort', onAbort, { once: true })
  }
  return controller.signal
}

function headerTotal(headers: Headers): number | null {
  const raw = headers.get('content-length')
  if (!raw) return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 0 ? value : null
}

async function readBodyLimited(
  response: Response,
  maxBytes: number,
  idleTimeoutMs: number,
  signal: AbortSignal,
  onProgress?: (progress: UrlDownloadProgress) => void,
): Promise<Buffer> {
  if (!response.body) return Buffer.alloc(0)
  const total = headerTotal(response.headers)
  if (total !== null && total > maxBytes) {
    throw new UrlDownloadError(413, 'Файл по ссылке слишком большой')
  }
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    while (true) {
      if (signal.aborted) throw new UrlDownloadError(499, 'Загрузка отменена')
      const idle = AbortSignal.timeout(idleTimeoutMs)
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          idle.addEventListener('abort', () => reject(new UrlDownloadError(504, 'Превышено время ожидания загрузки')), { once: true })
        }),
      ])
      if (chunk.done) break
      const buffer = Buffer.from(chunk.value)
      size += buffer.length
      if (size > maxBytes) throw new UrlDownloadError(413, 'Файл по ссылке слишком большой')
      chunks.push(buffer)
      onProgress?.({ loadedBytes: size, totalBytes: total })
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

async function writeBodyLimited(
  response: Response,
  dest: string,
  maxBytes: number,
  idleTimeoutMs: number,
  signal: AbortSignal,
  onProgress?: (progress: UrlDownloadProgress) => void,
): Promise<number> {
  await mkdir(path.dirname(dest), { recursive: true })
  const total = headerTotal(response.headers)
  if (total !== null && total > maxBytes) {
    throw new UrlDownloadError(413, 'Файл по ссылке слишком большой')
  }
  if (!response.body) {
    throw new UrlDownloadError(400, 'Пустой ответ сервера')
  }
  const output = createWriteStream(dest)
  const reader = response.body.getReader()
  let size = 0
  try {
    while (true) {
      if (signal.aborted) throw new UrlDownloadError(499, 'Загрузка отменена')
      const idle = AbortSignal.timeout(idleTimeoutMs)
      const chunk = await Promise.race([
        reader.read(),
        new Promise<never>((_, reject) => {
          idle.addEventListener('abort', () => reject(new UrlDownloadError(504, 'Превышено время ожидания загрузки')), { once: true })
        }),
      ])
      if (chunk.done) break
      const buffer = Buffer.from(chunk.value)
      size += buffer.length
      if (size > maxBytes) throw new UrlDownloadError(413, 'Файл по ссылке слишком большой')
      if (!output.write(buffer)) {
        await new Promise<void>((resolve, reject) => {
          output.once('drain', resolve)
          output.once('error', reject)
        })
      }
      onProgress?.({ loadedBytes: size, totalBytes: total })
    }
    output.end()
    await finished(output)
    return size
  } catch (error) {
    output.destroy()
    await rm(dest, { force: true }).catch(() => undefined)
    throw error
  } finally {
    reader.releaseLock()
  }
}

function redirectTarget(current: URL, response: Response): URL | null {
  if (response.status < 300 || response.status >= 400) return null
  const location = response.headers.get('location')
  if (!location) throw new UrlDownloadError(400, 'Сервер вернул перенаправление без адреса')
  try {
    return new URL(location, current)
  } catch {
    throw new UrlDownloadError(400, 'Некорректный адрес перенаправления')
  }
}

export async function fetchWithSsrfGuard(
  rawUrl: string,
  options: UrlDownloadOptions,
): Promise<{ url: URL; response: Response }> {
  const fetchImpl = options.fetchImpl ?? fetch
  const allowLoopback = options.allowLoopback ?? loopbackDownloadAllowed()
  let current = await assertPublicHttpUrl(rawUrl, { lookup: options.lookup, allowLoopback })
  const timeoutMs = options.timeoutMs ?? URL_FILE_TIMEOUT_MS
  const headersTimeoutMs = options.headersTimeoutMs ?? URL_HEADERS_TIMEOUT_MS
  const deadline = AbortSignal.timeout(timeoutMs)
  const signal = mergeSignals([options.signal, deadline])

  for (let hop = 0; hop <= MAX_URL_REDIRECTS; hop += 1) {
    if (signal.aborted) throw new UrlDownloadError(499, 'Загрузка отменена')
    const headersTimeout = AbortSignal.timeout(headersTimeoutMs)
    let response: Response
    try {
      response = await fetchImpl(current, {
        method: 'GET',
        redirect: 'manual',
        signal: mergeSignals([signal, headersTimeout]),
        headers: {
          'User-Agent': 'uitrainer-studio',
          Accept: '*/*',
          ...options.headers,
        },
      })
    } catch (error) {
      if (options.signal?.aborted) throw new UrlDownloadError(499, 'Загрузка отменена')
      if (deadline.aborted || headersTimeout.aborted) {
        throw new UrlDownloadError(504, 'Превышено время ожидания загрузки')
      }
      const message = error instanceof Error ? error.message : String(error)
      log.warn('Не удалось скачать файл по ссылке', { host: current.hostname })
      throw new UrlDownloadError(400, /abort/i.test(message) ? 'Загрузка отменена' : 'Не удалось скачать файл по ссылке')
    }
    const next = redirectTarget(current, response)
    if (!next) return { url: current, response }
    current = await assertPublicHttpUrl(next, { lookup: options.lookup, allowLoopback })
  }
  throw new UrlDownloadError(400, 'Слишком много перенаправлений по ссылке')
}

function resultMeta(original: string, finalUrl: URL, response: Response): Omit<UrlDownloadResult, 'bytes'> {
  const fileName = filenameFromContentDisposition(response.headers.get('content-disposition'))
    ?? filenameFromUrl(finalUrl)
  return {
    url: original,
    finalUrl: finalUrl.toString(),
    status: response.status,
    headers: response.headers,
    fileName,
    contentType: response.headers.get('content-type'),
  }
}

function assertOk(response: Response): void {
  if (response.status === 401 || response.status === 403) {
    throw new UrlDownloadError(400, 'Ссылка недоступна или требует авторизации')
  }
  if (response.status === 404) {
    throw new UrlDownloadError(400, 'Файл по ссылке не найден')
  }
  if (response.status < 200 || response.status >= 300) {
    throw new UrlDownloadError(400, `Не удалось скачать файл по ссылке (HTTP ${response.status})`)
  }
}

export async function downloadUrlToBuffer(rawUrl: string, options: UrlDownloadOptions): Promise<UrlDownloadResult> {
  const { url, response } = await fetchWithSsrfGuard(rawUrl, options)
  assertOk(response)
  const timeoutMs = options.timeoutMs ?? URL_FILE_TIMEOUT_MS
  const signal = mergeSignals([options.signal, AbortSignal.timeout(timeoutMs)])
  const bytes = await readBodyLimited(
    response,
    options.maxBytes,
    options.idleTimeoutMs ?? URL_IDLE_TIMEOUT_MS,
    signal,
    options.onProgress,
  )
  if (bytes.length === 0) throw new UrlDownloadError(400, 'Пустой файл по ссылке')
  return { ...resultMeta(rawUrl, url, response), bytes }
}

export async function downloadUrlToFile(
  rawUrl: string,
  dest: string,
  options: UrlDownloadOptions,
): Promise<UrlDownloadFileResult> {
  const { url, response } = await fetchWithSsrfGuard(rawUrl, options)
  assertOk(response)
  const timeoutMs = options.timeoutMs ?? URL_VIDEO_TIMEOUT_MS
  const signal = mergeSignals([options.signal, AbortSignal.timeout(timeoutMs)])
  try {
    const sizeBytes = await writeBodyLimited(
      response,
      dest,
      options.maxBytes,
      options.idleTimeoutMs ?? URL_IDLE_TIMEOUT_MS,
      signal,
      options.onProgress,
    )
    if (sizeBytes <= 0) throw new UrlDownloadError(400, 'Пустой файл по ссылке')
    return { ...resultMeta(rawUrl, url, response), dest, sizeBytes }
  } catch (error) {
    await rm(dest, { force: true }).catch(() => undefined)
    throw error
  }
}

export function parseUrlList(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}
