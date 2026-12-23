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
})
