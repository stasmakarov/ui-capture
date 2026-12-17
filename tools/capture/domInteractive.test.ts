// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { selectOptionValues } from '../../shared/lesson.ts';
import { TRAINER_SCROLL_LEFT, TRAINER_SCROLL_TOP, restoreFrozenScroll } from '../../shared/frozenDom.ts';
import { applyHotspots } from '../builder/html.ts';
import {
  blankSecretInputs,
  describeElement,
  findClickTarget,
  freezeDocument,
  listInteractive,
  selectorFor,
  viewportBox,
} from './domInteractive.ts';
import './inpage-entry.ts';

function stubRect(el: Element, x: number, y: number, width: number, height: number) {
  el.getBoundingClientRect = () => ({
    x,
    y,
    width,
    height,
    top: y,
    left: x,
    bottom: y + height,
    right: x + width,
    toJSON() {
      return {};
    },
  });
}

describe('светлый DOM остаётся прежним', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    document.documentElement.removeAttribute(TRAINER_SCROLL_TOP);
    document.documentElement.removeAttribute(TRAINER_SCROLL_LEFT);
  });

  it('селектор кнопки с id не меняется', () => {
    document.body.innerHTML = '<button id="go">Дальше</button><input name="q" value="поиск">';
    const button = document.querySelector('#go');
    const field = document.querySelector('input');
    if (!button || !field) throw new Error('нет элементов');
    expect(selectorFor(button)).toBe('#go');
    expect(selectorFor(field)).toBe('input[name="q"]');
  });
});

