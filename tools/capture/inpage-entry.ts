import { snapshot } from 'rrweb-snapshot';
import { querySelectorPiercing } from '../../shared/frozenDom.ts';
import { blankSecretInputs, controlOfLabel, describe, findClickTarget, freezeDocument, listInteractive } from './domInteractive.ts';
import type { DescribedElement } from './types.ts';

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
  listInteractive: () => listInteractive(document),
  freeze: () => freezeDocument(document),
  takeSnapshot,
  query: (selector: string) => querySelectorPiercing(document, selector),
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
      findClickTarget: (target: Element | Event) => Element | null;
      controlOfLabel: (el: Element) => Element | null;
    };
  }
}
