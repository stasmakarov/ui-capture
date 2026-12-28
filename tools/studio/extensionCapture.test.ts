import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CheckpointStore, withTimeout } from '../capture/checkpoint.ts'
import { ExtensionCaptureSession } from './extensionCapture.ts'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

function screen(url: string, fingerprint: string) {
  return {
    title: 'Вход',
    url,
    pageTitle: 'Вход',
    viewport: { width: 1280, height: 800 },
    scroll: { x: 0, y: 0 },
    screenshotPngBase64: PNG,
    frozenHtml: '<!DOCTYPE html><html><body><input type="password"></body></html>',
    rrweb: { id: 1 },
    elements: [],
    fingerprint,
  }
}

describe('сборка записи вкладки', () => {
  it('пишет capture.json, маскирует пароль и собирает шаги fill/click/select', async () => {
    const capturesDir = await mkdtemp(path.join(tmpdir(), 'ui-ext-cap-'))
    roots.push(capturesDir)
    const session = await ExtensionCaptureSession.open({
      capturesDir,
      lessonId: 'vkladka',
      lessonName: 'Вкладка',
      mode: 'auto',
    })
    await session.addScreen(screen('https://example.test/login', 'a'), { start: true })
    session.ingestEvent({
      id: 'e1',
      type: 'click',
      described: {
        hotspotId: 'go',
        selector: '#go',
        kind: 'button',
        label: 'Войти',
        box: { x: 1, y: 2, width: 3, height: 4 },
      },
      value: '',
      confirm: null,
      changedInputs: [
        {
          described: {
            hotspotId: 'pw',
            selector: '#pw',
            kind: 'input',
            label: 'Пароль',
            box: { x: 0, y: 0, width: 10, height: 10 },
            inputType: 'password',
          },
          value: 's3cret-live',
        },
        {
          described: {
            hotspotId: 'name',
            selector: '#name',
            kind: 'input',
            label: 'Имя',
            box: { x: 0, y: 0, width: 10, height: 10 },
            inputType: 'text',
          },
          value: 'ann',
        },
      ],
    })
    session.ingestEvent({
      id: 'e2',
      type: 'select',
      described: {
        hotspotId: 'role',
        selector: '#role',
        kind: 'select',
        label: 'Роль',
        box: { x: 0, y: 0, width: 10, height: 10 },
      },
      value: 'admin',
      text: 'Админ',
      confirm: null,
      changedInputs: [],
    })
    const captureDir = await session.finalize()
    const raw = await readFile(path.join(captureDir, 'capture.json'), 'utf8')
    expect(raw).not.toContain('s3cret-live')
    const bundle = JSON.parse(raw) as {
      screens: Array<{ screenshotFile: string; frozenHtmlFile: string; rrwebFile: string }>
      actions: Array<{ kind: string; value: string; text?: string }>
    }
    expect(bundle.screens).toHaveLength(1)
    expect(bundle.screens[0]?.screenshotFile).toBe('screens/s1.original.png')
    expect(bundle.actions.map((item) => item.kind)).toEqual(['fill', 'click', 'select'])
    expect(bundle.actions[0]?.value).toBe('ann')
    expect(bundle.actions[2]?.text).toBe('Админ')
    await expect(readFile(path.join(captureDir, 'screens/s1.original.png'))).resolves.toBeTruthy()
  })

  it('не записывает события и экраны во время паузы', async () => {
    const capturesDir = await mkdtemp(path.join(tmpdir(), 'ui-ext-cap-pause-'))
    roots.push(capturesDir)
    const session = await ExtensionCaptureSession.open({
      capturesDir,
      lessonId: 'pause-test',
      lessonName: 'Пауза',
      mode: 'auto',
    })
    await session.addScreen(screen('https://example.test/step1', 'a'), { start: true })
    session.paused = true
    const skipped = session.ingestEvent({
      id: 'paused-e1',
      type: 'click',
      described: { hotspotId: 'btn', selector: '#btn', kind: 'button', label: 'Кнопка', box: { x: 0, y: 0, width: 10, height: 10 } },
      value: '',
      confirm: null,
      changedInputs: [],
    })
    expect(skipped).toEqual([])
    expect(session.shouldAdoptScreen(screen('https://example.test/step2', 'b'))).toBe(false)

    session.paused = false
    const recorded = session.ingestEvent({
      id: 'resumed-e2',
      type: 'click',
      described: { hotspotId: 'btn', selector: '#btn', kind: 'button', label: 'Кнопка', box: { x: 0, y: 0, width: 10, height: 10 } },
      value: '',
      confirm: null,
      changedInputs: [],
    })
    expect(recorded).toHaveLength(1)
    expect(session.shouldAdoptScreen(screen('https://example.test/step2', 'b'))).toBe(true)
    await session.discard()
  })

  it('withTimeout и CheckpointStore.abandon не виснут при заблокированном диске', async () => {
    await expect(withTimeout(new Promise(() => undefined), 30, 'Диск не отвечает')).rejects.toThrow('Диск не отвечает')
    const capturesDir = await mkdtemp(path.join(tmpdir(), 'ui-ext-cap-hang-'))
    roots.push(capturesDir)
    const hangingStore = new CheckpointStore(capturesDir, () => new Promise(() => undefined), 40)
    hangingStore.schedule({
      id: 'hang',
      title: 'Hang',
      description: '',
      sourceSite: '',
      startUrl: 'https://example.test',
      viewport: { width: 1280, height: 800 },
      capturedAt: new Date().toISOString(),
      screens: [],
      actions: [],
      assets: [],
    })
    const startedAt = Date.now()
    await hangingStore.abandon(50)
    expect(Date.now() - startedAt).toBeLessThan(500)
  })
})
