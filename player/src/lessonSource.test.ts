import { describe, expect, it } from 'vitest';
import type { Lesson, LessonScreen } from '../../shared/lesson.ts';
import { rewriteHtmlAssetUrls } from './htmlAssets.ts';
import { HttpSource, InlineSource } from './lessonSource.ts';

const screen: LessonScreen = {
  id: 's1',
  title: 'Экран',
  url: 'https://example.test',
  html: 'screens/s1.html',
  screenshot: 'original/s1.png',
  viewport: { width: 1280, height: 800 },
  hotspots: [],
};

function sampleLesson(): Lesson {
  return {
    schemaVersion: 1,
    id: 'demo',
    title: 'Демо',
    description: '',
    sourceSite: 'https://example.test',
    viewport: { width: 1280, height: 800 },
    screens: [screen],
    steps: [{
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'click',
      hotspotId: 'go',
      expectedValue: '',
      confirm: null,
      nextScreenId: null,
      instruction: 'Нажмите',
      hint: '',
      errorText: '',
    }],
    meta: {
      generatedAt: '',
      generator: 'test',
      stepCount: 1,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
  };
}

function jsonResponse(body: unknown, init: ResponseInit & { headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers ?? {}) },
  });
}

describe('InlineSource', () => {
  it('отдаёт встроенный урок и data URL скриншота без сети', async () => {
    const source = new InlineSource({
      lesson: sampleLesson(),
      documents: { s1: '<html><body>ok</body></html>' },
      screenshots: { s1: 'data:image/png;base64,aaa' },
    });
    const lesson = await source.loadLesson();
    expect(lesson.id).toBe('demo');
    expect(source.resolveAssetUrl('original/s1.png')).toBe('data:image/png;base64,aaa');
    expect(await source.loadScreenHtml(screen)).toBe('<html><body>ok</body></html>');
  });

  it('в dev-режиме читает lesson.json и переписывает относительные пути HTML', async () => {
    const fetches: string[] = [];
    const source = new InlineSource({
      lessonId: 'demo',
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        fetches.push(url);
        if (url.endsWith('/lesson.json')) return jsonResponse(sampleLesson());
        if (url.endsWith('/screens/s1.html')) {
          return new Response('<img src="../assets/logo.png"><link href="../assets/app.css">', { status: 200 });
        }
        return new Response('missing', { status: 404 });
      }) as typeof fetch,
    });
    await source.loadLesson();
    expect(source.resolveAssetUrl('original/s1.png')).toBe('/lessons/demo/original/s1.png');
    const html = await source.loadScreenHtml(screen);
    expect(html).toContain('src="/lessons/demo/assets/logo.png"');
    expect(html).toContain('href="/lessons/demo/assets/app.css"');
    expect(fetches).toEqual(['/lessons/demo/lesson.json', '/lessons/demo/screens/s1.html']);
  });
});

describe('HttpSource', () => {
  it('кэширует урок по ETag и принимает 304', async () => {
    const calls: { url: string; headers: Headers }[] = [];
    let now = 1_700_000_000_000;
    const source = new HttpSource({
      apiBaseUrl: 'https://platform.test',
      lessonVersionId: 'ver-1',
      getAccessToken: async () => 'jwt-1',
      now: () => now,
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        calls.push({ url, headers });
        if (url.endsWith('/content') && headers.get('If-None-Match') === '"sha-1"') {
          return new Response(null, { status: 304, headers: { ETag: '"sha-1"' } });
        }
        if (url.endsWith('/content')) {
          return jsonResponse(sampleLesson(), {
            headers: {
              ETag: '"sha-1"',
              'X-Asset-Token': 'sig-1',
              'X-Asset-Token-Exp': String(Math.floor(now / 1000) + 900),
              'X-Asset-User': 'user-1',
            },
          });
        }
        throw new Error(`unexpected ${url}`);
      }) as typeof fetch,
    });

    const first = await source.loadLesson();
    expect(first.title).toBe('Демо');
    expect(calls[0]?.headers.get('Authorization')).toBe('Bearer jwt-1');
    const second = await source.loadLesson();
    expect(second.title).toBe('Демо');
    expect(calls[1]?.headers.get('If-None-Match')).toBe('"sha-1"');
    expect(calls).toHaveLength(2);
  });

  it('строит подписанные URL файлов и обновляет токен перед истечением', async () => {
    let now = 1_700_000_000_000;
    const tokenCalls: string[] = [];
    const source = new HttpSource({
      apiBaseUrl: 'https://platform.test/',
      lessonVersionId: 'ver-1',
      getAccessToken: async () => 'jwt-1',
      now: () => now,
      refreshSkewSec: 60,
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        tokenCalls.push(url);
        if (url.endsWith('/content')) {
          return jsonResponse(sampleLesson(), {
            headers: {
              ETag: '"sha-1"',
              'X-Asset-Token': 'sig-old',
              'X-Asset-Token-Exp': String(Math.floor(now / 1000) + 30),
              'X-Asset-User': 'user-1',
            },
          });
        }
        if (url.endsWith('/asset-token')) {
          return jsonResponse({
            uid: 'user-1',
            exp: Math.floor(now / 1000) + 900,
            sig: 'sig-new',
            token: 'sig-new',
          });
        }
        if (url.includes('/files/screens/s1.html')) {
          return new Response('<img src="../assets/logo.png">', { status: 200 });
        }
        throw new Error(`unexpected ${url}`);
      }) as typeof fetch,
    });

    await source.loadLesson();
    expect(tokenCalls.some((url) => url.endsWith('/asset-token'))).toBe(true);
    const shot = source.resolveAssetUrl('original/s1.png');
    expect(shot).toBe('https://platform.test/api/v1/lesson-versions/ver-1/files/original/s1.png?uid=user-1&exp='
      + `${Math.floor(now / 1000) + 900}&sig=sig-new`);

    now += 10_000;
    const html = await source.loadScreenHtml(screen);
    expect(html).toContain('/api/v1/lesson-versions/ver-1/files/assets/logo.png?uid=user-1');
    expect(html).toContain('sig=sig-new');
  });

  it('переписывает srcset и css url на подписанные адреса', () => {
    const html = rewriteHtmlAssetUrls(
      '<img srcset="../assets/a.png 1x, ../assets/b.png 2x"><div style="background:url(../assets/bg.png)"></div>',
      'screens/s1.html',
      (path) => `https://cdn.test/${path}?sig=1`,
    );
    expect(html).toContain('https://cdn.test/assets/a.png?sig=1 1x');
    expect(html).toContain('https://cdn.test/assets/b.png?sig=1 2x');
    expect(html).toContain('url(https://cdn.test/assets/bg.png?sig=1)');
  });
});
