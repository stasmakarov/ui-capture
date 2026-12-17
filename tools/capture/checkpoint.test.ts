import { existsSync } from 'node:fs'
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { CaptureBundle } from './types.ts'
import {
  CheckpointStore,
  discardUnstartedCapture,
  FINAL_CAPTURE_FILE,
  PARTIAL_CAPTURE_FILE,
  scheduleCheckpoint,
  writeFileAtomic,
} from './checkpoint.ts'
import { prepareCaptureDir } from './interactive.ts'

function bundle(title: string, actions = 1): CaptureBundle {
  return {
    id: 'urok-draft',
    title,
    description: 'Описание',
    sourceSite: 'https://example.com',
    startUrl: 'https://example.com/start',
    viewport: { width: 1280, height: 800 },
    capturedAt: '2026-12-17T10:00:00.000Z',
    screens: [
      {
        id: 's1',
        title: 'Старт',
        url: 'https://example.com/start',
        pageTitle: 'Старт',
        viewport: { width: 1280, height: 800 },
        screenshotFile: 'screens/s1.original.png',
        rrwebFile: 'screens/s1.rrweb.json',
        frozenHtmlFile: 'screens/s1.freeze.html',
        elements: [],
      },
      ...(actions > 1
        ? [{
            id: 's2',
            title: 'Дальше',
            url: 'https://example.com/next',
            pageTitle: 'Дальше',
            viewport: { width: 1280, height: 800 },
            screenshotFile: 'screens/s2.original.png',
            rrwebFile: 'screens/s2.rrweb.json',
            frozenHtmlFile: 'screens/s2.freeze.html',
            elements: [],
          }]
        : []),
    ],
    actions: Array.from({ length: actions }, (_, index) => ({
      screenId: index === 0 ? 's1' : 's2',
      kind: 'click' as const,
      confirm: null,
      value: '',
      hotspotId: `h${index + 1}`,
      selector: 'button.go',
      label: `Шаг ${index + 1}`,
      box: { x: 1, y: 2, width: 10, height: 10 },
      nextScreenId: index === 0 && actions > 1 ? 's2' : null,
      prelude: false,
    })),
    assets: [],
    preferredRender: 'auto',
    autoRenderMatchThreshold: 85,
  }
}

