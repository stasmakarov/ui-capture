import { existsSync, symlinkSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { parseLesson } from '../../shared/lesson.ts'
import { FINAL_CAPTURE_FILE, PARTIAL_CAPTURE_FILE } from '../capture/checkpoint.ts'
import type { CaptureAction, CaptureBundle, CaptureScreen } from '../capture/types.ts'
import {
  discardInterruptedCapture,
  listInterruptedCaptures,
  RecoveryHttpError,
  restoreInterruptedCapture,
} from './recovery.ts'
import { setActiveRecordingForTests, startStudio } from './server.ts'

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function screen(id = 's1'): CaptureScreen {
  return {
    id,
    title: id === 's1' ? 'Старт' : 'Дальше',
    url: `https://example.com/${id}`,
    pageTitle: 'Пример',
    viewport: { width: 1280, height: 800 },
    screenshotFile: `screens/${id}.original.png`,
    rrwebFile: `screens/${id}.rrweb.json`,
    frozenHtmlFile: `screens/${id}.freeze.html`,
    elements: [{
      hotspotId: 'h1',
      selector: 'button.go',
      kind: 'button',
      label: 'Дальше',
      box: { x: 8, y: 12, width: 90, height: 28 },
    }],
  }
}

function action(prelude = false): CaptureAction {
  return {
    screenId: 's1',
    kind: 'click',
    confirm: null,
    value: '',
    hotspotId: 'h1',
    selector: 'button.go',
    label: 'Дальше',
    box: { x: 8, y: 12, width: 90, height: 28 },
    nextScreenId: null,
    prelude,
  }
}

function bundle(id: string, title: string, capturedAt = '2026-12-17T10:00:00.000Z'): CaptureBundle {
  return {
    id,
    title,
    description: `Запись ${title}`,
    sourceSite: 'https://example.com',
    startUrl: 'https://example.com/start',
    viewport: { width: 1280, height: 800 },
    capturedAt,
    screens: [screen()],
    actions: [action(true), action(false)],
    assets: [],
    preferredRender: 'screenshot',
  }
}

async function plant(capturesDir: string, value: CaptureBundle): Promise<string> {
  const dir = path.join(capturesDir, value.id)
  await mkdir(path.join(dir, 'screens'), { recursive: true })
  for (const item of value.screens) {
    await writeFile(path.join(dir, 'screens', `${item.id}.original.png`), PNG)
    await writeFile(path.join(dir, 'screens', `${item.id}.freeze.html`), '<!DOCTYPE html><html><body><button class="go">Дальше</button></body></html>')
    await writeFile(path.join(dir, 'screens', `${item.id}.rrweb.json`), '{}')
  }
  await writeFile(path.join(dir, PARTIAL_CAPTURE_FILE), JSON.stringify({ ...value, status: 'partial' }, null, 2))
  return dir
}

describe('восстановление прерванной записи', () => {
  it('показывает только незавершённые черновики с экранами и собирает из них урок', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-recover-'))
    try {
      const captures = path.join(root, 'captures')
      const lessons = path.join(root, 'lessons')
      await mkdir(captures, { recursive: true })
      await mkdir(lessons, { recursive: true })
      const draft = await plant(captures, bundle('chernovik', 'Черновик урока', '2026-12-17T12:00:00.000Z'))
      const older = await plant(captures, bundle('starshiy', 'Старый черновик', '2026-12-17T09:00:00.000Z'))
      const finished = path.join(captures, 'gotovo')
      await mkdir(finished, { recursive: true })
      await writeFile(path.join(finished, FINAL_CAPTURE_FILE), JSON.stringify(bundle('gotovo', 'Готовый')))
      await writeFile(path.join(finished, PARTIAL_CAPTURE_FILE), JSON.stringify({ ...bundle('gotovo', 'Готовый'), status: 'partial' }))
      const empty = path.join(captures, 'pustoi')
      await mkdir(empty, { recursive: true })
      await writeFile(path.join(empty, PARTIAL_CAPTURE_FILE), JSON.stringify({ ...bundle('pustoi', 'Пустой'), screens: [], status: 'partial' }))
      await writeFile(path.join(captures, 'bityi.json'), '{')
      const active = await plant(captures, bundle('seichas', 'Идёт запись'))

      const listed = await listInterruptedCaptures(captures, 'seichas')
      expect(listed.map((item) => item.id)).toEqual(['chernovik', 'starshiy'])
      expect(listed[0]).toMatchObject({ title: 'Черновик урока', screens: 1, steps: 1 })
      expect(existsSync(path.join(finished, PARTIAL_CAPTURE_FILE))).toBe(false)
      expect(existsSync(active)).toBe(true)

      await expect(restoreInterruptedCapture({
        capturesDir: captures,
        lessonsDir: lessons,
        id: 'chernovik',
        recordingActive: true,
      })).rejects.toMatchObject({ status: 409 })
      expect(existsSync(path.join(draft, PARTIAL_CAPTURE_FILE))).toBe(true)

      const lesson = parseLesson(await restoreInterruptedCapture({
        capturesDir: captures,
        lessonsDir: lessons,
        id: 'chernovik',
        recordingActive: false,
      }))
      expect(lesson.id).toBe('chernovik')
      expect(lesson.title).toBe('Черновик урока')
      expect(lesson.screens).toHaveLength(1)
      expect(lesson.steps).toHaveLength(1)
      expect(lesson.steps[0]?.instruction).toContain('Дальше')
      expect(lesson.meta.defaultRenderMode).toBe('screenshot')
      expect(lesson.meta.generator).toBe('ui-trainer-capture-recovery')
      expect(existsSync(path.join(lessons, 'chernovik', 'lesson.json'))).toBe(true)
      expect(existsSync(path.join(lessons, 'chernovik', 'screens', 's1.html'))).toBe(true)
      expect(existsSync(path.join(lessons, 'chernovik', 'original', 's1.png'))).toBe(true)
      expect(existsSync(path.join(draft, PARTIAL_CAPTURE_FILE))).toBe(false)
      const finalized = JSON.parse(await readFile(path.join(draft, FINAL_CAPTURE_FILE), 'utf8')) as { status?: string; title: string }
      expect(finalized.title).toBe('Черновик урока')
      expect(finalized.status).toBeUndefined()
      const catalog = JSON.parse(await readFile(path.join(lessons, 'index.json'), 'utf8')) as Array<{ id: string }>
      expect(catalog.map((item) => item.id)).toContain('chernovik')
      expect(await listInterruptedCaptures(captures, null)).toEqual([
        expect.objectContaining({ id: 'seichas', screens: 1, steps: 1 }),
        expect.objectContaining({ id: 'starshiy', screens: 1, steps: 1 }),
      ])

      await expect(discardInterruptedCapture(captures, 'starshiy', true)).rejects.toMatchObject({ status: 409 })
      expect(existsSync(older)).toBe(true)
      await discardInterruptedCapture(captures, 'starshiy', false)
      expect(existsSync(older)).toBe(false)
      expect(existsSync(path.join(finished, FINAL_CAPTURE_FILE))).toBe(true)
      await expect(discardInterruptedCapture(captures, 'gotovo', false)).rejects.toMatchObject({ status: 404 })
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('не выпускает путь за каталог записей и не идёт по ссылке', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-recover-path-'))
    try {
      const captures = path.join(root, 'captures')
      const secretDir = path.join(root, 'captures-secret')
      const secret = path.join(secretDir, 'secret.txt')
      await mkdir(captures, { recursive: true })
      await mkdir(secretDir, { recursive: true })
      await writeFile(secret, 'secret')
      symlinkSync(secretDir, path.join(captures, 'evil-link'))
      const outside = ['../captures-secret', '..', '/etc/passwd', 'a/../../captures-secret', '.hidden', 'x']
      for (const id of outside) {
        await expect(discardInterruptedCapture(captures, id, false), id).rejects.toBeInstanceOf(RecoveryHttpError)
        await expect(restoreInterruptedCapture({
          capturesDir: captures,
          lessonsDir: path.join(root, 'lessons'),
          id,
          recordingActive: false,
        }), id).rejects.toBeInstanceOf(RecoveryHttpError)
      }
      await expect(discardInterruptedCapture(captures, 'evil-link', false)).rejects.toBeInstanceOf(RecoveryHttpError)
      expect(await readFile(secret, 'utf8')).toBe('secret')
      expect(existsSync(secretDir)).toBe(true)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('API восстановления записи', () => {
  const rootPromise = mkdtemp(path.join(tmpdir(), 'ui-recover-http-'))
  let root = ''
  let base = ''
  let secret = ''
  let origin = ''
  let close: () => Promise<void> = async () => undefined

  afterAll(async () => {
    setActiveRecordingForTests(null)
    await close()
    if (root) await rm(root, { recursive: true, force: true })
  })

  async function boot() {
    if (base) return
    root = await rootPromise
    const captures = path.join(root, 'captures')
    const lessons = path.join(root, 'lessons')
    await mkdir(captures, { recursive: true })
    await mkdir(lessons, { recursive: true })
    const secretDir = path.join(root, 'captures-secret')
    await mkdir(secretDir, { recursive: true })
    await writeFile(path.join(secretDir, 'secret.txt'), 'secret')
    await plant(captures, bundle('chernovik', 'Черновик урока'))
    await plant(captures, bundle('vtoroi', 'Второй черновик', '2026-12-17T08:00:00.000Z'))
    const studio = await startStudio({ port: 0, open: false, lessonsDir: lessons, capturesDir: captures })
    close = studio.close
    base = studio.url
    secret = studio.secret
    origin = new URL(base).origin
  }

  function headers(extra?: Record<string, string>): Record<string, string> {
    return { 'X-Studio-Secret': secret, Origin: origin, ...extra }
  }

  it('требует секрет и Origin, отдаёт 409 во время записи и не пускает обход пути', async () => {
    await boot()
    const captures = path.join(root, 'captures')
    const secretFile = path.join(root, 'captures-secret', 'secret.txt')

    const listed = await fetch(`${base}api/record/recoveries`)
    expect(listed.status).toBe(200)
    const items = await listed.json() as Array<{ id: string; title: string; screens: number; steps: number }>
    expect(items.map((item) => item.id).sort()).toEqual(['chernovik', 'vtoroi'])
    expect(items.find((item) => item.id === 'chernovik')).toMatchObject({
      title: 'Черновик урока',
      screens: 1,
      steps: 1,
    })

    const noSecret = await fetch(`${base}api/record/recoveries/chernovik/restore`, {
      method: 'POST',
      headers: { Origin: origin },
    })
    expect(noSecret.status).toBe(403)
    expect(await noSecret.json()).toMatchObject({ error: 'Нужен секрет этой студии' })

    const noOrigin = await fetch(`${base}api/record/recoveries/chernovik`, {
      method: 'DELETE',
      headers: { 'X-Studio-Secret': secret },
    })
    expect(noOrigin.status).toBe(403)
    expect(await noOrigin.json()).toMatchObject({ error: 'Запрос на изменение без Origin отклонён' })
    expect(existsSync(path.join(captures, 'chernovik', PARTIAL_CAPTURE_FILE))).toBe(true)

    setActiveRecordingForTests('drugaya')
    try {
      const blockedRestore = await fetch(`${base}api/record/recoveries/chernovik/restore`, {
        method: 'POST',
        headers: headers(),
      })
      expect(blockedRestore.status).toBe(409)
      const blockedDiscard = await fetch(`${base}api/record/recoveries/vtoroi`, {
        method: 'DELETE',
        headers: headers(),
      })
      expect(blockedDiscard.status).toBe(409)
      expect(existsSync(path.join(captures, 'chernovik', PARTIAL_CAPTURE_FILE))).toBe(true)
      expect(existsSync(path.join(captures, 'vtoroi'))).toBe(true)
      setActiveRecordingForTests('chernovik')
      const hidden = await fetch(`${base}api/record/recoveries`)
      const visible = await hidden.json() as Array<{ id: string }>
      expect(visible.map((item) => item.id)).toEqual(['vtoroi'])
    } finally {
      setActiveRecordingForTests(null)
    }

    const escaped = [
      `api/record/recoveries/${encodeURIComponent('../captures-secret')}`,
      `api/record/recoveries/${encodeURIComponent('../../captures-secret')}`,
      'api/record/recoveries/%2e%2e%2fcaptures-secret',
      'api/record/recoveries/%2e%2e',
    ]
    for (const pathname of escaped) {
      const denied = await fetch(`${base}${pathname}`, { method: 'DELETE', headers: headers() })
      expect([400, 404]).toContain(denied.status)
      expect(await readFile(secretFile, 'utf8')).toBe('secret')
    }

    const restored = await fetch(`${base}api/record/recoveries/chernovik/restore`, {
      method: 'POST',
      headers: headers(),
    })
    expect(restored.status).toBe(200)
    expect(await restored.json()).toMatchObject({ id: 'chernovik', title: 'Черновик урока', screens: 1, steps: 1 })
    const lesson = parseLesson(JSON.parse(await readFile(path.join(root, 'lessons', 'chernovik', 'lesson.json'), 'utf8')))
    expect(lesson.steps).toHaveLength(1)
    expect(existsSync(path.join(captures, 'chernovik', PARTIAL_CAPTURE_FILE))).toBe(false)
    expect(existsSync(path.join(captures, 'chernovik', FINAL_CAPTURE_FILE))).toBe(true)

    const removed = await fetch(`${base}api/record/recoveries/vtoroi`, { method: 'DELETE', headers: headers() })
    expect(removed.status).toBe(200)
    expect(existsSync(path.join(captures, 'vtoroi'))).toBe(false)
    expect(existsSync(path.join(captures, 'chernovik', FINAL_CAPTURE_FILE))).toBe(true)
    const left = await fetch(`${base}api/record/recoveries`)
    expect(await left.json()).toEqual([])
  })
})
