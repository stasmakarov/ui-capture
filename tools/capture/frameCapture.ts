import { JSDOM } from 'jsdom';
import type { Frame, Page } from 'playwright';
import { FRAME_PIERCE } from '../../shared/frozenDom.ts';
import { hotspotIdFor } from './domInteractive.ts';
import type { Box, DescribedElement } from './types.ts';

type TrainerApi = {
  describe: (el: Element) => DescribedElement;
  listInteractive: () => DescribedElement[];
  freeze: () => string;
  takeSnapshot: () => unknown;
  selector?: (el: Element) => string;
};

type ReportedLike = {
  described: DescribedElement;
  changedInputs?: Array<{ described: DescribedElement; value: string }>;
  href?: string;
};

export function rewriteDescribed(described: DescribedElement, prefix: string, offset: { x: number; y: number }): DescribedElement {
  const selector = prefix ? `${prefix}${FRAME_PIERCE}${described.selector}` : described.selector;
  const box: Box = {
    x: described.box.x + offset.x,
    y: described.box.y + offset.y,
    width: described.box.width,
    height: described.box.height,
  };
  return {
    ...described,
    selector,
    hotspotId: hotspotIdFor(selector),
    box,
  };
}

export async function frameIsDetached(frame: Frame): Promise<boolean> {
  try {
    return frame.isDetached();
  } catch {
    return true;
  }
}

/** Фрейм не видит верхний документ из‑за same-origin policy. */
export async function frameIsolatedFromTop(frame: Frame): Promise<boolean> {
  if (frame === frame.page().mainFrame()) return false;
  try {
    return await frame.evaluate(() => {
      try {
        if (window.top && window.top !== window) void window.top.document.documentElement;
        return false;
      } catch {
        return true;
      }
    });
  } catch {
    return true;
  }
}

export async function parentCanAccessFrame(frame: Frame): Promise<boolean> {
  const parent = frame.parentFrame();
  if (!parent) return true;
  try {
    const handle = await frame.frameElement();
    const accessible = await handle.evaluate((el) => {
      try {
        const frameEl = el as HTMLIFrameElement;
        const doc = frameEl.contentDocument;
        return !!(doc && doc.documentElement);
      } catch {
        return false;
      }
    });
    await handle.dispose();
    return accessible;
  } catch {
    return false;
  }
}

export async function frameOffset(frame: Frame): Promise<{ x: number; y: number }> {
  let x = 0;
  let y = 0;
  let current: Frame | null = frame;
  const seen = new Set<Frame>();
  while (current && current.parentFrame() && !seen.has(current)) {
    seen.add(current);
    try {
      const handle = await current.frameElement();
      const box = await handle.boundingBox();
      const inset = await handle.evaluate((node) => {
        const el = node as HTMLElement;
        const style = el.ownerDocument?.defaultView?.getComputedStyle(el);
        return {
          left: (el.clientLeft || 0) + (Number.parseFloat(style?.paddingLeft || '0') || 0),
          top: (el.clientTop || 0) + (Number.parseFloat(style?.paddingTop || '0') || 0),
        };
      });
      x += (box?.x ?? 0) + inset.left;
      y += (box?.y ?? 0) + inset.top;
      await handle.dispose();
    } catch {
      break;
    }
    current = current.parentFrame();
  }
  return { x, y };
}

