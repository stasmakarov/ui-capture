import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { recordInteractive } from './interactive.ts'

const root = await mkdtemp(path.join(tmpdir(), 'ui-secret-'))
const SECRET = 's3cret-attr'
const AUTO = 'n3w-secret'
const FLUSH = 'flush-secret-value'
const AUTO_FLUSH = 'auto-flush-secret'

function siteServer(dir: string): Promise<{ url: string; close: () => Promise<void> }> {
  const server = createServer(async (_request, response) => {
    response.setHeader('Content-Type', 'text/html; charset=utf-8')
    response.end(await readFile(path.join(dir, 'index.html')))
  })
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolve({ url: `http://127.0.0.1:${port}/`, close: () => new Promise((done) => server.close(() => done())) })
    })
  })
}

describe('пароль не попадает в артефакты записи', () => {
  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('freeze, rrweb и flush не сохраняют и не печатают пароль', async () => {
    const site = path.join(root, 'site')
    await mkdir(site)
    await writeFile(path.join(site, 'index.html'), `<!DOCTYPE html><html lang="ru"><body>
      <input id="pw" type="password" value="${SECRET}" aria-label="Пароль">
      <input id="np" type="text" autocomplete="current-password" value="${AUTO}">
      <input id="q" type="text">
      <button type="button" id="go">Дальше</button>
    </body></html>`)
    const server = await siteServer(site)
    const logs: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map((item) => String(item)).join(' '))
    })
    try {
      const captureDir = await recordInteractive({
        url: server.url,
        lessonName: 'Секрет',
        lessonId: 'sekret',
        mode: 'dom',
        capturesDir: path.join(root, 'captures'),
        headless: true,
        onReady: async (page) => {
          await page.locator('#pw').press('Enter')
          await page.locator('#q').fill('visible-query')
          await page.evaluate(({ secret, autoSecret }) => {
            const described = {
              hotspotId: 'hpw',
              selector: '#pw',
              kind: 'input',
              label: 'Пароль',
              box: { x: 1, y: 1, width: 10, height: 10 },
              inputType: 'Password',
            }
            const autoDescribed = {
              hotspotId: 'hauto',
              selector: '#np',
              kind: 'input',
              label: 'Текущий пароль',
              box: { x: 1, y: 1, width: 10, height: 10 },
              inputType: 'text',
              autocomplete: 'current-password',
            }
            const queue = (window as Window & { __trainerQueue?: unknown[] }).__trainerQueue ?? []
            queue.push({
              id: 'injected-pw',
              type: 'fill',
              described,
              value: secret,
              confirm: 'enter',
              changedInputs: [{ described, value: secret }],
              href: location.href,
            }, {
              id: 'injected-auto',
              type: 'fill',
              described: autoDescribed,
              value: autoSecret,
              confirm: null,
              changedInputs: [],
              href: location.href,
            })
            ;(window as Window & { __trainerQueue?: unknown[] }).__trainerQueue = queue
          }, { secret: FLUSH, autoSecret: AUTO_FLUSH })
          await page.getByRole('button', { name: 'Дальше' }).click()
          await page.waitForTimeout(1500)
          await page.close()
        },
      })
      const capture = await readFile(path.join(captureDir, 'capture.json'), 'utf8')
      const freeze = await readFile(path.join(captureDir, 'screens', 's1.freeze.html'), 'utf8')
      const rrweb = await readFile(path.join(captureDir, 'screens', 's1.rrweb.json'), 'utf8')
      const logged = logs.join('\n')
      for (const secret of [SECRET, AUTO, FLUSH, AUTO_FLUSH]) {
        expect(capture).not.toContain(secret)
        expect(freeze).not.toContain(secret)
        expect(rrweb).not.toContain(secret)
        expect(logged).not.toContain(secret)
      }
      expect(capture).toContain('visible-query')
      const bundle = JSON.parse(capture) as { actions: Array<{ value: string; kind: string }> }
      expect(bundle.actions.some((action) => action.kind === 'fill' && action.value === 'visible-query')).toBe(true)
      expect(bundle.actions.some((action) => action.value === '')).toBe(true)
    } finally {
      spy.mockRestore()
      await server.close()
    }
  })
})
