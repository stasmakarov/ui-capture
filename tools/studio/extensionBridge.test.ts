import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { startStudio } from './server.ts'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const root = await mkdtemp(path.join(tmpdir(), 'ui-ext-bridge-'))

type Command = { id: string; type: string; tabId?: number }

async function fakeExtension(base: string, token: string, stop: { current: boolean }) {
  const headers = { 'X-Extension-Pairing': token, 'Content-Type': 'application/json' }
  await fetch(`${base}api/extension/hello`, { method: 'POST', headers, body: '{}' })
  while (!stop.current) {
    const response = await fetch(`${base}api/extension/commands`, { headers })
    if (!response.ok) {
      await new Promise((resolve) => setTimeout(resolve, 50))
      continue
    }
    const payload = await response.json() as { commands?: Command[] }
    for (const command of payload.commands ?? []) {
      if (command.type === 'listTabs') {
        await fetch(`${base}api/extension/tabs`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            tabs: [
              { tabId: 7, title: 'Вход', url: 'https://example.test/login', active: true },
              { tabId: 8, title: 'Расширения', url: 'chrome://extensions', active: false },
            ],
          }),
        })
      }
      if (command.type === 'start') {
        await fetch(`${base}api/extension/screen`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            start: true,
            title: 'Вход',
            url: 'https://example.test/login',
            pageTitle: 'Вход',
            viewport: { width: 1280, height: 800 },
            screenshotPngBase64: PNG,
            frozenHtml: '<!DOCTYPE html><html><body></body></html>',
            rrweb: { id: 1 },
            elements: [],
            fingerprint: 'start',
          }),
        })
      }
    }
  }
}