export async function frameSelectorPrefix(frame: Frame): Promise<string> {
  const parts: string[] = [];
  let current: Frame | null = frame;
  const seen = new Set<Frame>();
  while (current && current.parentFrame() && !seen.has(current)) {
    seen.add(current);
    const parent = current.parentFrame();
    if (!parent) break;
    try {
      const handle = await current.frameElement();
      const selector = await parent.evaluate((node) => {
        const el = node as HTMLElement;
        const api = (window as Window & { __trainer?: TrainerApi }).__trainer;
        if (api?.selector) return api.selector(el);
        if (el.id) return `#${CSS.escape(el.id)}`;
        const tag = el.tagName.toLowerCase();
        const parentEl = el.parentElement;
        if (!parentEl) return tag;
        const same = [...parentEl.children].filter((child) => child.tagName === el.tagName);
        return same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(el) + 1})` : tag;
      }, handle);
      await handle.dispose();
      parts.unshift(selector);
    } catch {
      break;
    }
    current = parent;
  }
  return parts.join(FRAME_PIERCE);
}

async function screenshotFallback(page: Page, frame: Frame): Promise<string> {
  try {
    const handle = await frame.frameElement();
    const box = await handle.boundingBox();
    await handle.dispose();
    if (!box || box.width < 1 || box.height < 1) {
      return '<!DOCTYPE html><html><body></body></html>';
    }
    const png = await page.screenshot({
      clip: {
        x: Math.max(0, box.x),
        y: Math.max(0, box.y),
        width: Math.max(1, box.width),
        height: Math.max(1, box.height),
      },
    });
    const src = `data:image/png;base64,${png.toString('base64')}`;
    return `<!DOCTYPE html><html><body style="margin:0"><img alt="" src="${src}" width="${Math.round(box.width)}" height="${Math.round(box.height)}"></body></html>`;
  } catch {
    return '<!DOCTYPE html><html><body></body></html>';
  }
}

async function freezeFrame(frame: Frame): Promise<string> {
  try {
    return await frame.evaluate(() => {
      const api = (window as Window & { __trainer?: TrainerApi }).__trainer;
      if (!api) return '<!DOCTYPE html><html><body></body></html>';
      try {
        return api.freeze();
      } catch (error) {
        const message = error instanceof Error ? error.message : 'freeze failed';
        return `<!DOCTYPE html><html><body><p>${message.replace(/[<>&]/g, '')}</p></body></html>`;
      }
    });
  } catch {
    return screenshotFallback(frame.page(), frame);
  }
}

async function inlineChildFrames(frame: Frame, html: string): Promise<string> {
  const children = frame.childFrames().filter((child) => {
    try {
      return !child.isDetached();
    } catch {
      return false;
    }
  });
  if (!children.length) return html;
  const dom = new JSDOM(html);
  const document = dom.window.document;
  const nodes = [...document.querySelectorAll('iframe, frame')];
  for (const child of children) {
    let index = -1;
    try {
      const handle = await child.frameElement();
      index = await handle.evaluate((node) => {
        const el = node as Element;
        return [...(el.ownerDocument?.querySelectorAll('iframe, frame') ?? [])].indexOf(el);
      });
      await handle.dispose();
    } catch {
      continue;
    }
    const node = nodes[index];
    if (!node) continue;
    let childHtml = await freezeFrame(child);
    childHtml = await inlineChildFrames(child, childHtml);
    node.setAttribute('srcdoc', childHtml);
    node.removeAttribute('src');
  }
  return `<!DOCTYPE html>\n${document.documentElement.outerHTML}`;
}

export async function freezePage(page: Page): Promise<string> {
  const html = await freezeFrame(page.mainFrame());
  return inlineChildFrames(page.mainFrame(), html);
}

export async function listPageInteractive(page: Page): Promise<DescribedElement[]> {
  const found: DescribedElement[] = [];
  const seen = new Set<string>();
  const pushAll = (items: DescribedElement[]) => {
    for (const item of items) {
      if (seen.has(item.hotspotId) || seen.has(item.selector)) continue;
      seen.add(item.hotspotId);
      seen.add(item.selector);
      found.push(item);
    }
  };
  try {
    const main = await page.evaluate(() => {
      const api = (window as Window & { __trainer?: TrainerApi }).__trainer;
      if (!api) throw new Error('Скрипт снимка не установлен');
      return api.listInteractive();
    });
    pushAll(main);
  } catch (error) {
    throw error instanceof Error ? error : new Error(String(error));
  }
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    if (await frameIsDetached(frame)) continue;
    if (await parentCanAccessFrame(frame)) continue;
    try {
      const items = await frame.evaluate(() => {
        const api = (window as Window & { __trainer?: TrainerApi }).__trainer;
        return api ? api.listInteractive() : [];
      });
      const prefix = await frameSelectorPrefix(frame);
      const offset = await frameOffset(frame);
      pushAll(items.map((item) => rewriteDescribed(item, prefix, offset)));
    } catch {
      /* фрейм уже снят или sandbox без скрипта снимка */
    }
  }
  return found;
}

export async function snapshotPage(page: Page): Promise<unknown> {
  return page.evaluate(() => {
    const api = (window as Window & { __trainer?: TrainerApi }).__trainer;
    if (!api) return null;
    try {
      return api.takeSnapshot();
    } catch (error) {
      return { __error: error instanceof Error ? error.message : String(error) };
    }
  });
}

export async function adjustFrameReport<T extends ReportedLike>(page: Page, frame: Frame, payload: T): Promise<T> {
  const href = page.url();
  if (!(await frameIsolatedFromTop(frame))) {
    return { ...payload, href };
  }
  const prefix = await frameSelectorPrefix(frame);
  const offset = await frameOffset(frame);
  return {
    ...payload,
    href,
    described: rewriteDescribed(payload.described, prefix, offset),
    changedInputs: (payload.changedInputs ?? []).map((item) => ({
      ...item,
      described: rewriteDescribed(item.described, prefix, offset),
    })),
  };
}

export async function evaluateInFrames<T>(page: Page, fn: () => T): Promise<T[]> {
  const results: T[] = [];
  for (const frame of page.frames()) {
    if (await frameIsDetached(frame)) continue;
    try {
      results.push(await frame.evaluate(fn));
    } catch {
      /* detached или ещё не готов */
    }
  }
  return results;
}

export async function setBaselineInFrames(page: Page): Promise<void> {
  await evaluateInFrames(page, () => {
    const setBaseline = (window as Window & { __trainerSetBaseline?: () => void }).__trainerSetBaseline;
    setBaseline?.();
  });
}