describe('промежуточная запись', () => {
  const roots: string[] = []

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
  })

  async function tempDir(): Promise<string> {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-checkpoint-'))
    roots.push(root)
    return root
  }

  it('подменяет файл целиком и не оставляет временный', async () => {
    const dir = await tempDir()
    const file = path.join(dir, PARTIAL_CAPTURE_FILE)
    await writeFile(file, 'OLD')
    let staged = ''
    await writeFileAtomic(file, 'NEW', async (tmp) => {
      staged = await readFile(tmp, 'utf8')
      expect(await readFile(file, 'utf8')).toBe('OLD')
      expect(tmp).not.toBe(file)
      expect(existsSync(tmp)).toBe(true)
    })
    expect(staged).toBe('NEW')
    expect(await readFile(file, 'utf8')).toBe('NEW')
    const temps = (await readdir(dir)).filter((name) => name.includes('.tmp'))
    expect(temps).toEqual([])
  })

  it('создаёт чекпоинт после старта и не пишет его до первого экрана', async () => {
    const dir = await tempDir()
    const store = new CheckpointStore(dir)
    scheduleCheckpoint(store, false, bundle('рано'))
    scheduleCheckpoint(store, true, { ...bundle('пусто'), screens: [] })
    await store.flush()
    expect(existsSync(path.join(dir, PARTIAL_CAPTURE_FILE))).toBe(false)
    scheduleCheckpoint(store, true, bundle('Старт'))
    await store.flush()
    const saved = JSON.parse(await readFile(path.join(dir, PARTIAL_CAPTURE_FILE), 'utf8')) as { title: string; status: string; screens: unknown[] }
    expect(saved).toMatchObject({ title: 'Старт', status: 'partial' })
    expect(saved.screens).toHaveLength(1)
    expect((await readdir(dir)).filter((name) => name.includes('.tmp'))).toEqual([])
  })

  it('сливает быстрые обновления в последний снимок', async () => {
    const dir = await tempDir()
    let release: () => void = () => undefined
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const titles: string[] = []
    const store = new CheckpointStore(dir, async (file, body) => {
      titles.push((JSON.parse(body) as { title: string }).title)
      if (titles.length === 1) {
        entered()
        await blocked
      }
      await writeFileAtomic(file, body)
    })
    store.schedule(bundle('один'))
    await started
    store.schedule(bundle('два'))
    store.schedule(bundle('три', 2))
    release()
    await store.flush()
    expect(titles).toEqual(['один', 'три'])
    const saved = JSON.parse(await readFile(path.join(dir, PARTIAL_CAPTURE_FILE), 'utf8')) as {
      title: string
      status: string
      actions: unknown[]
      screens: unknown[]
    }
    expect(saved.title).toBe('три')
    expect(saved.status).toBe('partial')
    expect(saved.actions).toHaveLength(2)
    expect(saved.screens).toHaveLength(2)
  })

  it('обновляет чекпоинт после отмены последнего шага', async () => {
    const dir = await tempDir()
    const store = new CheckpointStore(dir)
    store.schedule(bundle('до отмены', 2))
    await store.flush()
    const undone = bundle('после отмены', 1)
    store.schedule(undone)
    await store.flush()
    const saved = JSON.parse(await readFile(path.join(dir, PARTIAL_CAPTURE_FILE), 'utf8')) as {
      title: string
      actions: unknown[]
      screens: Array<{ id: string }>
    }
    expect(saved.title).toBe('после отмены')
    expect(saved.actions).toHaveLength(1)
    expect(saved.screens.map((screen) => screen.id)).toEqual(['s1'])
  })

  it('не роняет запись, если одна запись на диск не удалась', async () => {
    const dir = await tempDir()
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let failed = false
    const store = new CheckpointStore(dir, async (file, body) => {
      if (!failed) {
        failed = true
        throw new Error('disk full')
      }
      await writeFileAtomic(file, body)
    })
    expect(() => store.schedule(bundle('сбой'))).not.toThrow()
    await expect(store.flush()).resolves.toBeUndefined()
    expect(existsSync(path.join(dir, PARTIAL_CAPTURE_FILE))).toBe(false)
    store.schedule(bundle('снова'))
    await store.flush()
    const saved = JSON.parse(await readFile(path.join(dir, PARTIAL_CAPTURE_FILE), 'utf8')) as { title: string }
    expect(saved.title).toBe('снова')
    errors.mockRestore()
  })

  it('по нормальному завершению пишет capture.json и убирает черновик', async () => {
    const dir = await tempDir()
    const store = new CheckpointStore(dir)
    const finalBundle = bundle('готово', 2)
    store.schedule(bundle('черновик'))
    await store.finalize(finalBundle)
    expect(existsSync(path.join(dir, PARTIAL_CAPTURE_FILE))).toBe(false)
    const saved = JSON.parse(await readFile(path.join(dir, FINAL_CAPTURE_FILE), 'utf8')) as { title: string; status?: string }
    expect(saved).toEqual(finalBundle)
    expect(saved.status).toBeUndefined()
    store.schedule(bundle('поздно'))
    await store.flush()
    expect(existsSync(path.join(dir, PARTIAL_CAPTURE_FILE))).toBe(false)
    expect((await readdir(dir)).filter((name) => name.includes('.tmp'))).toEqual([])
  })

  it('до начала записи удаляет каталог и не оставляет черновик', async () => {
    const root = await tempDir()
    const captureDir = await prepareCaptureDir(root, 'demo')
    await mkdir(path.join(captureDir, 'screens'), { recursive: true })
    await writeFile(path.join(captureDir, PARTIAL_CAPTURE_FILE), '{"status":"partial"}')
    const store = new CheckpointStore(captureDir)
    await discardUnstartedCapture(captureDir, store)
    expect(existsSync(captureDir)).toBe(false)
    store.schedule(bundle('после отмены'))
    await store.flush()
    expect(existsSync(captureDir)).toBe(false)
  })

  it('дожидается текущей записи и только потом удаляет каталог', async () => {
    const root = await tempDir()
    const captureDir = await prepareCaptureDir(root, 'demo')
    let release: () => void = () => undefined
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    let entered: () => void = () => undefined
    const started = new Promise<void>((resolve) => {
      entered = resolve
    })
    const store = new CheckpointStore(captureDir, async (file, body) => {
      entered()
      await blocked
      await writeFileAtomic(file, body)
    })
    store.schedule(bundle('ещё пишется'))
    await started
    const done = discardUnstartedCapture(captureDir, store)
    release()
    await done
    expect(existsSync(captureDir)).toBe(false)
    store.schedule(bundle('после'))
    await store.flush()
    expect(existsSync(captureDir)).toBe(false)
  })
})
