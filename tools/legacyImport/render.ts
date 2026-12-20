import { createReadStream, existsSync, statSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import type { Box, HotspotKind } from '../../shared/lesson.ts'

export const LEGACY_VIEWPORT = { width: 1440, height: 900 }

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json',
}

export type RenderedControl = {
  name: string
  tagName: string
  inputType: string
  label: string
  selector: string
  kind: HotspotKind
  box: Box
  options?: Array<{ value: string; text: string }>
}

export type RenderedButton = {
  label: string
  selector: string
  kind: HotspotKind
  box: Box
}

export type RenderResult = {
  screenshot: Buffer
  html: string
  controls: RenderedControl[]
  buttons: RenderedButton[]
  warnings: string[]
}

export type ScreenRenderer = {
  render: (html: string) => Promise<RenderResult>
  close: () => Promise<void>
}

function safeJoin(root: string, urlPath: string): string | null {
  const decoded = decodeURIComponent(urlPath.split('?')[0] ?? '/')
  const resolved = path.resolve(root, `.${decoded}`)
  const normalizedRoot = path.resolve(root)
  if (resolved !== normalizedRoot && !resolved.startsWith(normalizedRoot + path.sep)) return null
  return resolved
}

export async function startWwwServer(wwwRoot: string, getHtml: () => string): Promise<{ url: string; close: () => Promise<void> }> {
  const root = path.resolve(wwwRoot)
  const server = http.createServer((request, response) => {
    const raw = (request.url ?? '/').split('?')[0] ?? '/'
    if (raw === '/__legacy_screen.html' || raw === '/') {
      response.statusCode = 200
      response.setHeader('Content-Type', 'text/html; charset=utf-8')
      response.end(getHtml())
      return
    }
    const file = safeJoin(root, raw)
    if (!file || !existsSync(file) || statSync(file).isDirectory()) {
      response.statusCode = 404
      response.end('not found')
      return
    }
    response.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream')
    createReadStream(file).on('error', () => {
      response.statusCode = 404
      response.end('not found')
    }).pipe(response)
  })
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise((done) => server.close(() => done())),
  }
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label}: превышено время ожидания ${ms} мс`)), ms)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

const EXTRACT_CONTROLS_SCRIPT = `(() => {
  const visibleBox = (el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  };
  const labelOf = (el) => {
    const id = el.getAttribute('id');
    if (id) {
      const label = document.querySelector('label[for="' + CSS.escape(id) + '"]');
      if (label && label.textContent && label.textContent.trim()) return label.textContent.trim();
    }
    const aria = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title');
    if (aria && aria.trim()) return aria.trim();
    const text = (el.textContent || '').replace(/\\s+/g, ' ').trim();
    if (text) return text.slice(0, 120);
    return el.getAttribute('name') || el.tagName.toLowerCase();
  };
  const kindOf = (el) => {
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return 'textarea';
    if (tag === 'SELECT') return 'select';
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'image' || type === 'reset') return 'button';
      if (type === 'checkbox' || type === 'radio') return 'clickable';
      return 'input';
    }
    if (tag === 'BUTTON') return 'button';
    if (tag === 'A') return 'link';
    return 'clickable';
  };
  const controls = [];
  for (const el of Array.from(document.querySelectorAll('[name]'))) {
    const name = el.getAttribute('name');
    if (!name) continue;
    const tagName = el.tagName.toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    if (tagName === 'input' && inputType === 'hidden') continue;
    const item = {
      name,
      tagName,
      inputType,
      label: labelOf(el),
      selector: '[name="' + name.replace(/"/g, '\\\\"') + '"]',
      kind: kindOf(el),
      box: visibleBox(el),
    };
    if (tagName === 'select') {
      item.options = Array.from(el.options).map((option) => ({
        value: option.value,
        text: (option.textContent || '').trim(),
      }));
    }
    controls.push(item);
  }
  const buttonSelector = 'button, input[type="submit"], input[type="button"], input[type="image"], a, [role="button"]';
  const buttons = Array.from(document.querySelectorAll(buttonSelector)).map((el, index) => {
    const id = el.getAttribute('id');
    const name = el.getAttribute('name');
    const selector = id ? ('#' + CSS.escape(id)) : name ? ('[name="' + name.replace(/"/g, '\\\\"') + '"]') : (el.tagName.toLowerCase() + ':nth-of-type(' + (index + 1) + ')');
    return {
      label: labelOf(el) || el.value || '',
      selector,
      kind: kindOf(el),
      box: visibleBox(el),
    };
  });
  return { controls, buttons };
})()`

async function extractControls(page: Page): Promise<{ controls: RenderedControl[]; buttons: RenderedButton[] }> {
  return page.evaluate(EXTRACT_CONTROLS_SCRIPT) as Promise<{ controls: RenderedControl[]; buttons: RenderedButton[] }>
}

export async function createPlaywrightRenderer(wwwRoot: string): Promise<ScreenRenderer> {
  let currentHtml = '<!DOCTYPE html><html><body></body></html>'
  const server = await startWwwServer(wwwRoot, () => currentHtml)
  let browser: Browser | null = null
  try {
    browser = await chromium.launch({ headless: true })
  } catch (error) {
    await server.close()
    throw error
  }
  const context = await browser.newContext({ viewport: LEGACY_VIEWPORT, ignoreHTTPSErrors: true })
  const page = await context.newPage()
  page.setDefaultTimeout(15_000)

  return {
    async render(html: string): Promise<RenderResult> {
      const warnings: string[] = []
      currentHtml = html
      try {
        await withTimeout(page.goto(`${server.url}/__legacy_screen.html`, { waitUntil: 'load', timeout: 12_000 }), 14_000, 'load')
      } catch (error) {
        warnings.push(error instanceof Error ? error.message : String(error))
      }
      try {
        await withTimeout(page.waitForLoadState('networkidle', { timeout: 4_000 }), 5_000, 'networkidle')
      } catch {
        warnings.push('Сеть не затихла за отведённое время, снимок сделан по текущему DOM')
      }
      const extracted = await extractControls(page)
      const screenshot = await page.screenshot({ type: 'png', fullPage: false })
      const frozen = await page.content()
      return {
        screenshot,
        html: frozen,
        controls: extracted.controls,
        buttons: extracted.buttons,
        warnings,
      }
    },
    async close() {
      await context.close().catch(() => undefined)
      await browser?.close().catch(() => undefined)
      await server.close()
    },
  }
}

export async function writeScreenshot(file: string, bytes: Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, bytes)
}
