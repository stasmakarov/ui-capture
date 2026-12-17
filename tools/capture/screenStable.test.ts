/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import type { Page } from 'playwright';
import { SCREEN_QUIET_WINDOW_MS, SCREEN_STABLE_MAX_MS, waitForScreenStable } from './screenStable.ts';

const originalFetch = window.fetch;
const originalSend = XMLHttpRequest.prototype.send;

afterEach(() => {
  document.body.innerHTML = '';
  window.fetch = originalFetch;
  XMLHttpRequest.prototype.send = originalSend;
});

function page(waitForLoadState?: () => Promise<void>): Page {
  return {
    isClosed: () => false,
    waitForLoadState: waitForLoadState ?? (async () => undefined),
    evaluate: async (
      fn: (arg: { quietWindowMs: number; maxWaitMs: number }) => Promise<void>,
      arg: { quietWindowMs: number; maxWaitMs: number },
    ) => {
      const revived = window.eval(`(${Function.prototype.toString.call(fn)})`) as typeof fn;
      await revived(arg);
    },
  } as unknown as Page;
}

describe('waitForScreenStable', () => {
  it('держит короткие значения по умолчанию и потолок ожидания', () => {
    expect(SCREEN_QUIET_WINDOW_MS).toBeGreaterThanOrEqual(200);
    expect(SCREEN_QUIET_WINDOW_MS).toBeLessThanOrEqual(250);
    expect(SCREEN_STABLE_MAX_MS).toBeGreaterThanOrEqual(1500);
    expect(SCREEN_STABLE_MAX_MS).toBeLessThanOrEqual(2000);
  });

  it('на статичной странице заканчивает вскоре после окна тишины', async () => {
    document.body.innerHTML = '<p>Готово</p>';
    const started = Date.now();
    await waitForScreenStable(page(), { quietWindowMs: 80, maxWaitMs: 1000 });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(70);
    expect(elapsed).toBeLessThan(500);
    expect(window.fetch).toBe(originalFetch);
  });

  it('ждёт отложенное изменение DOM и не возвращается раньше него', async () => {
    document.body.innerHTML = '<p id="t">before</p>';
    const started = Date.now();
    const pending = waitForScreenStable(page(), { quietWindowMs: 100, maxWaitMs: 1000 });
    setTimeout(() => {
      document.getElementById('t')!.textContent = 'after';
    }, 70);
    await pending;
    expect(document.getElementById('t')!.textContent).toBe('after');
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(160);
    expect(elapsed).toBeLessThan(700);
  });

  it('не зависает, если мутации не прекращаются', async () => {
    document.body.innerHTML = '<p id="t">tick</p>';
    const timer = window.setInterval(() => {
      document.body.dataset.tick = String(Date.now());
    }, 25);
    const started = Date.now();
    try {
      await waitForScreenStable(page(), { quietWindowMs: 200, maxWaitMs: 400 });
    } finally {
      window.clearInterval(timer);
    }
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(360);
    expect(elapsed).toBeLessThan(1000);
  });

  it('ждёт незавершённый fetch и всё равно укладывается в потолок', async () => {
    window.fetch = (() => new Promise<Response>((resolve) => {
      setTimeout(() => resolve(new Response('ok')), 220);
    })) as typeof fetch;
    const started = Date.now();
    const pending = waitForScreenStable(page(), { quietWindowMs: 40, maxWaitMs: 1000 });
    setTimeout(() => {
      void window.fetch('/api');
    }, 20);
    await pending;
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(240);
    expect(elapsed).toBeLessThan(800);
  });

  it('обрывает ожидание, если fetch не завершается', async () => {
    window.fetch = (() => new Promise<Response>(() => undefined)) as typeof fetch;
    const started = Date.now();
    const pending = waitForScreenStable(page(), { quietWindowMs: 50, maxWaitMs: 320 });
    setTimeout(() => {
      void window.fetch('/hang');
    }, 15);
    await pending;
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(300);
    expect(elapsed).toBeLessThan(800);
  });

  it('ждёт XHR, начатый во время стабилизации', async () => {
    XMLHttpRequest.prototype.send = function () {
      window.setTimeout(() => {
        this.dispatchEvent(new Event('loadend'));
      }, 240);
    };
    const started = Date.now();
    const pending = waitForScreenStable(page(), { quietWindowMs: 40, maxWaitMs: 1000 });
    setTimeout(() => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', 'https://example.test/api');
      xhr.send();
    }, 20);
    await pending;
    expect(Date.now() - started).toBeGreaterThanOrEqual(260);
  });

  it('сначала дожидается domcontentloaded, если переход ещё не закончился', async () => {
    const marks: string[] = [];
    await waitForScreenStable(page(async () => {
      marks.push('nav');
      await new Promise((resolve) => setTimeout(resolve, 120));
      marks.push('loaded');
    }), { quietWindowMs: 40, maxWaitMs: 1000 });
    expect(marks).toEqual(['nav', 'loaded']);
  });
});
