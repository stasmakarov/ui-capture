import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildPackageBytes, collectLessonFiles } from '../package/lessonPackage.ts'
import { packHtml } from '../pack/packHtml.ts'
import { assertApiCompatible, fetchPlatformVersion, type PlatformVersionInfo } from './apiVersion.ts'
import { legacyPlatformFile, platformFile } from './platformFile.ts'

/** Связь студии с платформой (M2): токен студии, сервер и курс, выданные по тикету с платформы. */
export type PlatformLink = {
  server: string
  token: string
  username: string
  displayName: string | null
  courseId: string | null
  courseTitle: string | null
  expiresAt: string | null
  linkedAt: string
}

export type PublicPlatformLink = Omit<PlatformLink, 'token'> & { connected: true }

export type PublishResult = {
  lessonId: string
  externalId: string
  title: string
  status: string
  versionId: string
  versionNo: number
  newLesson: boolean
  url: string
  adminUrl: string
}

export { legacyPlatformFile, platformFile } from './platformFile.ts'

async function fileExists(file: string): Promise<boolean> {
  try {
    await stat(file)
    return true
  } catch {
    return false
  }
}

/** Переносит токен из lessons/.studio-platform.json в папку данных. Если новый файл уже есть, старый удаляется. */
export async function migratePlatformFile(lessonsDir: string): Promise<void> {
  const next = platformFile(lessonsDir)
  const legacy = legacyPlatformFile(lessonsDir)
  if (path.resolve(next) === path.resolve(legacy)) return
  if (!(await fileExists(legacy))) return
  if (!(await fileExists(next))) {
    await mkdir(path.dirname(next), { recursive: true })
    await rename(legacy, next)
    if (process.platform !== 'win32') await chmod(next, 0o600).catch(() => undefined)
    return
  }
  await rm(legacy, { force: true })
}

export function normalizeServer(value: string): string {
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw new Error('server должен быть адресом платформы, например http://localhost:8090')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('server должен быть http или https')
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
}

export async function readPlatformLink(lessonsDir: string): Promise<PlatformLink | null> {
  await migratePlatformFile(lessonsDir)
  try {
    const parsed = JSON.parse(await readFile(platformFile(lessonsDir), 'utf8')) as PlatformLink
    if (!parsed.server || !parsed.token) return null
    return { ...parsed, displayName: parsed.displayName ?? null }
  } catch {
    return null
  }
}

export function publicLink(link: PlatformLink | null): PublicPlatformLink | { connected: false } {
  if (!link) return { connected: false }
  const { token, ...rest } = link
  return { ...rest, connected: true, displayName: rest.displayName ?? null }
}

export async function savePlatformLink(lessonsDir: string, link: PlatformLink): Promise<void> {
  await migratePlatformFile(lessonsDir)
  const file = platformFile(lessonsDir)
  await mkdir(path.dirname(file), { recursive: true })
  if (process.platform === 'win32') {
    await writeFile(file, JSON.stringify(link, null, 2))
  } else {
    await writeFile(file, JSON.stringify(link, null, 2), { mode: 0o600 })
    await chmod(file, 0o600).catch(() => undefined)
  }
  await rm(legacyPlatformFile(lessonsDir), { force: true })
}

export async function forgetPlatformLink(lessonsDir: string): Promise<void> {
  await rm(platformFile(lessonsDir), { force: true })
  await rm(legacyPlatformFile(lessonsDir), { force: true })
}

async function errorText(response: Response): Promise<string> {
  const text = await response.text()
  try {
    const parsed = JSON.parse(text) as { error?: string }
    if (parsed.error) return parsed.error
  } catch {
    /* не JSON */
  }
  return text.slice(0, 300) || `HTTP ${response.status}`
}

export async function checkPlatformApi(server: string): Promise<PlatformVersionInfo | null> {
  const info = await fetchPlatformVersion(server)
  assertApiCompatible(info)
  return info
}

