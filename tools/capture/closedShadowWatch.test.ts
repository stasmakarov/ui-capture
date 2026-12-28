import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { recorderScript } from './interactive.ts';

type QueueItem = { type: string; described?: { hotspotId: string } };

function setup() {
  const dom = new JSDOM('<!DOCTYPE html><div id="app"></div>', { url: 'https://example.test/', runScripts: 'dangerously' });
  const window = dom.window;
  const view = window as unknown as {
    __trainer: { describe: (el: Element) => { hotspotId: string; label: string; selector: string } };
    __trainerQueue: QueueItem[];
    __trainerClosedObserver?: unknown;
    chrome?: { dom?: { openOrClosedShadowRoot?: (el: Element) => ShadowRoot | null } };
  };
  view.__trainer = {
    describe: (el) => ({ hotspotId: el.id || el.tagName, label: el.id || el.tagName, selector: el.id || el.tagName }),
  };
  const closedRoots = new WeakMap<Element, ShadowRoot>();
  const original = window.Element.prototype.attachShadow;
  window.Element.prototype.attachShadow = function (this: Element, init: ShadowRootInit) {
    const root = original.call(this, init);
    closedRoots.set(this, root);
    return root;
  };
  view.chrome = { dom: { openOrClosedShadowRoot: (el) => closedRoots.get(el) ?? el.shadowRoot ?? null } };
  return { dom, window, view };
}

function inject(window: JSDOM['window']) {
  const script = window.document.createElement('script');
  script.textContent = recorderScript;
  window.document.body.appendChild(script);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('наблюдение за закрытыми shadow без полного сканирования', () => {
  it('не обходит весь документ на каждую мутацию', async () => {
    const { window } = setup();
    const app = window.document.querySelector('#app')!;
    for (let i = 0; i < 50; i += 1) {
      const div = window.document.createElement('div');
      div.textContent = 'row ' + i;
      app.appendChild(div);
    }
    inject(window);
    const proto = window.Document.prototype;
    const originalAll = proto.querySelectorAll;
    let documentWide = 0;
    proto.querySelectorAll = function (this: Document, selector: string) {
      if (this === window.document && selector === '*') documentWide += 1;
      return originalAll.call(this, selector);
    } as typeof proto.querySelectorAll;
    try {
      for (let i = 0; i < 40; i += 1) {
        const span = window.document.createElement('span');
        span.textContent = 'tick';
        app.appendChild(span);
        app.firstElementChild!.setAttribute('data-i', String(i));
        await wait(5);
      }
      await wait(400);
    } finally {
      proto.querySelectorAll = originalAll;
    }
    expect(documentWide).toBe(0);
  });

  it('подключает закрытый shadow у добавленного позже узла', async () => {
    const { window, view } = setup();
    const host = window.document.createElement('div');
    host.id = 'late-host';
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<section><button id="late-inner"><span id="late-label">OK</span></button></section>';
    // Корень создан до вставки: слушатели навешиваются только когда узел найден при сканировании добавленных узлов.
    const wrapper = window.document.createElement('div');
    wrapper.appendChild(host);
    inject(window);
    window.document.querySelector('#app')!.appendChild(wrapper);
    await wait(500);
    shadow.querySelector('#late-label')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: false }));
    const click = view.__trainerQueue.find((item) => item.type === 'click');
    expect(click?.described?.hotspotId).toBe('late-inner');
  });

  it('повторная вставка скрипта не ставит второй наблюдатель', () => {
    const { window, view } = setup();
    const Original = window.MutationObserver;
    let created = 0;
    (window as unknown as { MutationObserver: unknown }).MutationObserver = class extends Original {
      constructor(cb: MutationCallback) {
        super(cb);
        created += 1;
      }
    };
    inject(window);
    const first = view.__trainerClosedObserver;
    inject(window);
    expect(created).toBe(1);
    expect(first).toBeTruthy();
    expect(view.__trainerClosedObserver).toBe(first);
  });
});
