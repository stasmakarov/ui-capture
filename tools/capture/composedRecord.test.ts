import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { recorderScript } from './interactive.ts';

type QueueItem = {
  type: string;
  value?: string;
  text?: string;
  described?: { hotspotId: string };
  changedInputs?: Array<{ value: string; described: { hotspotId: string } }>;
};

function install(dom: JSDOM, describeEl?: (el: Element) => { hotspotId: string; inputType?: string; label: string; selector: string; autocomplete?: string }) {
  const window = dom.window;
  const view = window as unknown as {
    __trainer: { describe: (el: Element) => { hotspotId: string; inputType?: string; label: string; selector: string; autocomplete?: string } };
    __trainerQueue: QueueItem[];
    __trainerSetBaseline: () => void;
    __trainerBaseline: Record<string, { value: string }>;
  };
  view.__trainer = {
    describe: describeEl ?? ((el) => ({
      hotspotId: el.id || el.tagName,
      inputType: el.getAttribute('type') ?? undefined,
      label: el.id || el.tagName,
      selector: el.id || el.tagName,
      autocomplete: el.getAttribute('autocomplete') ?? undefined,
    })),
  };
  const script = window.document.createElement('script');
  script.textContent = recorderScript;
  window.document.body.appendChild(script);
  return { window, view };
}

