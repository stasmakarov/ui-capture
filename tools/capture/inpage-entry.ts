import { snapshot } from 'rrweb-snapshot';
import type { DescribedElement } from './types.ts';
import { controlOfLabel, describe, findClickTarget, isPasswordInput, listInteractive } from './domInteractive.ts';

export type { DescribedElement, HotspotKind } from './types.ts';
export {
  controlOfLabel,
  describe,
  findClickTarget,
  isPasswordInput,
  kindOf,
  labelOf,
  listInteractive,
  selectorFor,
} from './domInteractive.ts';


function bakePair(live: Element, clone: Element) {
  if (live.tagName === 'INPUT' && clone.tagName === 'INPUT') {
    const input = live as HTMLInputElement;
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      if (input.checked) clone.setAttribute('checked', '');
      else clone.removeAttribute('checked');
    } else if (isPasswordInput(input)) {
      clone.removeAttribute('value');
    } else if (type !== 'file') {
      clone.setAttribute('value', input.value);
    }
  }
  if (live.tagName === 'TEXTAREA' && clone.tagName === 'TEXTAREA') {
    clone.textContent = (live as HTMLTextAreaElement).value;
  }
  if (live.tagName === 'OPTION' && clone.tagName === 'OPTION') {
    if ((live as HTMLOptionElement).selected) clone.setAttribute('selected', '');
    else clone.removeAttribute('selected');
  }
  const liveChildren = [...live.children];
  const cloneChildren = [...clone.children];
  const count = Math.min(liveChildren.length, cloneChildren.length);
  for (let i = 0; i < count; i += 1) {
    const liveChild = liveChildren[i];
    const cloneChild = cloneChildren[i];
    if (liveChild && cloneChild) bakePair(liveChild, cloneChild);
  }
}

function rulesText(sheet: CSSStyleSheet): string {
  const parts: string[] = [];
  for (const rule of [...sheet.cssRules]) {
    if (rule.type === CSSRule.IMPORT_RULE) {
      const imported = (rule as CSSImportRule).styleSheet;
      if (imported) parts.push(rulesText(imported));
    } else {
      parts.push(rule.cssText);
    }
  }
  return parts.join('\n');
}

function readSheets(): { href: string | null; css: string }[] {
  const styles: { href: string | null; css: string }[] = [];
  for (const sheet of [...document.styleSheets]) {
    try {
      styles.push({ href: sheet.href, css: rulesText(sheet) });
    } catch {
      styles.push({ href: sheet.href, css: '' });
    }
  }
  const adopted = (document as Document & { adoptedStyleSheets?: CSSStyleSheet[] }).adoptedStyleSheets ?? [];
  for (const sheet of adopted) {
    try {
      styles.push({ href: null, css: rulesText(sheet) });
    } catch {
      /* cross-origin or empty */
    }
  }
  return styles;
}

function freeze(): string {
  const styles = readSheets();
  const clone = document.documentElement.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script').forEach((node) => node.remove());
  const head = clone.querySelector('head');
  for (const item of styles) {
    if (!item.css) continue;
    const style = document.createElement('style');
    if (item.href) style.setAttribute('data-trainer-base', item.href);
    else style.setAttribute('data-trainer-adopted', '');
    style.textContent = item.css.replace(/<\/style/gi, '<\\/style');
    if (item.href) {
      const links = [...clone.querySelectorAll('link[rel~="stylesheet"]')];
      const link = links.find((node) => (node as HTMLLinkElement).href === item.href);
      if (link?.parentNode) {
        link.parentNode.insertBefore(style, link);
        link.remove();
        continue;
      }
    }
    if (!item.href && style.getAttribute('data-trainer-adopted') !== null) {
      head?.appendChild(style);
    }
  }
  bakePair(document.documentElement, clone);
  return `<!DOCTYPE html>\n${clone.outerHTML}`;
}

function blankSecretInputs(): () => void {
  const fields = [...document.querySelectorAll('input')].filter((el) => {
    const type = (el.getAttribute('type') || '').toLowerCase();
    return type !== 'password' && isPasswordInput(el);
  }) as HTMLInputElement[];
  const saved = fields.map((el) => ({ value: el.value, attr: el.getAttribute('value') }));
  for (const el of fields) {
    el.value = '';
    el.removeAttribute('value');
  }
  return () => {
    for (let i = 0; i < fields.length; i += 1) {
      const el = fields[i];
      const item = saved[i];
      if (!el || !item) continue;
      el.value = item.value;
      if (item.attr == null) el.removeAttribute('value');
      else el.setAttribute('value', item.attr);
    }
  };
}

function takeSnapshot() {
  const restore = blankSecretInputs();
  try {
    // rrweb-snapshot 2.2: snapshot() принимает maskAllInputs и подставляет его
    // как maskInputOptions. { password: true } маскирует только пароли.
    return snapshot(document, {
      inlineStylesheet: true,
      inlineImages: false,
      slimDOM: { script: true, comment: true },
      maskAllInputs: { password: true },
    });
  } finally {
    restore();
  }
}

window.__trainer = {
  describe,
  listInteractive,
  freeze,
  takeSnapshot,
  findClickTarget,
  controlOfLabel,
};

declare global {
  interface Window {
    __trainer: {
      describe: (el: Element) => DescribedElement;
      listInteractive: () => DescribedElement[];
      freeze: () => string;
      takeSnapshot: () => ReturnType<typeof takeSnapshot>;
      findClickTarget: (el: Element) => Element | null;
      controlOfLabel: (el: Element) => Element | null;
    };
  }
}
