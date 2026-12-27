import { UrlDownloadError, downloadUrlToBuffer, parseHttpUrl, type UrlDownloadOptions } from './urlDownload.ts'

export type CloudKind = 'yandex' | 'gdrive' | 'hosting' | 'direct'

export type YandexDiskLink = {
  kind: 'yandex'
  publicKey: string
  path: string | null
}

export type GoogleDriveLink = {
  kind: 'gdrive'
  id: string
  resource: 'file' | 'folder'
}

export type ClassifiedUrl = {
  kind: CloudKind
  href: string
  yandex?: YandexDiskLink
  gdrive?: GoogleDriveLink
}

const YANDEX_HOSTS = new Set([
  'disk.yandex.ru',
  'disk.yandex.com',
  'disk.yandex.by',
  'disk.yandex.kz',
  'yadi.sk',
  'www.disk.yandex.ru',
  'www.disk.yandex.com',
])

const GDRIVE_HOSTS = new Set([
  'drive.google.com',
  'docs.google.com',
  'www.drive.google.com',
])

const HOSTING_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'rutube.ru',
  'www.rutube.ru',
  'vk.com',
  'www.vk.com',
  'vk.ru',
  'www.vk.ru',
  'vkvideo.ru',
  'www.vkvideo.ru',
  'm.vk.com',
  'vimeo.com',
  'www.vimeo.com',
  'dailymotion.com',
  'www.dailymotion.com',
  'ok.ru',
  'www.ok.ru',
]

export function classifyUrl(raw: string): ClassifiedUrl {
  const url = parseHttpUrl(raw)
  const host = url.hostname.toLowerCase()
  const yandex = parseYandexDiskUrl(url)
  if (yandex) return { kind: 'yandex', href: url.toString(), yandex }
  const gdrive = parseGoogleDriveUrl(url)
  if (gdrive) return { kind: 'gdrive', href: url.toString(), gdrive }
  if (isHostingHost(host)) return { kind: 'hosting', href: url.toString() }
  return { kind: 'direct', href: url.toString() }
}

export function isHostingHost(host: string): boolean {
  const value = host.toLowerCase()
  return HOSTING_HOSTS.some((item) => value === item || value.endsWith(`.${item}`))
}

export function parseYandexDiskUrl(raw: string | URL): YandexDiskLink | null {
  const url = typeof raw === 'string' ? parseHttpUrl(raw) : raw
  const host = url.hostname.toLowerCase()
  if (!YANDEX_HOSTS.has(host) && !host.endsWith('.disk.yandex.ru') && !host.endsWith('.yadi.sk')) {
    return null
  }
  const publicKey = url.toString()
  const parts = url.pathname.split('/').filter(Boolean)
  let path: string | null = null
  const dIndex = parts.findIndex((part) => part === 'd' || part === 'i')
  if (dIndex >= 0 && parts.length > dIndex + 2) {
    path = `/${parts.slice(dIndex + 2).map((part) => decodeURIComponent(part)).join('/')}`
  }
  return { kind: 'yandex', publicKey, path }
}

export function parseGoogleDriveUrl(raw: string | URL): GoogleDriveLink | null {
  const url = typeof raw === 'string' ? parseHttpUrl(raw) : raw
  const host = url.hostname.toLowerCase()
  if (!GDRIVE_HOSTS.has(host)) return null
  const folder = url.pathname.match(/\/(?:drive\/(?:u\/\d+\/)?folders|folders)\/([a-zA-Z0-9_-]+)/)
  if (folder?.[1]) return { kind: 'gdrive', id: folder[1], resource: 'folder' }
  const file = url.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/)
  if (file?.[1]) return { kind: 'gdrive', id: file[1], resource: 'file' }
  const id = url.searchParams.get('id')
  if (id && /^[a-zA-Z0-9_-]+$/.test(id)) {
    const resource = url.pathname.includes('folders') ? 'folder' : 'file'
    return { kind: 'gdrive', id, resource }
  }
  return null
}

