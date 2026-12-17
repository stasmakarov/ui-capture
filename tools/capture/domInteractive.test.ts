/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { findClickTarget, kindOf, labelOf, listInteractive, selectorFor } from './inpage-entry.ts';

const originalRect = HTMLElement.prototype.getBoundingClientRect;

afterEach(() => {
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
