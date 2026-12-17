import { snapshot } from 'rrweb-snapshot';
import { querySelectorPiercing } from '../../shared/frozenDom.ts';
import { blankSecretInputs, describeElement, freezeDocument, listInteractive } from './domInteractive.ts';
import type { DescribedElement } from './types.ts';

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
  describe: describeElement,
  listInteractive: () => listInteractive(document),
  freeze: () => freezeDocument(document),
  takeSnapshot,
  query: (selector: string) => querySelectorPiercing(document, selector),
};

declare global {
  interface Window {
    __trainer: {
      describe: (el: Element) => DescribedElement;
      listInteractive: () => DescribedElement[];
      freeze: () => string;
      takeSnapshot: () => ReturnType<typeof takeSnapshot>;
      query: (selector: string) => Element | null;
    };
  }
}