export function yandexPublicApiUrl(link: YandexDiskLink, mode: 'meta' | 'download'): string {
  const endpoint = mode === 'download'
    ? 'https://cloud-api.yandex.net/v1/disk/public/resources/download'
    : 'https://cloud-api.yandex.net/v1/disk/public/resources'
  const url = new URL(endpoint)
  url.searchParams.set('public_key', link.publicKey)
  if (link.path) url.searchParams.set('path', link.path)
  if (mode === 'meta') {
    url.searchParams.set('limit', '100')
  }
  return url.toString()
}

export function googleDriveDownloadUrl(fileId: string, confirm?: string): string {
  const url = new URL('https://drive.google.com/uc')
  url.searchParams.set('export', 'download')
  url.searchParams.set('id', fileId)
  if (confirm) url.searchParams.set('confirm', confirm)
  return url.toString()
}

export function googleDriveUserContentUrl(fileId: string, confirm?: string): string {
  const url = new URL('https://drive.usercontent.google.com/download')
  url.searchParams.set('id', fileId)
  url.searchParams.set('export', 'download')
  url.searchParams.set('confirm', confirm ?? 't')
  return url.toString()
}

type YandexResource = {
  type?: string
  name?: string
  mime_type?: string
  file?: string
  path?: string
  public_url?: string
  _embedded?: { items?: YandexResource[]; total?: number }
}

type YandexDownload = { href?: string }

async function readJson<T>(rawUrl: string, options: UrlDownloadOptions): Promise<T> {
  const downloaded = await downloadUrlToBuffer(rawUrl, { ...options, maxBytes: Math.min(options.maxBytes, 4 * 1024 * 1024) })
  try {
    return JSON.parse(downloaded.bytes.toString('utf8')) as T
  } catch {
    throw new UrlDownloadError(400, 'Не удалось разобрать ответ облачного хранилища')
  }
}

export async function resolveYandexDownloadUrl(
  link: YandexDiskLink,
  options: UrlDownloadOptions,
): Promise<{ href: string; name: string | null; type: string | null }> {
  try {
    const payload = await readJson<YandexDownload>(yandexPublicApiUrl(link, 'download'), options)
    if (!payload.href) throw new UrlDownloadError(400, 'Яндекс Диск не вернул ссылку на скачивание')
    let name: string | null = null
    let type: string | null = null
    try {
      const meta = await readJson<YandexResource>(yandexPublicApiUrl(link, 'meta'), options)
      name = typeof meta.name === 'string' ? meta.name : null
      type = typeof meta.type === 'string' ? meta.type : null
    } catch {
      /* имя не обязательно */
    }
    return { href: payload.href, name, type }
  } catch (error) {
    if (error instanceof UrlDownloadError) {
      if (error.status === 400 && /авторизац|не найден|HTTP 404|HTTP 403|HTTP 401/.test(error.message)) {
        throw new UrlDownloadError(400, 'Файл или папка на Яндекс Диске недоступны. Проверьте, что ссылка публичная.')
      }
      throw error
    }
    throw new UrlDownloadError(400, 'Не удалось открыть ссылку Яндекс Диска')
  }
}

export async function listYandexFolderFiles(
  link: YandexDiskLink,
  options: UrlDownloadOptions,
): Promise<Array<{ name: string; path: string; mime: string | null }>> {
  const meta = await readJson<YandexResource>(yandexPublicApiUrl(link, 'meta'), options)
  if (meta.type !== 'dir') return []
  const items = meta._embedded?.items ?? []
  return items
    .filter((item) => item.type === 'file' && typeof item.name === 'string')
    .map((item) => ({
      name: item.name!,
      path: typeof item.path === 'string' ? item.path : `/${item.name}`,
      mime: typeof item.mime_type === 'string' ? item.mime_type : null,
    }))
}

function extractConfirmToken(html: string, headers: Headers): string | null {
  const cookie = headers.get('set-cookie') ?? ''
  const cookieMatch = cookie.match(/download_warning[^=]*=([^;]+)/i)
  if (cookieMatch?.[1]) return cookieMatch[1]
  const confirm = html.match(/confirm=([0-9A-Za-z_-]+)/)
  if (confirm?.[1] && confirm[1] !== 't') return confirm[1]
  const uuid = html.match(/name="uuid"\s+value="([^"]+)"/)
  if (uuid?.[1]) return 't'
  if (/confirm=t/.test(html) || /download_warning/.test(html)) return 't'
  return null
}

