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

  it('закрытый shadow попадает в снимок и не открывает el.shadowRoot для страницы', () => {
    document.body.innerHTML = '<div id="closed"></div><button id="go">OK</button>';
    const host = document.querySelector('#closed');
    const button = document.querySelector('#go');
    if (!host || !button) throw new Error('нет элементов');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<button id="inner">Закрытый</button><input id="secret" type="password" value="closed-secret">';
    const inner = shadow.querySelector('#inner');
    if (!inner) throw new Error('нет inner');
    stubRect(button, 0, 0, 20, 20);
    stubRect(inner, 4, 8, 40, 16);
    expect(host.shadowRoot).toBeNull();
    expect(selectorFor(inner)).toBe('#closed >>> #inner');
    expect(listInteractive(document).some((item) => item.selector === '#closed >>> #inner')).toBe(true);
    const html = freezeDocument(document);
    expect(html).toContain('shadowrootmode="open"');
    expect(html).toContain('Закрытый');
    expect(html).not.toContain('closed-secret');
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

import { afterEach as afterEachMain } from 'vitest';
import { kindOf, labelOf } from './inpage-entry.ts';

const originalRect = HTMLElement.prototype.getBoundingClientRect;

afterEachMain(() => {
  document.body.innerHTML = '';
  HTMLElement.prototype.getBoundingClientRect = originalRect;
});

function layout() {
  HTMLElement.prototype.getBoundingClientRect = function () {
    const el = this as HTMLElement;
    if (el.hidden || el.closest('[hidden]') || el.dataset.offscreen === 'yes') return new DOMRect(0, 4000, 0, 0);
    return new DOMRect(12, 16, 140, 28);
  };
}

describe('kindOf', () => {
  it('сохраняет прежние виды нативных контролов', () => {
    document.body.innerHTML = `
      <textarea id="note"></textarea>
      <select id="law"></select>
      <input id="text" type="text">
      <input id="hidden" type="hidden">
      <input id="submit" type="submit">
      <input id="check" type="checkbox">
      <button id="go" type="button">Go</button>
      <div id="tab" role="tab">Tab</div>
      <a id="link" href="/next">Next</a>
      <div id="ca-nav"><a id="ca-link" href="#a">A</a></div>
      <div id="role-button" role="button">Press</div>
      <p id="plain">Текст</p>
    `;
    const kind = (id: string) => kindOf(document.getElementById(id)!);
    expect(kind('note')).toBe('textarea');
    expect(kind('law')).toBe('select');
    expect(kind('text')).toBe('input');
    expect(kind('hidden')).toBeNull();
    expect(kind('submit')).toBe('button');
    expect(kind('check')).toBe('clickable');
    expect(kind('go')).toBe('button');
    expect(kind('tab')).toBe('tab');
    expect(kind('link')).toBe('link');
    expect(kind('ca-link')).toBe('tab');
    expect(kind('role-button')).toBe('button');
    expect(kind('plain')).toBeNull();
  });

  it('узнаёт ARIA-контролы, summary, связанный label и только интерактивные row/gridcell', () => {
    document.body.innerHTML = `
      <div id="mi" role="menuitem">Open</div>
      <div id="mic" role="menuitemcheckbox">Check</div>
      <div id="mir" role="menuitemradio">Radio</div>
      <div id="opt" role="option">Option</div>
      <div id="combo" role="combobox">Combo</div>
      <div id="list" role="listbox">List</div>
      <div id="box" role="checkbox">Box</div>
      <div id="radio" role="radio">Radio</div>
      <div id="sw" role="switch">On</div>
      <div id="lnk" role="link">Link</div>
      <div id="tree" role="treeitem">Node</div>
      <div id="cell" role="gridcell">Cell</div>
      <div id="cell-on" role="gridcell" tabindex="0">Cell</div>
      <div id="cell-sel" role="gridcell" aria-selected="false">Cell</div>
      <summary id="sum">More</summary>
      <label id="for-label" for="name">Name</label>
      <input id="name" type="text">
      <label id="wrap-label">Agree <input id="agree" type="checkbox"></label>
      <label id="bare">Just text</label>
      <div id="row" role="row">Row</div>
      <div id="row-on" role="row" tabindex="0">Row</div>
      <div id="row-click" role="row" onclick="void 0">Row</div>
      <p id="stop" tabindex="0">Custom</p>
      <span id="prog" tabindex="-1">Skip</span>
    `;
    const kind = (id: string) => kindOf(document.getElementById(id)!);
    expect(kind('mi')).toBe('button');
    expect(kind('mic')).toBe('clickable');
    expect(kind('mir')).toBe('clickable');
    expect(kind('opt')).toBe('clickable');
    expect(kind('combo')).toBe('clickable');
    expect(kind('list')).toBe('clickable');
    expect(kind('box')).toBe('clickable');
    expect(kind('radio')).toBe('clickable');
    expect(kind('sw')).toBe('clickable');
    expect(kind('lnk')).toBe('link');
    expect(kind('tree')).toBe('clickable');
    expect(kind('cell')).toBeNull();
    expect(kind('cell-on')).toBe('clickable');
    expect(kind('cell-sel')).toBe('clickable');
    expect(kind('sum')).toBe('clickable');
    expect(kind('for-label')).toBe('clickable');
    expect(kind('wrap-label')).toBe('clickable');
    expect(kind('bare')).toBeNull();
    expect(kind('row')).toBeNull();
    expect(kind('row-on')).toBe('clickable');
    expect(kind('row-click')).toBe('clickable');
    expect(kind('stop')).toBe('clickable');
    expect(kind('prog')).toBeNull();
  });
});

describe('findClickTarget', () => {
  it('берёт узкий контрол и не принимает статический текст', () => {
    document.body.innerHTML = `
      <p id="plain">Текст</p>
      <div id="mi" role="menuitem"><span id="mi-label">Open</span></div>
      <div id="wrap" tabindex="0"><button id="inner" type="button">Inner</button></div>
      <button id="host" type="button"><span id="inner-tab" tabindex="0">Go</span></button>
      <div id="list" role="listbox">
        <div id="opt" role="option">One</div>
        <div id="row" role="row" tabindex="0">Row</div>
      </div>
      <div id="plain-row" role="row"><span id="plain-row-text">Static</span></div>
      <div id="custom" tabindex="0">Custom</div>
    `;
    const target = (id: string) => findClickTarget(document.getElementById(id)!);
    expect(target('plain')).toBeNull();
    expect(target('mi-label')).toBe(document.getElementById('mi'));
    expect(target('inner')).toBe(document.getElementById('inner'));
    expect(target('wrap')).toBe(document.getElementById('wrap'));
    expect(target('inner-tab')).toBe(document.getElementById('host'));
    expect(target('opt')).toBe(document.getElementById('opt'));
    expect(target('row')).toBe(document.getElementById('row'));
    expect(target('plain-row')).toBeNull();
    expect(target('plain-row-text')).toBeNull();
    expect(target('custom')).toBe(document.getElementById('custom'));
  });
});

describe('selectorFor', () => {
  it('не меняет прежние устойчивые селекторы', () => {
    document.body.innerHTML = `
      <button id="save" aria-label="Save" data-testid="save-btn" name="save">Save</button>
      <button id="1bad" data-testid="go">Go</button>
      <input name="query" aria-label="Query">
      <button class="primary-action" aria-label="Run">Run</button>
      <div id="tools"><button type="button">OK</button></div>
    `;
    expect(selectorFor(document.getElementById('save')!)).toBe('#save');
    expect(selectorFor(document.getElementById('1bad')!)).toBe('[data-testid="go"]');
    expect(selectorFor(document.querySelector('input')!)).toBe('input[name="query"]');
    expect(selectorFor(document.querySelector('.primary-action')!)).toBe('button.primary-action');
    expect(selectorFor(document.querySelector('#tools button')!)).toBe('#tools button');
  });

  it('использует aria-label и role, когда id, testid и name нет', () => {
    document.body.innerHTML = `
      <div role="menuitem" aria-label="Export">Export</div>
      <div role="switch">On</div>
      <div role="menuitem" aria-label="Open">A</div>
      <div role="menuitem" aria-label="Open">B</div>
      <div role="menuitem" aria-label='Say "hi"'>Quote</div>
    `;
    const exportItem = document.querySelector('[aria-label="Export"]')!;
    const onlySwitch = document.querySelector('[role="switch"]')!;
    expect(selectorFor(exportItem)).toBe('[role="menuitem"][aria-label="Export"]');
    expect(selectorFor(onlySwitch)).toBe('div[role="switch"]');
    const quoted = [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.getAttribute('aria-label') === 'Say "hi"')!;
    expect(document.querySelector(selectorFor(quoted))).toBe(quoted);
    const [first, second] = [...document.querySelectorAll('[aria-label="Open"]')];
    const firstSelector = selectorFor(first!);
    const secondSelector = selectorFor(second!);
    expect(firstSelector).not.toBe(secondSelector);
    expect(document.querySelector(firstSelector)).toBe(first);
    expect(document.querySelector(secondSelector)).toBe(second);
    expect(selectorFor(exportItem)).toBe(selectorFor(exportItem));
  });
});

describe('labelOf', () => {
  it('берёт aria-label, aria-labelledby, label и запасные подписи', () => {
    document.body.innerHTML = `
      <span id="cap">Видимая подпись</span>
      <button id="named" aria-label="Сохранить черновик" aria-labelledby="cap">текст</button>
      <button id="by">текст</button>
      <label for="q">Запрос</label>
      <input id="q" placeholder="Поиск">
      <input id="bare" placeholder="Только placeholder">
      <button id="spaced">Save   draft</button>
    `;
    document.getElementById('by')!.setAttribute('aria-labelledby', 'cap');
    expect(labelOf(document.getElementById('named')!)).toBe('Сохранить черновик');
    expect(labelOf(document.getElementById('by')!)).toBe('Видимая подпись');
    expect(labelOf(document.getElementById('q')!)).toBe('Запрос');
    expect(labelOf(document.getElementById('bare')!)).toBe('Только placeholder');
    expect(labelOf(document.getElementById('spaced')!)).toBe('Save draft');
  });
});

describe('listInteractive', () => {
  it('перечисляет живые контролы и пропускает статичный текст', () => {
    layout();
    document.body.innerHTML = `
      <button id="go" type="button">Go</button>
      <div id="mi" role="menuitem">Open</div>
      <summary id="sum">More</summary>
      <label id="for-label" for="name">Name</label>
      <input id="name" type="text">
      <label id="bare">Просто текст</label>
      <p id="plain">Абзац</p>
      <div id="row" role="row">Строка</div>
      <div id="row-on" role="row" tabindex="0">Строка</div>
      <div id="cell" role="gridcell">Ячейка</div>
      <div id="cell-on" role="gridcell" aria-selected="true">Ячейка</div>
      <div id="custom" tabindex="0">Custom</div>
      <input id="secret" type="hidden" value="x">
      <button id="below" type="button" data-offscreen="yes">Ниже</button>
      <div id="hidden-box" role="checkbox" hidden>Скрыт</div>
    `;
    const selectors = listInteractive().map((item) => item.selector);
    expect(selectors).toEqual(expect.arrayContaining([
      '#go',
      '#mi',
      '#sum',
      '#for-label',
      '#name',
      '#row-on',
      '#cell-on',
      '#custom',
    ]));
    for (const selector of ['#bare', '#plain', '#row', '#cell', '#secret', '#below', '#hidden-box']) {
      expect(selectors).not.toContain(selector);
    }
  });
});
