// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  FRAME_PIERCE,
  SHADOW_PIERCE,
  TRAINER_SCROLL_LEFT,
  TRAINER_SCROLL_TOP,
  querySelectorDeep,
  querySelectorPiercing,
  readPageScroll,
  restoreFrozenScroll,
  sameOriginDocument,
} from './frozenDom.ts';

describe('селекторы shadow и iframe', () => {
  it('обычный CSS не режется комбинаторами прокола', () => {
    document.body.innerHTML = '<div id="wrap"><span id="item">текст</span></div>';
    const span = document.querySelector('#item');
    expect(span).toBeTruthy();
    expect(querySelectorPiercing(document, 'div > span')).toBe(span);
    expect(querySelectorPiercing(document, '#wrap > #item')).toBe(span);
    expect('div > span'.includes(FRAME_PIERCE)).toBe(false);
    expect('#host >>> input'.includes(FRAME_PIERCE)).toBe(false);
    expect('#host >>> input'.includes(SHADOW_PIERCE)).toBe(true);
  });

  it('находит узел в декларативном shadow и во вложенном корне', () => {
    document.body.innerHTML = `
      <div id="host">
        <template shadowrootmode="open">
          <span id="mid">
            <template shadowrootmode="open"><input id="deep" value="v"></template>
          </span>
          <button id="go">OK</button>
        </template>
      </div>`;
    const button = querySelectorPiercing(document, '#host >>> #go');
    const input = querySelectorPiercing(document, '#host >>> #mid >>> #deep');
    expect(button?.id).toBe('go');
    expect(input?.id).toBe('deep');
    expect((input as HTMLInputElement | null)?.value).toBe('v');
  });

  it('переводит селектор во same-origin iframe и не бросает на cross-origin', () => {
    document.body.innerHTML = '';
    const frame = document.createElement('iframe');
    frame.id = 'frame';
    document.body.appendChild(frame);
    const button = frame.contentDocument!.createElement('button');
    button.id = 'go';
    frame.contentDocument!.body.appendChild(button);
    expect(querySelectorPiercing(document, `#frame${FRAME_PIERCE}#go`)).toBe(button);

    const blocked = document.createElement('iframe');
    blocked.id = 'blocked';
    document.body.appendChild(blocked);
    Object.defineProperty(blocked, 'contentDocument', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(sameOriginDocument(blocked)).toBeNull();
    expect(querySelectorPiercing(document, `#blocked${FRAME_PIERCE}#go`)).toBeNull();
    expect(querySelectorPiercing(document, `#frame${FRAME_PIERCE}#go`)).toBe(button);
  });

  it('находит узел в закрытом shadow после перехвата attachShadow', () => {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'closed' });
    shadow.innerHTML = '<button id="go">OK</button>';
    expect(host.shadowRoot).toBeNull();
    expect(querySelectorPiercing(document, '#host >>> #go')?.id).toBe('go');
  });

  it('querySelectorDeep находит hotspot внутри открытого shadow', () => {
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = '<button data-hotspot="go">OK</button>';
    const button = shadow.querySelector('button');
    expect(document.querySelector('[data-hotspot="go"]')).toBeNull();
    expect(querySelectorDeep(document, '[data-hotspot="go"]')).toBe(button);
  });
});

describe('восстановление прокрутки', () => {
  it('ставит scrollTop документа, панели и узла внутри shadow по атрибутам', () => {
    document.body.innerHTML = `
      <div id="panel" data-trainer-scroll-top="80" data-trainer-scroll-left="15"></div>
      <div id="host"></div>`;
    document.documentElement.setAttribute(TRAINER_SCROLL_TOP, '120');
    document.documentElement.setAttribute(TRAINER_SCROLL_LEFT, '4');
    const host = document.querySelector('#host');
    if (!host) throw new Error('нет host');
    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = `<div id="inner" ${TRAINER_SCROLL_TOP}="33"></div>`;
    restoreFrozenScroll(document, null);
    expect(document.documentElement.scrollTop).toBe(120);
    expect(document.documentElement.scrollLeft).toBe(4);
    expect(document.querySelector('#panel')?.scrollTop).toBe(80);
    expect(document.querySelector('#panel')?.scrollLeft).toBe(15);
    expect(shadow.querySelector('#inner')?.scrollTop).toBe(33);
  });

  it('явный scroll урока перебивает атрибут html и не обязателен для старых экранов', () => {
    document.body.innerHTML = '<div id="panel" data-trainer-scroll-top="10"></div>';
    document.documentElement.setAttribute(TRAINER_SCROLL_TOP, '90');
    restoreFrozenScroll(document, { x: 2, y: 7 });
    expect(document.documentElement.scrollTop).toBe(7);
    expect(document.documentElement.scrollLeft).toBe(2);
    expect(document.querySelector('#panel')?.scrollTop).toBe(10);

    document.body.innerHTML = '<div id="plain"></div>';
    document.documentElement.removeAttribute(TRAINER_SCROLL_TOP);
    const plain = document.querySelector('#plain') as HTMLElement;
    plain.scrollTop = 5;
    restoreFrozenScroll(document, null);
    expect(plain.scrollTop).toBe(5);
  });

  it('поднимает прокрутку из декларативного шаблона и не падает на cross-origin iframe', () => {
    document.body.innerHTML = `
      <div id="host"><template shadowrootmode="open"><div id="inner" data-trainer-scroll-top="44"></div></template></div>
      <iframe id="bad"></iframe>`;
    const bad = document.querySelector('#bad');
    if (!bad) throw new Error('нет iframe');
    Object.defineProperty(bad, 'contentDocument', {
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(() => restoreFrozenScroll(document, null)).not.toThrow();
    const template = document.querySelector('template');
    expect(template?.content.querySelector('#inner')?.scrollTop).toBe(44);
  });

  it('сериализованная функция сама читает document, как page.evaluate', () => {
    document.body.innerHTML = '';
    document.documentElement.scrollTop = 0;
    const source = restoreFrozenScroll.toString();
    expect(source).toContain(TRAINER_SCROLL_TOP);
    expect(source).not.toContain('__name');
    const apply = new Function('scroll', `return (${source})(scroll);`) as (scroll: { x: number; y: number } | null) => void;
    apply({ x: 6, y: 25 });
    expect(document.documentElement.scrollTop).toBe(25);
    expect(document.documentElement.scrollLeft).toBe(6);
  });

  it('readPageScroll читает scrollX/scrollY и запасной scrollTop', () => {
    const previousX = Object.getOwnPropertyDescriptor(window, 'scrollX');
    const previousY = Object.getOwnPropertyDescriptor(window, 'scrollY');
    Object.defineProperty(window, 'scrollX', { configurable: true, get: () => 12 });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => 180.4 });
    expect(readPageScroll()).toEqual({ x: 12, y: 180 });
    Object.defineProperty(window, 'scrollX', { configurable: true, get: () => 0 });
    Object.defineProperty(window, 'scrollY', { configurable: true, get: () => 0 });
    document.documentElement.scrollLeft = 3;
    document.documentElement.scrollTop = 9;
    expect(readPageScroll()).toEqual({ x: 3, y: 9 });
    if (previousX) Object.defineProperty(window, 'scrollX', previousX);
    if (previousY) Object.defineProperty(window, 'scrollY', previousY);
  });
});