function looksLikeHtml(bytes: Buffer, contentType: string | null): boolean {
  const type = (contentType ?? '').toLowerCase()
  if (type.includes('text/html')) return true
  const head = bytes.subarray(0, 80).toString('utf8').trim().toLowerCase()
  return head.startsWith('<!doctype html') || head.startsWith('<html')
}

export async function downloadGoogleDriveFile(
  fileId: string,
  options: UrlDownloadOptions,
): Promise<{ bytes: Buffer; fileName: string | null; contentType: string | null }> {
  const first = await downloadUrlToBuffer(googleDriveDownloadUrl(fileId), options)
  if (!looksLikeHtml(first.bytes, first.contentType)) {
    return { bytes: first.bytes, fileName: first.fileName, contentType: first.contentType }
  }
  const html = first.bytes.toString('utf8')
  if (/accounts\.google\.com|Sign in|войдите|нужен доступ|Request access/i.test(html)) {
    throw new UrlDownloadError(400, 'Файл Google Диска закрыт. Откройте доступ по ссылке.')
  }
  const token = extractConfirmToken(html, first.headers) ?? 't'
  const second = await downloadUrlToBuffer(googleDriveUserContentUrl(fileId, token), options)
  if (looksLikeHtml(second.bytes, second.contentType)) {
    throw new UrlDownloadError(400, 'Не удалось скачать файл с Google Диска. Проверьте, что ссылка публичная.')
  }
  return { bytes: second.bytes, fileName: second.fileName ?? first.fileName, contentType: second.contentType }
}

export type DriveFolderItem = { id: string; name: string }

export function parseGoogleDriveFolderHtml(html: string): DriveFolderItem[] {
  const items: DriveFolderItem[] = []
  const seen = new Set<string>()
  const patterns = [
    /\/file\/d\/([a-zA-Z0-9_-]{10,})/g,
    /data-id="([a-zA-Z0-9_-]{10,})"/g,
    /\["([a-zA-Z0-9_-]{25,})",\["([^"]+)"/g,
  ]
  for (const pattern of patterns) {
    for (const match of html.matchAll(pattern)) {
      const id = match[1]
      if (!id || seen.has(id)) continue
      seen.add(id)
      items.push({ id, name: match[2] ?? id })
    }
  }
  const named = [...html.matchAll(/flip-entry-title">([^<]+)<[\s\S]{0,200}?\/file\/d\/([a-zA-Z0-9_-]+)/g)]
  for (const match of named) {
    const id = match[2]
    const name = match[1]
    if (!id) continue
    const existing = items.find((item) => item.id === id)
    if (existing && name) existing.name = name
    else if (!seen.has(id)) {
      seen.add(id)
      items.push({ id, name: name ?? id })
    }
  }
  return items
}

export async function listGoogleDriveFolder(
  folderId: string,
  options: UrlDownloadOptions,
): Promise<DriveFolderItem[]> {
  const viewUrl = `https://drive.google.com/embeddedfolderview?id=${encodeURIComponent(folderId)}#list`
  const downloaded = await downloadUrlToBuffer(viewUrl, { ...options, maxBytes: 8 * 1024 * 1024 })
  const html = downloaded.bytes.toString('utf8')
  if (/accounts\.google\.com|ServiceLogin|нужен доступ|Request access/i.test(html) && !/flip-entry|file\/d\//.test(html)) {
    throw new UrlDownloadError(400, 'Папка Google Диска закрыта. Откройте доступ по ссылке.')
  }
  const items = parseGoogleDriveFolderHtml(html)
  if (items.length === 0) {
    throw new UrlDownloadError(400, 'Не удалось прочитать папку Google Диска. Проверьте, что она публичная и содержит файлы.')
  }
  return items
}
