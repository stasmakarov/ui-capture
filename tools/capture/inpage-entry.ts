import { snapshot } from 'rrweb-snapshot';
import { forEachComposedElement, installShadowRootHook, querySelectorPiercing, shadowRootOf } from '../../shared/frozenDom.ts';
import { blankSecretInputs, controlOfLabel, describe, findClickTarget, freezeDocument, listInteractive, selectorFor } from './domInteractive.ts';
import type { DescribedElement } from './types.ts';

installShadowRootHook(window);

function withClosedShadowRootsVisible<T>(run: () => T): T {
  const restored: Array<{ el: Element; descriptor: PropertyDescriptor | undefined }> = [];
  forEachComposedElement(document, (el) => {
    if (el.shadowRoot) return;
    const root = shadowRootOf(el);
    if (!root) return;
    restored.push({ el, descriptor: Object.getOwnPropertyDescriptor(el, 'shadowRoot') });
    Object.defineProperty(el, 'shadowRoot', {
      configurable: true,
      enumerable: false,
      get: () => root,
    });
  });
  try {
    return run();
  } finally {
    for (const item of restored) {
      if (item.descriptor) Object.defineProperty(item.el, 'shadowRoot', item.descriptor);
      else delete (item.el as { shadowRoot?: ShadowRoot | null }).shadowRoot;
    }
  }
}

export type { DescribedElement, HotspotKind } from './types.ts';
export {
  controlOfLabel,
  describe,
  describeElement,
  findClickTarget,
  freezeDocument,
  isPasswordInput,
  kindOf,
  labelOf,
  listInteractive,
  selectorFor,
  viewportBox,
} from './domInteractive.ts';

function takeSnapshot() {
  const restore = blankSecretInputs(document);
  try {
    // rrweb-snapshot 2.2: snapshot() принимает maskAllInputs и подставляет его
    // как maskInputOptions. { password: true } маскирует только пароли.
    return withClosedShadowRootsVisible(() => snapshot(document, {
      inlineStylesheet: true,
      inlineImages: false,
      slimDOM: { script: true, comment: true },
      maskAllInputs: { password: true },
    }));
  } finally {
    restore();
  }
}

window.__trainer = {
  describe,
  listInteractive: () => listInteractive(document),
  freeze: () => freezeDocument(document),
  takeSnapshot,
  query: (selector: string) => querySelectorPiercing(document, selector),
  selector: (el: Element) => selectorFor(el),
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
      query: (selector: string) => Element | null;
      selector: (el: Element) => string;
      findClickTarget: (target: Element | Event) => Element | null;
      controlOfLabel: (el: Element) => Element | null;
    };
  }
}
