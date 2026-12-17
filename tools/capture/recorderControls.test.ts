import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { recorderScript } from './interactive.ts';

type Item = { type: string; described: { hotspotId: string } };

function recorded(html: string) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, {
    url: 'https://example.test/lesson',
    runScripts: 'dangerously',
  });
  const { window } = dom;
  const view = window as unknown as {
    __trainer: { describe: (el: Element) => { hotspotId: string } };
    __trainerQueue: Item[];
  };
  view.__trainer = {
    describe: (el: Element) => ({ hotspotId: el.id || el.getAttribute('role') || el.tagName.toLowerCase() }),
  };
  window.eval(recorderScript);
  const click = (id: string) => {
    const el = window.document.getElementById(id);
    if (!el) throw new Error(`нет #${id}`);
    el.dispatchEvent(new window.MouseEvent('click', { bubbles: true, cancelable: true }));
  };
  return {
    click,
    ids: () => view.__trainerQueue.map((item) => item.described.hotspotId),
    types: () => view.__trainerQueue.map((item) => item.type),
  };
}

describe('recorderScript', () => {
  it('содержит тот же поиск контрола, что и снимок страницы', () => {
    expect(recorderScript).toContain('function findClickTarget');
    expect(recorderScript).toContain('function kindOf');
    expect(recorderScript).toContain('function controlOfLabel');
  });

  it('пишет кастомные контролы и не пишет статичный текст', () => {
    const page = recorded(`
      <div id="mi" role="menuitem"><span id="mi-label">Open</span></div>
      <div id="sw" role="switch">On</div>
      <summary id="sum">More</summary>
      <div id="custom" tabindex="0">Custom</div>
      <div id="wrap" tabindex="0"><button id="inner" type="button">Inner</button></div>
      <button id="host" type="button"><span id="inner-tab" tabindex="0">Go</span></button>
      <div id="row" role="row">Static</div>
      <div id="row-on" role="row" tabindex="0">Pick</div>
      <div id="cell" role="gridcell">Nope</div>
      <div id="cell-on" role="gridcell" tabindex="0">Yes</div>
      <div id="list" role="listbox"><div id="opt" role="option">One</div></div>
      <p id="plain">Абзац</p>
    `);
    page.click('mi-label');
    page.click('sw');
    page.click('sum');
    page.click('custom');
    page.click('inner');
    page.click('wrap');
    page.click('inner-tab');
    page.click('row');
    page.click('row-on');
    page.click('cell');
    page.click('cell-on');
    page.click('opt');
    page.click('list');
    page.click('plain');
    expect(page.ids()).toEqual([
      'mi',
      'sw',
      'sum',
      'custom',
      'inner',
      'wrap',
      'host',
      'row-on',
      'cell-on',
      'opt',
      'list',
    ]);
    expect(page.types().every((type) => type === 'click')).toBe(true);
  });

  it('не дублирует клик по label и связанному checkbox', () => {
    const page = recorded(`
      <label id="agree-label" for="agree">Согласен</label>
      <input id="agree" type="checkbox">
      <label id="wrap">Внутри <input id="inside" type="checkbox"></label>
      <button id="later" type="button">Дальше</button>
    `);
    page.click('agree-label');
    page.click('wrap');
    expect(page.ids()).toEqual(['agree', 'inside']);
    page.click('agree');
    page.click('later');
    expect(page.ids()).toEqual(['agree', 'inside', 'agree', 'later']);
  });

  it('не пишет клик по label текстового поля и select', () => {
    const page = recorded(`
      <label id="name-label" for="name">Имя</label>
      <input id="name" type="text">
      <label id="law-label" for="law">Закон</label>
      <select id="law"><option value="fz44">44-ФЗ</option></select>
      <p id="plain">Текст</p>
    `);
    page.click('name-label');
    page.click('name');
    page.click('law-label');
    page.click('law');
    page.click('plain');
    expect(page.ids()).toEqual([]);
  });
});
