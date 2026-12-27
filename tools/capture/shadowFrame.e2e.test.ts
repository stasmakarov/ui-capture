import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { recordInteractive } from './interactive.ts';
import { buildCapture } from '../builder/build.ts';
import { serveLessons } from '../builder/staticServer.ts';

const root = await mkdtemp(path.join(tmpdir(), 'ui-shadow-frame-'));

function listen(server: ReturnType<typeof createServer>, host: string): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    server.listen(0, host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        url: `http://${host}:${port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function htmlServer(host: string, pages: Record<string, string>) {
  const server = createServer((request, response) => {
    const name = (request.url ?? '/').split('?')[0] ?? '/';
    const body = pages[name] ?? pages['/'];
    if (!body) {
      response.statusCode = 404;
      response.end('no');
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(body);
  });
  return listen(server, host);
}

describe('запись closed shadow и cross-origin iframe', () => {
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('пишет клик и ввод в closed shadow, hotspot совпадает, экран урока показывает содержимое', async () => {
    const site = await htmlServer('127.0.0.1', {
      '/': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Shadow</title>
        <style>body{margin:24px;font:16px sans-serif}#host{display:block;width:280px;padding:12px;border:2px solid #17375e}</style>
        </head><body>
        <h1>Закрытый shadow</h1>
        <div id="host"></div>
        <script>
          const root = document.getElementById('host').attachShadow({ mode: 'closed' });
          root.innerHTML = '<style>button,input{display:block;margin:8px 0;width:200px;height:32px}</style>'
            + '<label>Имя <input id="name"></label>'
            + '<button id="save" type="button">Сохранить</button>';
          root.getElementById('save').addEventListener('click', () => {
            root.getElementById('save').textContent = 'Готово';
          });
        </script>
      </body></html>`,
    });
    const lessons = path.join(root, 'lessons-shadow');
    await mkdir(lessons, { recursive: true });
    try {
      const captureDir = await recordInteractive({
        url: `${site.url}/`,
        lessonName: 'Закрытый shadow',
        lessonId: 'closed-shadow',
        mode: 'dom',
        capturesDir: path.join(root, 'captures-shadow'),
        headless: true,
        onReady: async (page) => {
          const fieldBox = await page.evaluate(() => {
            const host = document.querySelector('#host');
            const helper = (window as Window & { __trainerShadowRoot?: (el: Element) => ShadowRoot | null }).__trainerShadowRoot;
            const root = helper && host ? helper(host) : null;
            const input = root?.querySelector('#name');
            if (!input) throw new Error('нет поля в closed shadow');
            const rect = input.getBoundingClientRect();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
          });
          await page.mouse.click(fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
          await page.keyboard.type('Анна');
          await page.keyboard.press('Enter');
          const buttonBox = await page.evaluate(() => {
            const host = document.querySelector('#host');
            const helper = (window as Window & { __trainerShadowRoot?: (el: Element) => ShadowRoot | null }).__trainerShadowRoot;
            const root = helper && host ? helper(host) : null;
            const button = root?.querySelector('#save');
            if (!button) throw new Error('нет кнопки в closed shadow');
            const rect = button.getBoundingClientRect();
            return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
          });
          await page.mouse.click(buttonBox.x + buttonBox.width / 2, buttonBox.y + buttonBox.height / 2);
          await page.waitForTimeout(1200);
          await page.close();
        },
      });
      const bundle = JSON.parse(await readFile(path.join(captureDir, 'capture.json'), 'utf8')) as {
        actions: Array<{ kind: string; selector: string; value: string; box: { x: number; y: number; width: number; height: number } }>;
        screens: Array<{ frozenHtmlFile: string }>;
      };
      const fill = bundle.actions.find((item) => item.kind === 'fill' && item.value === 'Анна');
      const click = bundle.actions.find((item) => item.kind === 'click' && item.selector.includes('save'));
      expect(fill?.selector).toContain('>>>');
      expect(click).toBeTruthy();
      const frozen = await readFile(path.join(captureDir, bundle.screens[0]!.frozenHtmlFile), 'utf8');
      expect(frozen).toContain('Сохранить');
      expect(frozen).toMatch(/shadowrootmode="open"/);

      const browser = await chromium.launch({ headless: true });
      const server = await serveLessons(lessons);
      try {
        await buildCapture(captureDir, browser, server.url, lessons);
        const lesson = JSON.parse(await readFile(path.join(lessons, 'closed-shadow', 'lesson.json'), 'utf8')) as {
          steps: Array<{ action: string; expectedValue: string }>;
          screens: Array<{ html: string; hotspots: Array<{ selector: string; box: { x: number; y: number; width: number; height: number } }> }>;
        };
        expect(lesson.steps.some((step) => step.action === 'input' && step.expectedValue === 'Анна')).toBe(true);
        expect(lesson.steps.some((step) => step.action === 'click')).toBe(true);
        const screenHtml = await readFile(path.join(lessons, 'closed-shadow', lesson.screens[0]!.html), 'utf8');
        expect(screenHtml).toContain('Сохранить');
        const hotspot = lesson.screens[0]!.hotspots.find((item) => item.selector.includes('save'));
        expect(hotspot).toBeTruthy();
        expect(hotspot!.box.width).toBeGreaterThan(20);
        expect(hotspot!.box.height).toBeGreaterThan(10);
        expect(click?.box.width).toBeGreaterThan(20);
        expect(click?.box.height).toBeGreaterThan(10);
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await page.goto(`${server.url}/closed-shadow/${lesson.screens[0]!.html}`);
        await expect.poll(async () => page.locator('#save').innerText()).toContain('Сохранить');
        await page.close();
      } finally {
        await server.close();
        await browser.close();
      }
    } finally {
      await site.close();
    }
  }, 120000);

  it('пишет клик и ввод в cross-origin iframe, координаты top-level, экран показывает фрейм', async () => {
    const child = await htmlServer('127.0.0.1', {
      '/': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Child</title>
        <style>body{margin:16px;background:#fff4d6;font:16px sans-serif} input,button{display:block;margin:8px 0;width:180px;height:32px}</style>
        </head><body>
        <p id="mark">Кадр с другого origin</p>
        <input id="q" aria-label="Запрос">
        <button id="go" type="button">Искать</button>
        <script>document.getElementById('go').onclick = () => { document.getElementById('mark').textContent = 'Найдено'; };</script>
      </body></html>`,
    });
    const parent = await htmlServer('localhost', {
      '/': `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Parent</title>
        <style>body{margin:20px;font:16px sans-serif} iframe{width:420px;height:260px;border:4px solid #17375e;padding:8px;background:#fff}</style>
        </head><body>
        <h1>Родительская страница</h1>
        <iframe id="child" src="${child.url}/"></iframe>
      </body></html>`,
    });
    const lessons = path.join(root, 'lessons-frame');
    await mkdir(lessons, { recursive: true });
    try {
      let expectedButton: { x: number; y: number; width: number; height: number } | null = null;
      const captureDir = await recordInteractive({
        url: `${parent.url}/`,
        lessonName: 'Чужой iframe',
        lessonId: 'cross-frame',
        mode: 'dom',
        capturesDir: path.join(root, 'captures-frame'),
        headless: true,
        onReady: async (page) => {
          const frame = page.frameLocator('#child');
          await frame.locator('#q').waitFor();
          await frame.locator('#q').fill('извещение');
          await frame.locator('#q').press('Enter');
          const button = frame.locator('#go');
          expectedButton = await button.boundingBox();
          await button.click();
          await page.waitForTimeout(1200);
          await page.close();
        },
      });
      const bundle = JSON.parse(await readFile(path.join(captureDir, 'capture.json'), 'utf8')) as {
        actions: Array<{ kind: string; selector: string; value: string; box: { x: number; y: number; width: number; height: number } }>;
        screens: Array<{ frozenHtmlFile: string }>;
      };
      const fill = bundle.actions.find((item) => item.kind === 'fill' && item.value === 'извещение');
      const click = bundle.actions.find((item) => item.kind === 'click' && item.selector.includes('go'));
      expect(fill?.selector).toContain('>>');
      expect(click?.selector).toContain('>>');
      expect(expectedButton).toBeTruthy();
      expect(Math.abs((click?.box.x ?? 0) - expectedButton!.x)).toBeLessThan(3);
      expect(Math.abs((click?.box.y ?? 0) - expectedButton!.y)).toBeLessThan(3);
      expect(Math.abs((click?.box.width ?? 0) - expectedButton!.width)).toBeLessThan(3);
      expect(Math.abs((click?.box.height ?? 0) - expectedButton!.height)).toBeLessThan(3);
      const frozen = await readFile(path.join(captureDir, bundle.screens[0]!.frozenHtmlFile), 'utf8');
      expect(frozen).toContain('srcdoc');
      expect(frozen).toContain('Кадр с другого origin');

      const browser = await chromium.launch({ headless: true });
      const server = await serveLessons(lessons);
      try {
        await buildCapture(captureDir, browser, server.url, lessons);
        const lesson = JSON.parse(await readFile(path.join(lessons, 'cross-frame', 'lesson.json'), 'utf8')) as {
          steps: Array<{ action: string; expectedValue: string }>;
          screens: Array<{ html: string }>;
        };
        expect(lesson.steps.some((step) => step.action === 'input' && step.expectedValue === 'извещение')).toBe(true);
        expect(lesson.steps.some((step) => step.action === 'click')).toBe(true);
        const screenHtml = await readFile(path.join(lessons, 'cross-frame', lesson.screens[0]!.html), 'utf8');
        expect(screenHtml).toContain('Кадр с другого origin');
        expect(screenHtml).toContain('srcdoc');
        const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
        await page.goto(`${server.url}/cross-frame/${lesson.screens[0]!.html}`);
        await expect.poll(async () => page.frameLocator('#child').locator('body').innerText()).toContain('Кадр с другого origin');
        await page.close();
      } finally {
        await server.close();
        await browser.close();
      }
    } finally {
      await parent.close();
      await child.close();
    }
  }, 120000);
});