describe('recorderScript в shadow и iframe', () => {
  it('клик и select внутри открытого shadow бьют во внутренний узел и не пишут пароль', () => {
    const dom = new JSDOM('<!DOCTYPE html><div id="host"></div>', { url: 'https://example.test/', runScripts: 'dangerously' });
    const { window, view } = install(dom);
    const host = window.document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <input id="pw" type="password" value="s3cret">
      <input id="np" type="text" autocomplete="new-password" value="n3w-secret">
      <input id="name" value="ann">
      <button id="inner"><span id="label">OK</span></button>
      <select id="law"><option value="fz44">44-ФЗ</option></select>`;
    const pw = shadow.querySelector('#pw');
    const name = shadow.querySelector('#name');
    const button = shadow.querySelector('#label');
    const select = shadow.querySelector('#law') as HTMLSelectElement | null;
    if (!pw || !name || !button || !select) throw new Error('нет элементов');

    pw.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(view.__trainerQueue).toEqual([]);

    name.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    expect(view.__trainerQueue.map((item) => item.value)).toEqual(['ann']);

    select.value = 'fz44';
    select.dispatchEvent(new window.Event('change', { bubbles: true, composed: true }));
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true }));

    const selectEvent = view.__trainerQueue.find((item) => item.type === 'select');
    expect(selectEvent?.described?.hotspotId).toBe('law');
    expect(selectEvent?.value).toBe('fz44');
    expect(selectEvent?.text).toBe('44-ФЗ');
    const click = view.__trainerQueue.find((item) => item.type === 'click');
    expect(click?.described?.hotspotId).toBe('inner');
    const values = (click?.changedInputs ?? []).map((item) => item.value);
    expect(values).toContain('ann');
    expect(values).not.toContain('s3cret');
    expect(values).not.toContain('n3w-secret');
    expect(JSON.stringify(view.__trainerQueue)).not.toContain('s3cret');
    expect(JSON.stringify(view.__trainerQueue)).not.toContain('n3w-secret');

    view.__trainerSetBaseline();
    expect(JSON.stringify(view.__trainerBaseline)).not.toContain('s3cret');
    expect(JSON.stringify(view.__trainerBaseline)).not.toContain('n3w-secret');
    expect(view.__trainerBaseline.name?.value).toBe('ann');
  });

  it('клик внутри закрытого shadow пишет внутреннюю кнопку', () => {
    const dom = new JSDOM('<!DOCTYPE html><div id="host"></div>', { url: 'https://example.test/', runScripts: 'dangerously' });
    const { window, view } = install(dom);
    const host = window.document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<button id="inner"><span id="label">OK</span></button>';
    const button = shadow.querySelector('#label');
    if (!button) throw new Error('нет кнопки');
    button.dispatchEvent(new window.MouseEvent('click', { bubbles: true, composed: true }));
    const click = view.__trainerQueue.find((item) => item.type === 'click');
    expect(click?.described?.hotspotId).toBe('inner');
    expect(host.shadowRoot).toBeNull();
  });

  it('видит поля same-origin iframe и пропускает пароль, а чужой фрейм не роняет скрипт', () => {
    const dom = new JSDOM('<!DOCTYPE html><button id="go">Дальше</button><iframe id="frame"></iframe>', {
      url: 'https://example.test/',
      runScripts: 'dangerously',
    });
    const { window, view } = install(dom);
    const frame = window.document.querySelector('#frame') as HTMLIFrameElement;
    const child = frame.contentDocument;
    if (!child) throw new Error('нет документа фрейма');
    child.body.innerHTML = '<input id="pw" type="password" value="frame-secret"><input id="name" value="inside">';
    window.document.querySelector('#go')!.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
    const click = view.__trainerQueue.find((item) => item.type === 'click');
    const values = (click?.changedInputs ?? []).map((item) => item.value);
    expect(values).toContain('inside');
    expect(values).not.toContain('frame-secret');
    expect(JSON.stringify(view.__trainerQueue)).not.toContain('frame-secret');

    const childWindow = frame.contentWindow;
    if (!childWindow) throw new Error('нет окна фрейма');
    const childEvents = childWindow as unknown as {
      MouseEvent: typeof MouseEvent;
      KeyboardEvent: typeof KeyboardEvent;
      document: Document;
    };
    const childView = childWindow as unknown as { __trainerQueue?: QueueItem[] };
    const script = childWindow.document.createElement('script');
    (childWindow as unknown as { __trainer: { describe: (el: Element) => { hotspotId: string } } }).__trainer = {
      describe: (el) => ({ hotspotId: el.id || el.tagName }),
    };
    script.textContent = recorderScript;
    childWindow.document.body.appendChild(script);
    child.querySelector('#name')!.dispatchEvent(new childEvents.MouseEvent('click', { bubbles: true }));
    childEvents.document.querySelector('input#name')?.dispatchEvent(new childEvents.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const childPw = child.querySelector('#pw');
    childPw?.dispatchEvent(new childEvents.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    const childValues = (childView.__trainerQueue ?? []).map((item) => item.value);
    expect(childValues).toContain('inside');
    expect(childValues).not.toContain('frame-secret');

    const blocked = window.document.createElement('iframe');
    window.document.body.appendChild(blocked);
    const blockedWindow = blocked.contentWindow as unknown as {
      document: Document;
      MouseEvent: typeof MouseEvent;
    } | null;
    if (!blockedWindow) throw new Error('нет окна');
    Object.defineProperty(window.document, 'documentElement', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    try {
      const blockedScript = blockedWindow.document.createElement('script');
      blockedScript.textContent = recorderScript;
      expect(() => blockedWindow.document.body.appendChild(blockedScript)).not.toThrow();
      blockedWindow.document.body.innerHTML = '<button id="framed">Во фрейме</button>';
      (blockedWindow as unknown as { __trainer: { describe: (el: Element) => { hotspotId: string } } }).__trainer = {
        describe: (el) => ({ hotspotId: el.id || el.tagName }),
      };
      blockedWindow.document.querySelector('#framed')?.dispatchEvent(new blockedWindow.MouseEvent('click', { bubbles: true }));
      expect((blockedWindow as unknown as { __trainerQueue?: Array<{ described?: { hotspotId: string } }> }).__trainerQueue?.some((item) => item.described?.hotspotId === 'framed')).toBe(true);
    } finally {
      delete (window.document as unknown as { documentElement?: unknown }).documentElement;
    }
  });
});
