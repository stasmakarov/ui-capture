/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from 'vitest';
import { collectScreenFingerprint } from './screenFingerprint.ts';

afterEach(() => {
  document.body.innerHTML = '';
  window.history.replaceState({}, '', '/');
});

describe('collectScreenFingerprint', () => {
  it('стабилен, пока страница не менялась, и снова совпадает после отката', () => {
    document.body.innerHTML = `
      <button id="menu" aria-expanded="false">Меню</button>
      <p>Текст страницы</p>
    `;
    const before = collectScreenFingerprint();
    expect(collectScreenFingerprint()).toBe(before);
    document.getElementById('menu')!.setAttribute('aria-expanded', 'true');
    const expanded = collectScreenFingerprint();
    expect(expanded).not.toBe(before);
    document.getElementById('menu')!.setAttribute('aria-expanded', 'false');
    expect(collectScreenFingerprint()).toBe(before);
  });

  it('замечает открытые dialog, menu и dropdown', () => {
    document.body.innerHTML = `
      <dialog id="native"></dialog>
      <div id="dlg" role="dialog" hidden>Секрет</div>
      <div id="menu" role="menu" hidden><div role="menuitem">Пункт</div></div>
      <div id="alert" role="alertdialog" style="display:none">Ошибка</div>
    `;
    const closed = collectScreenFingerprint();
    document.getElementById('native')!.setAttribute('open', '');
    const nativeOpen = collectScreenFingerprint();
    expect(nativeOpen).not.toBe(closed);

    document.getElementById('native')!.removeAttribute('open');
    expect(collectScreenFingerprint()).toBe(closed);

    document.getElementById('dlg')!.removeAttribute('hidden');
    expect(collectScreenFingerprint()).not.toBe(closed);
    document.getElementById('dlg')!.setAttribute('hidden', '');
    expect(collectScreenFingerprint()).toBe(closed);

    document.getElementById('menu')!.removeAttribute('hidden');
    expect(collectScreenFingerprint()).not.toBe(closed);
    document.getElementById('menu')!.setAttribute('hidden', '');
    expect(collectScreenFingerprint()).toBe(closed);

    (document.getElementById('alert') as HTMLElement).style.display = '';
    expect(collectScreenFingerprint()).not.toBe(closed);
  });

  it('замечает смену aria-expanded, aria-selected и aria-checked без смены текста', () => {
    document.body.innerHTML = `
      <button id="menu" type="button" aria-expanded="false">Меню</button>
      <div id="tab" role="tab" aria-selected="false">Обзор</div>
      <div id="box" role="checkbox" aria-checked="false">Согласен</div>
    `;
    const before = collectScreenFingerprint();
    document.getElementById('menu')!.setAttribute('aria-expanded', 'true');
    const expanded = collectScreenFingerprint();
    expect(expanded).not.toBe(before);
    document.getElementById('menu')!.setAttribute('aria-expanded', 'false');

    document.getElementById('tab')!.setAttribute('aria-selected', 'true');
    const selected = collectScreenFingerprint();
    expect(selected).not.toBe(before);
    expect(selected).not.toBe(expanded);
    document.getElementById('tab')!.setAttribute('aria-selected', 'false');

    document.getElementById('box')!.setAttribute('aria-checked', 'true');
    expect(collectScreenFingerprint()).not.toBe(before);
    document.getElementById('box')!.setAttribute('aria-checked', 'false');
    expect(collectScreenFingerprint()).toBe(before);
  });

  it('замечает правку текста ниже первых 1500 символов', () => {
    const prefix = 'А'.repeat(1600);
    document.body.innerHTML = `<p id="body">${prefix}ХВОСТ</p>`;
    const before = collectScreenFingerprint();
    expect(before).not.toContain(prefix);
    document.getElementById('body')!.textContent = `${prefix}ХВОСТ!`;
    const after = collectScreenFingerprint();
    expect(after).not.toBe(before);
    document.getElementById('body')!.textContent = `${prefix}ХВОСТ`;
    expect(collectScreenFingerprint()).toBe(before);
  });

  it('замечает смену pathname, search и hash', () => {
    document.body.innerHTML = '<p>Та же страница</p>';
    const start = collectScreenFingerprint();
    window.history.pushState({}, '', '/lesson');
    const path = collectScreenFingerprint();
    expect(path).not.toBe(start);
    expect(path.startsWith(`${location.origin}/lesson`)).toBe(true);

    window.history.pushState({}, '', '/lesson?tab=2');
    const search = collectScreenFingerprint();
    expect(search).not.toBe(path);

    window.history.pushState({}, '', '/lesson?tab=2#step');
    const hash = collectScreenFingerprint();
    expect(hash).not.toBe(search);
    expect(hash.startsWith(`${location.origin}/lesson?tab=2#step`)).toBe(true);

    window.history.pushState({}, '', '/lesson?tab=2#step');
    expect(collectScreenFingerprint()).toBe(hash);
  });
});