describe('мост расширения студии', () => {
  let close: () => Promise<void> = async () => undefined

  afterAll(async () => {
    await close()
    await rm(root, { recursive: true, force: true })
  })

  it('проверяет токен, отдаёт вкладки, пишет шаги без пароля и собирает capture.json', async () => {
    const lessons = path.join(root, 'lessons')
    const captures = path.join(root, 'captures')
    const studio = await startStudio({ port: 0, open: false, lessonsDir: lessons, capturesDir: captures })
    close = studio.close
    const origin = new URL(studio.url).origin
    const studioHeaders = { 'X-Studio-Secret': studio.secret, Origin: origin, 'Content-Type': 'application/json' }

    const deniedPair = await fetch(`${studio.url}api/extension/pair`, { headers: { Origin: 'http://evil.example' } })
    expect(deniedPair.status).toBe(403)
    expect(await deniedPair.text()).not.toContain('token')

    const pairResponse = await fetch(`${studio.url}api/extension/pair`)
    expect(pairResponse.status).toBe(200)
    const pair = await pairResponse.json() as { token: string; port: number }
    expect(pair.token).toMatch(/^[a-f0-9]+$/)
    expect(studio.url).not.toContain(pair.token)

    const stolen = await fetch(`${studio.url}api/extension/tabs`, {
      method: 'POST',
      headers: { Origin: 'http://evil.example', 'Content-Type': 'application/json', 'X-Extension-Pairing': pair.token },
      body: JSON.stringify({ tabs: [{ tabId: 1, title: 'secret', url: 'https://example.test' }] }),
    })
    expect(stolen.status).toBe(403)

    const wrong = await fetch(`${studio.url}api/extension/hello`, {
      method: 'POST',
      headers: { 'X-Extension-Pairing': '00'.repeat(24), 'Content-Type': 'application/json' },
      body: '{}',
    })
    expect(wrong.status).toBe(403)

    const stop = { current: false }
    const worker = fakeExtension(studio.url, pair.token, stop)
    await new Promise((resolve) => setTimeout(resolve, 50))

    const refresh = await fetch(`${studio.url}api/extension/tabs/refresh`, { method: 'POST', headers: studioHeaders })
    expect(refresh.status).toBe(200)
    const listed = await refresh.json() as { tabs: Array<{ tabId: number; recordable: boolean; active: boolean }> }
    expect(listed.tabs.find((tab) => tab.tabId === 7)?.recordable).toBe(true)
    expect(listed.tabs.find((tab) => tab.tabId === 7)?.active).toBe(true)
    expect(listed.tabs.find((tab) => tab.tabId === 8)?.recordable).toBe(false)

    const started = await fetch(`${studio.url}api/extension/record/start`, {
      method: 'POST',
      headers: studioHeaders,
      body: JSON.stringify({ tabId: 7, lessonName: 'Вкладка моста', mode: 'screenshot' }),
    })
    expect(started.status).toBe(200)
    const startedBody = await started.json() as { lessonId: string }

    const eventHeaders = { 'X-Extension-Pairing': pair.token, 'Content-Type': 'application/json' }
    const filled = await fetch(`${studio.url}api/extension/event`, {
      method: 'POST',
      headers: eventHeaders,
      body: JSON.stringify({
        id: 'evt-1',
        type: 'fill',
        described: {
          hotspotId: 'pw',
          selector: '#pw',
          kind: 'input',
          label: 'Пароль',
          box: { x: 0, y: 0, width: 10, height: 10 },
          inputType: 'password',
        },
        value: 's3cret-bridge',
        confirm: 'enter',
        changedInputs: [],
      }),
    })
    expect(filled.status).toBe(200)
    const filledBody = await filled.json() as { steps: Array<{ value: string }> }
    expect(filledBody.steps[0]?.value).toBe('')
    expect(JSON.stringify(filledBody)).not.toContain('s3cret-bridge')

    const stopped = await fetch(`${studio.url}api/record/stop`, { method: 'POST', headers: studioHeaders })
    stop.current = true
    await worker.catch(() => undefined)
    const captureRaw = await readFile(path.join(captures, startedBody.lessonId, 'capture.json'), 'utf8')
    expect(captureRaw).not.toContain('s3cret-bridge')
    expect(captureRaw).toContain('screens/s1.original.png')
    if (stopped.ok) {
      const lesson = await stopped.json() as { id?: string }
      expect(lesson.id).toBe(startedBody.lessonId)
    }
  })

  it('мгновенно возвращает ошибку старта из расширения без ожидания 20 с', async () => {
    const lessons = path.join(root, 'lessons-err')
    const captures = path.join(root, 'captures-err')
    const studio = await startStudio({ port: 0, open: false, lessonsDir: lessons, capturesDir: captures })
    const prevClose = close
    close = async () => {
      await studio.close()
      await prevClose()
    }
    const origin = new URL(studio.url).origin
    const studioHeaders = { 'X-Studio-Secret': studio.secret, Origin: origin, 'Content-Type': 'application/json' }
    const pair = await (await fetch(studio.url + 'api/extension/pair')).json() as { token: string }
    const extHeaders = { 'X-Extension-Pairing': pair.token, 'Content-Type': 'application/json' }

    await fetch(studio.url + 'api/extension/hello', { method: 'POST', headers: extHeaders, body: '{}' })

    const stop = { current: false }
    const worker = (async () => {
      while (!stop.current) {
        const res = await fetch(studio.url + 'api/extension/commands', { headers: extHeaders })
        if (!res.ok) break
        const payload = await res.json() as { commands?: Command[] }
        for (const cmd of payload.commands ?? []) {
          if (cmd.type === 'start') {
            await fetch(studio.url + 'api/extension/error', {
              method: 'POST',
              headers: extHeaders,
              body: JSON.stringify({ phase: 'start', tabId: cmd.tabId, message: 'Защищенная страница Chrome' }),
            })
          }
        }
      }
    })()

    const startedAt = Date.now()
    const failed = await fetch(studio.url + 'api/extension/record/start', {
      method: 'POST',
      headers: studioHeaders,
      body: JSON.stringify({ tabId: 9, lessonName: 'Ошибка вкладки', mode: 'auto' }),
    })
    const elapsed = Date.now() - startedAt
    stop.current = true
    await worker.catch(() => undefined)

    expect(failed.status).toBe(409)
    expect(elapsed).toBeLessThan(3_000)
    const body = await failed.json() as { error?: string }
    expect(body.error).toContain('Защищенная страница Chrome')
  })

  it('поддерживает старт, паузу, продолжение и остановку записи прямо из расширения', async () => {
    const lessons = path.join(root, 'lessons-ext-ctrl')
    const captures = path.join(root, 'captures-ext-ctrl')
    const studio = await startStudio({ port: 0, open: false, lessonsDir: lessons, capturesDir: captures })
    const prevClose = close
    close = async () => {
      await studio.close()
      await prevClose()
    }
    const pair = await (await fetch(studio.url + 'api/extension/pair')).json() as { token: string }
    const extHeaders = { 'X-Extension-Pairing': pair.token, 'Content-Type': 'application/json' }

    const started = await fetch(studio.url + 'api/extension/record/start-from-extension', {
      method: 'POST',
      headers: extHeaders,
      body: JSON.stringify({ tabId: 12, title: 'Кабинет', url: 'https://example.test/dashboard' }),
    })
    expect(started.status).toBe(200)
    const startedBody = await started.json() as { ok: boolean; lessonId: string }
    expect(startedBody.ok).toBe(true)

    const startScreen = await fetch(studio.url + 'api/extension/screen', {
      method: 'POST',
      headers: extHeaders,
      body: JSON.stringify({
        start: true,
        title: 'Кабинет',
        url: 'https://example.test/dashboard',
        pageTitle: 'Кабинет',
        viewport: { width: 1280, height: 800 },
        screenshotPngBase64: PNG,
        frozenHtml: '<!DOCTYPE html><html><body></body></html>',
        rrweb: { id: 1 },
        elements: [],
        fingerprint: 'dash-1',
      }),
    })
    expect(startScreen.status).toBe(200)

    const state1 = await (await fetch(studio.url + 'api/record/state')).json() as { active: boolean; source: string; paused: boolean }
    expect(state1.active).toBe(true)
    expect(state1.source).toBe('extension')
    expect(state1.paused).toBe(false)

    const pauseRes = await fetch(studio.url + 'api/extension/record/pause', { method: 'POST', headers: extHeaders, body: '{}' })
    expect(pauseRes.status).toBe(200)

    const skippedEvt = await fetch(studio.url + 'api/extension/event', {
      method: 'POST',
      headers: extHeaders,
      body: JSON.stringify({
        id: 'evt-paused',
        type: 'click',
        described: { hotspotId: 'a', selector: '#a', kind: 'button', label: 'A', box: { x: 0, y: 0, width: 10, height: 10 } },
        value: '',
        confirm: null,
        changedInputs: [],
      }),
    })
    expect(skippedEvt.status).toBe(200)
    const skippedBody = await skippedEvt.json() as { steps: unknown[]; totalSteps: number; paused?: boolean }
    expect(skippedBody.steps).toEqual([])
    expect(skippedBody.totalSteps).toBe(0)
    expect(skippedBody.paused).toBe(true)

    const resumeRes = await fetch(studio.url + 'api/extension/record/resume', { method: 'POST', headers: extHeaders, body: '{}' })
    expect(resumeRes.status).toBe(200)

    const liveEvt = await fetch(studio.url + 'api/extension/event', {
      method: 'POST',
      headers: extHeaders,
      body: JSON.stringify({
        id: 'evt-live',
        type: 'click',
        described: { hotspotId: 'b', selector: '#b', kind: 'button', label: 'Далее', box: { x: 0, y: 0, width: 10, height: 10 } },
        value: '',
        confirm: null,
        changedInputs: [],
      }),
    })
    expect(liveEvt.status).toBe(200)
    const liveBody = await liveEvt.json() as { steps: unknown[]; totalSteps: number }
    expect(liveBody.steps).toHaveLength(1)
    expect(liveBody.totalSteps).toBe(1)

    const origin = new URL(studio.url).origin
    const studioHeaders = { 'X-Studio-Secret': studio.secret, Origin: origin, 'Content-Type': 'application/json' }
    await fetch(studio.url + 'api/record/stop', { method: 'POST', headers: studioHeaders })
    const captureRaw = await readFile(path.join(captures, startedBody.lessonId, 'capture.json'), 'utf8')
    expect(captureRaw).toContain('Далее')
    expect(captureRaw).not.toContain('evt-paused')
  })
})