/** Обменять одноразовый тикет из ссылки uitrainer://new на токен студии и запомнить его. */
export async function exchangeTicket(
  lessonsDir: string,
  serverValue: string,
  ticket: string,
  course?: string | null,
  studioPort?: number,
): Promise<PlatformLink> {
  const server = normalizeServer(serverValue)
  if (!ticket.trim()) throw new Error('Нет тикета')
  const body: { ticket: string; port?: number } = { ticket: ticket.trim() }
  if (studioPort != null) body.port = studioPort
  const response = await fetch(`${server}/api/studio/exchange`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new Error(`Платформа не приняла тикет: ${await errorText(response)}`)
  const payload = await response.json() as { token: string; username: string; displayName?: string | null; courseId: string | null; courseTitle: string | null; expiresAt: string | null }
  const link: PlatformLink = {
    server,
    token: payload.token,
    username: payload.username,
    displayName: payload.displayName?.trim() || payload.username,
    courseId: payload.courseId ?? (course?.trim() || null),
    courseTitle: payload.courseTitle ?? null,
    expiresAt: payload.expiresAt ?? null,
    linkedAt: new Date().toISOString(),
  }
  await savePlatformLink(lessonsDir, link)
  await checkPlatformApi(server)
  return link
}

/** Привязать студию токеном, выпущенным вручную на экране «Мои токены студии». */
export async function loginWithToken(lessonsDir: string, serverValue: string, token: string, course?: string | null): Promise<PlatformLink> {
  const server = normalizeServer(serverValue)
  const response = await fetch(`${server}/api/studio/whoami`, { headers: { Authorization: `Bearer ${token.trim()}` } })
  if (!response.ok) throw new Error(`Токен не подошёл: ${await errorText(response)}`)
  const payload = await response.json() as { username: string; displayName?: string | null }
  const link: PlatformLink = {
    server,
    token: token.trim(),
    username: payload.username,
    displayName: payload.displayName?.trim() || payload.username,
    courseId: course?.trim() || null,
    courseTitle: null,
    expiresAt: null,
    linkedAt: new Date().toISOString(),
  }
  await savePlatformLink(lessonsDir, link)
  await checkPlatformApi(server)
  return link
}

/** Собрать пакет урока для платформы: файлы урока + trainer.html этого урока (для предпросмотра на платформе). */
export async function buildPublishPackage(lessonsDir: string, id: string, options: { withTrainer?: boolean } = {}): Promise<Uint8Array> {
  const files = await collectLessonFiles(path.join(lessonsDir, id))
  if (options.withTrainer !== false) {
    const dir = await mkdtemp(path.join(tmpdir(), 'uitrainer-publish-'))
    try {
      const outFile = path.join(dir, 'trainer.html')
      await packHtml({ lessonsDir, outFile, ids: [id] })
      files.set('trainer.html', new Uint8Array(await readFile(outFile)))
    } catch {
      /* без trainer.html предпросмотр на платформе недоступен, но урок принимается */
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  return buildPackageBytes(files, new Date().toISOString())
}

/** «Опубликовать на сервер»: .lesson.zip → POST /api/lessons/import; status из ответа (черновик или опубликованный). */
export async function publishLesson(lessonsDir: string, id: string, options: { withTrainer?: boolean; studioVersion?: string } = {}): Promise<PublishResult> {
  const link = await readPlatformLink(lessonsDir)
  if (!link) throw new Error('Студия не связана с платформой. Нажмите «Записать в студии» в кабинете платформы или выполните npx uitrainer platform-login')
  const bytes = await buildPublishPackage(lessonsDir, id, options)
  const headers: Record<string, string> = {
    'Content-Type': 'application/zip',
    Authorization: `Bearer ${link.token}`,
    'X-Studio-Version': options.studioVersion ?? '0.7.0',
  }
  if (link.courseId) headers['X-Course-Id'] = link.courseId
  const response = await fetch(`${link.server}/api/lessons/import`, { method: 'POST', headers, body: Buffer.from(bytes) })
  if (!response.ok) throw new Error(`Платформа отклонила пакет (${response.status}): ${await errorText(response)}`)
  const payload = await response.json() as Omit<PublishResult, 'adminUrl'>
  return { ...payload, adminUrl: `${link.server}${payload.url}` }
}