describe('открытый shadow DOM', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('строит прокалывающий селектор, находит цель клика и не светит пароль', () => {
    document.body.innerHTML = '<div id="host"></div><label for="inner">Имя</label>';
    const host = document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>.field{color:navy}</style>
      <span id="mid"></span>
      <input id="pw" type="password" value="s3cret-attr" aria-label="Пароль">
      <input id="np" type="text" autocomplete="current-password">
      <input id="inner">
      <button id="go"><span id="label">OK</span></button>`;
    const mid = shadow.querySelector('#mid');
    if (!mid) throw new Error('нет mid');
    const nested = mid.attachShadow({ mode: 'open' });
    nested.innerHTML = '<input id="deep" value="глубина">';
    const sheet = new CSSStyleSheet();
    sheet.replaceSync('.skin{color:red}');
    shadow.adoptedStyleSheets = [sheet];

    const deep = nested.querySelector('#deep');
    const button = shadow.querySelector('#go');
    const pw = shadow.querySelector('#pw') as HTMLInputElement;
    const np = shadow.querySelector('#np') as HTMLInputElement;
    const inner = shadow.querySelector('#inner') as HTMLInputElement;
    if (!deep || !button || !pw || !np || !inner) throw new Error('нет полей');
    pw.value = 's3cret-live';
    np.value = 'n3w-secret-live';
    inner.value = 'ann-live';

    expect(selectorFor(inner)).toBe('#host >>> #inner');
    expect(selectorFor(deep)).toBe('#host >>> #mid >>> #deep');
    expect(describeElement(pw).label).toBe('Пароль');
    expect(describeElement(pw).label).not.toContain('s3cret');
    np.removeAttribute('aria-label');
    expect(describeElement(np).label).not.toContain('n3w-secret');
    expect(describeElement(inner).label).toBe('ann-live');

    let clicked: Element | null = null;
    document.addEventListener('click', (event) => {
      clicked = findClickTarget(event);
    }, true);
    shadow.querySelector('#label')!.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true }));
    expect(clicked).toBe(button);

    stubRect(button, 10, 20, 40, 18);
    stubRect(inner, 10, 40, 80, 24);
    const listed = listInteractive(document).map((item) => item.selector);
    expect(listed).toContain('#host >>> #go');
    expect(listed).toContain('#host >>> #inner');
    const go = listInteractive(document).find((item) => item.selector === '#host >>> #go');
    expect(go?.box).toEqual({ x: 10, y: 20, width: 40, height: 18 });

    const html = freezeDocument(document);
    expect(html).toContain('shadowrootmode="open"');
    expect(html).toContain('.field{color:navy}');
    expect(html).toContain('color: red');
    expect(html).toContain('data-trainer-adopted');
    expect(html).toContain('ann-live');
    expect(html).toContain('глубина');
    expect(html).not.toContain('s3cret');
    expect(html).not.toContain('n3w-secret');
    expect(html).not.toMatch(/type="password"[^>]*value=/);
  });

  it('blankSecretInputs чистит пароль в shadow и возвращает его', () => {
    document.body.innerHTML = '<input id="light" type="password" value="keep-light"><div id="host"></div>';
    const light = document.querySelector('#light') as HTMLInputElement;
    light.value = 'keep-light-live';
    const host = document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<input id="pw" type="password" value="s3cret"><input id="np" type="text" autocomplete="new-password" value="n3w">';
    const pw = shadow.querySelector('#pw') as HTMLInputElement;
    const np = shadow.querySelector('#np') as HTMLInputElement;
    pw.value = 's3cret-live';
    np.value = 'n3w-live';
    const restore = blankSecretInputs(document);
    expect(light.value).toBe('keep-light-live');
    expect(pw.value).toBe('');
    expect(np.value).toBe('');
    restore();
    expect(pw.value).toBe('s3cret-live');
    expect(np.value).toBe('n3w-live');
  });

  it('закрытый shadow не роняет обход и не попадает в снимок', () => {
    document.body.innerHTML = '<div id="closed"></div><button id="go">OK</button>';
    const host = document.querySelector('#closed');
    const button = document.querySelector('#go');
    if (!host || !button) throw new Error('нет элементов');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<input type="password" value="closed-secret">';
    stubRect(button, 0, 0, 20, 20);
    expect(() => listInteractive(document)).not.toThrow();
    expect(freezeDocument(document)).not.toContain('closed-secret');
  });
});

describe('same-origin iframe', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('переводит box в координаты верхнего окна и прячет пароль фрейма', () => {
    const frame = document.createElement('iframe');
    frame.id = 'frame';
    document.body.appendChild(frame);
    const doc = frame.contentDocument;
    if (!doc) throw new Error('нет документа фрейма');
    doc.body.innerHTML = '<button id="go">OK</button><input id="pw" type="password" value="frame-secret"><input id="name" autocomplete="current-password" value="frame-new">';
    const button = doc.querySelector('#go');
    const pw = doc.querySelector('#pw') as HTMLInputElement;
    const name = doc.querySelector('#name') as HTMLInputElement;
    if (!button) throw new Error('нет кнопки');
    stubRect(frame, 100, 40, 400, 300);
    stubRect(button, 8, 12, 30, 16);
    expect(selectorFor(button)).toBe('#frame >> #go');
    expect(viewportBox(button)).toEqual({ x: 108, y: 52, width: 30, height: 16 });
    const listed = listInteractive(document).find((item) => item.selector === '#frame >> #go');
    expect(listed?.box).toEqual({ x: 108, y: 52, width: 30, height: 16 });

    pw.value = 'frame-secret-live';
    name.value = 'frame-new-live';
    const restore = blankSecretInputs(document);
    expect(pw.value).toBe('');
    expect(name.value).toBe('');
    expect(describeElement(pw).label).not.toContain('frame-secret');
    restore();
    expect(pw.value).toBe('frame-secret-live');
    expect(name.value).toBe('frame-new-live');

    const blocked = document.createElement('iframe');
    document.body.appendChild(blocked);
    Object.defineProperty(blocked, 'contentDocument', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(() => listInteractive(document)).not.toThrow();
    expect(() => blankSecretInputs(document)()).not.toThrow();
    expect(listInteractive(document).some((item) => item.selector === '#frame >> #go')).toBe(true);
    blocked.remove();
  });
});

describe('прокрутка в снимке и при показе', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('запекает scroll окна и внутренней панели, а показ возвращает их', () => {
    const panel = document.createElement('div');
    panel.id = 'panel';
    document.body.appendChild(panel);
    panel.scrollTop = 80;
    panel.scrollLeft = 15;
    const previousX = Object.getOwnPropertyDescriptor(window, 'scrollX');
    const previousY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    Object.defineProperty(window, 'scrollX', { configurable: true, get: () => 12 });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => 180 });
    const html = freezeDocument(document);
    if (previousX) Object.defineProperty(window, 'scrollX', previousX);
    if (previousY) Object.defineProperty(window, 'scrollY', previousY);
    expect(html).toContain(`${TRAINER_SCROLL_TOP}="180"`);
    expect(html).toContain(`${TRAINER_SCROLL_LEFT}="12"`);
    expect(html).toMatch(new RegExp(`id="panel"[^>]*${TRAINER_SCROLL_TOP}="80"`));
    expect(html).toMatch(new RegExp(`id="panel"[^>]*${TRAINER_SCROLL_LEFT}="15"`));

    const parsed = new DOMParser().parseFromString(html, 'text/html');
    restoreFrozenScroll(parsed, null);
    expect(parsed.documentElement.scrollTop).toBe(180);
    expect(parsed.documentElement.scrollLeft).toBe(12);
    expect(parsed.querySelector('#panel')?.scrollTop).toBe(80);
    expect(parsed.querySelector('#panel')?.scrollLeft).toBe(15);
    restoreFrozenScroll(parsed, { x: 1, y: 5 });
    expect(parsed.documentElement.scrollTop).toBe(5);
    expect(parsed.querySelector('#panel')?.scrollTop).toBe(80);
  });
});

describe('hotspot в замороженном shadow', () => {
  it('помечает кнопку внутри шаблона и читает опции select', () => {
    const html = `<!DOCTYPE html><div id="host"><template shadowrootmode="open"><button id="go">OK</button><select id="law"><option value="fz44">44-ФЗ</option></select></template></div>`;
    const marked = applyHotspots(html, [{
      hotspotId: 'h-go',
      selector: '#host >>> #go',
      kind: 'button',
      label: 'OK',
      box: { x: 1, y: 2, width: 10, height: 10 },
    }], 'https://example.test/');
    expect(marked.missing).toEqual([]);
    expect(marked.html).toContain('data-hotspot="h-go"');
    expect(selectOptionValues(html, '#host >>> #law')).toEqual([{ value: 'fz44', text: '44-ФЗ' }]);
    const plain = applyHotspots('<button id="go">OK</button>', [{
      hotspotId: 'h-go',
      selector: '#go',
      kind: 'button',
      label: 'OK',
      box: { x: 0, y: 0, width: 8, height: 8 },
    }], 'https://example.test/');
    expect(plain.missing).toEqual([]);
    expect(plain.html).toContain('data-hotspot="h-go"');
  });
});

describe('вход inpage', () => {
  it('отдаёт listInteractive через window.__trainer', () => {
    document.body.innerHTML = '<button id="go">OK</button>';
    const button = document.querySelector('#go');
    if (!button) throw new Error('нет кнопки');
    stubRect(button, 0, 0, 20, 20);
    const api = (window as Window & { __trainer: { listInteractive: () => { selector: string }[]; query: (selector: string) => Element | null } }).__trainer;
    expect(api.listInteractive().some((item) => item.selector === '#go')).toBe(true);
    expect(api.query('#go')).toBe(button);
  });
});
