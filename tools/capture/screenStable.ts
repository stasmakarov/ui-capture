import type { Page } from 'playwright';

/** Окно тишины DOM и XHR/fetch, после которого экран можно снимать. */
export const SCREEN_QUIET_WINDOW_MS = 220;

/** Потолок ожидания: непрерывный опрос, websocket и анимации не подвешивают запись. */
export const SCREEN_STABLE_MAX_MS = 1800;

export type ScreenStableOptions = {
  quietWindowMs?: number;
  maxWaitMs?: number;
};

type QuietOptions = {
  quietWindowMs: number;
  maxWaitMs: number;
};

function positive(value: number | undefined, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return value;
}

/**
 * Ждёт, пока мутации DOM и начатые здесь XHR/fetch затихнут.
 * Самодостаточно для page.evaluate и для прямого вызова в jsdom.
 */
export function waitForDomAndNetworkQuiet(options: QuietOptions): Promise<void> {
  const quietWindowMs = options.quietWindowMs;
  const maxWaitMs = options.maxWaitMs;
  return new Promise((resolve) => {
    if (maxWaitMs <= 0) {
      resolve();
      return;
    }
    const start = performance.now();
    let lastMutation = start;
    let pending = 0;
    let lastNetQuiet = start;
    let settled = false;
    let observer: MutationObserver | undefined;
    let timer = 0;
    const savedFetch = window.fetch;
    const savedSend = XMLHttpRequest.prototype.send;

    const markNetQuiet = () => {
      if (pending === 0) lastNetQuiet = performance.now();
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      observer?.disconnect();
      window.clearInterval(timer);
      if (!wrappedFetch || window.fetch === wrappedFetch) window.fetch = savedFetch;
      if (XMLHttpRequest.prototype.send === wrappedSend) XMLHttpRequest.prototype.send = savedSend;
      resolve();
    };

    let wrappedFetch: typeof window.fetch | undefined;
    if (typeof savedFetch === 'function') {
      wrappedFetch = function (...args: Parameters<typeof fetch>) {
        pending += 1;
        const done = () => {
          pending = Math.max(0, pending - 1);
          markNetQuiet();
        };
        try {
          return Promise.resolve(Reflect.apply(savedFetch, window, args) as Promise<Response>).finally(done);
        } catch (error) {
          done();
          throw error;
        }
      };
      window.fetch = wrappedFetch;
    }

    const wrappedSend = function (this: XMLHttpRequest, ...args: unknown[]) {
      pending += 1;
      const done = () => {
        pending = Math.max(0, pending - 1);
        markNetQuiet();
      };
      this.addEventListener('loadend', done);
      try {
        return Reflect.apply(savedSend, this, args) as void;
      } catch (error) {
        this.removeEventListener('loadend', done);
        done();
        throw error;
      }
    };
    XMLHttpRequest.prototype.send = wrappedSend;

    observer = new MutationObserver(() => {
      lastMutation = performance.now();
    });
    if (document.documentElement) {
      observer.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    }

    timer = window.setInterval(() => {
      const now = performance.now();
      const quiet = pending === 0 && now - lastMutation >= quietWindowMs && now - lastNetQuiet >= quietWindowMs;
      if (quiet || now - start >= maxWaitMs) finish();
    }, 20);
  });
}

/**
 * После действия: коротко дождаться документа, если переход уже начался,
 * затем тишины интерфейса. На статичной странице это около quietWindow, не maxWait.
 */
export async function waitForScreenStable(page: Page, options: ScreenStableOptions = {}): Promise<void> {
  if (page.isClosed()) return;
  const maxWaitMs = positive(options.maxWaitMs, SCREEN_STABLE_MAX_MS);
  const quietWindowMs = Math.min(positive(options.quietWindowMs, SCREEN_QUIET_WINDOW_MS), maxWaitMs);
  const deadline = Date.now() + maxWaitMs;

  const waitForDocument = async () => {
    const timeout = Math.max(1, deadline - Date.now());
    await page.waitForLoadState('domcontentloaded', { timeout }).catch(() => undefined);
  };
  const waitQuiet = async () => {
    const remaining = Math.max(0, deadline - Date.now());
    if (remaining <= 0 || page.isClosed()) return;
    await page.evaluate(waitForDomAndNetworkQuiet, {
      quietWindowMs: Math.min(quietWindowMs, remaining),
      maxWaitMs: remaining,
    });
  };

  await waitForDocument();
  if (page.isClosed()) return;
  try {
    await waitQuiet();
  } catch {
    if (page.isClosed() || Date.now() >= deadline) return;
    await waitForDocument();
    if (page.isClosed() || Date.now() >= deadline) return;
    await waitQuiet().catch(() => undefined);
  }
}
