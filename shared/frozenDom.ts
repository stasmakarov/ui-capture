import { installShadowRootHook, shadowRootOf } from './shadowRoots.ts';

export { installShadowRootHook, shadowRootOf };

/** Прокол shadow root: `host >>> inner`. Не совпадает с обычным ` > `. */
export const SHADOW_PIERCE = ' >>> ';

/** Переход в iframe: `frame >> inner`. Не является подстрокой ` >>> `. */
export const FRAME_PIERCE = ' >> ';

export const TRAINER_SCROLL_TOP = 'data-trainer-scroll-top';
export const TRAINER_SCROLL_LEFT = 'data-trainer-scroll-left';

export type PageScroll = { x: number; y: number };

export function isElementNode(node: unknown): node is Element {
  return !!node && typeof node === 'object' && (node as Node).nodeType === 1;
}

export function isShadowRootNode(node: unknown): node is ShadowRoot {
  if (!node || typeof node !== 'object') return false;
  const root = node as ShadowRoot;
  return root.nodeType === 11 && !!root.host && typeof root.mode === 'string';
}

function srcdocDocument(el: Element): Document | null {
  const srcdoc = el.getAttribute('srcdoc');
  if (srcdoc == null) return null;
  const owner = el.ownerDocument;
  if (!owner) return null;
  try {
    const parsed = owner.implementation.createHTMLDocument('');
    parsed.open();
    parsed.write(srcdoc);
    parsed.close();
    if (!parsed.documentElement) return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Документ iframe: same-origin `contentDocument` или разобранный `srcdoc`. */
export function sameOriginDocument(el: Element): Document | null {
  if (el.tagName !== 'IFRAME' && el.tagName !== 'FRAME') return null;
  try {
    const frame = el as HTMLIFrameElement;
    const doc = frame.contentDocument;
    if (doc && doc.nodeType === 9 && doc.documentElement) {
      if (doc.defaultView) void doc.defaultView.location.href;
      if (doc !== el.ownerDocument) return doc;
    }
  } catch {
    /* cross-origin: ниже пробуем srcdoc замороженного экрана */
  }
  return srcdocDocument(el);
}

/** Живой shadowRoot (open/closed) или декларативный `<template shadowrootmode>`. */
export function shadowContent(el: Element): ParentNode | null {
  const live = shadowRootOf(el);
  if (live) return live;
  for (const child of el.children) {
    if (child.tagName !== 'TEMPLATE') continue;
    const mode = child.getAttribute('shadowrootmode');
    if (mode !== 'open' && mode !== 'closed') continue;
    const content = (child as HTMLTemplateElement).content;
    if (content) return content;
  }
  return null;
}

if (typeof window !== 'undefined') {
  try {
    installShadowRootHook(window);
  } catch {
    /* jsdom без полного DOM */
  }
}

export function forEachComposedElement(root: ParentNode, visit: (el: Element) => void): void {
  const seen = new Set<ParentNode>();
  const walk = (scope: ParentNode) => {
    if (seen.has(scope)) return;
    seen.add(scope);
    let elements: Element[] = [];
    try {
      elements = [...scope.querySelectorAll('*')];
    } catch {
      return;
    }
    for (const el of elements) {
      visit(el);
      const shadow = shadowContent(el);
      if (shadow) walk(shadow);
      const child = sameOriginDocument(el);
      if (child) walk(child);
    }
  };
  walk(root);
}

export function querySelectorPiercing(root: ParentNode, selector: string): Element | null {
  const trimmed = selector.trim();
  if (!trimmed) return null;
  const frameParts = trimmed.split(FRAME_PIERCE);
  let scope: ParentNode = root;
  for (let frameIndex = 0; frameIndex < frameParts.length; frameIndex += 1) {
    const shadowParts = (frameParts[frameIndex] ?? '').split(SHADOW_PIERCE).map((part) => part.trim()).filter(Boolean);
    if (!shadowParts.length) return null;
    let current: ParentNode = scope;
    let matched: Element | null = null;
    for (let shadowIndex = 0; shadowIndex < shadowParts.length; shadowIndex += 1) {
      const part = shadowParts[shadowIndex] ?? '';
      try {
        matched = current.querySelector(part);
      } catch {
        return null;
      }
      if (!matched) return null;
      if (shadowIndex < shadowParts.length - 1) {
        const next = shadowContent(matched);
        if (!next) return null;
        current = next;
      }
    }
    if (!matched) return null;
    if (frameIndex < frameParts.length - 1) {
      const doc = sameOriginDocument(matched);
      if (!doc) return null;
      scope = doc;
    } else {
      return matched;
    }
  }
  return null;
}

/** Селектор с `>>>` / `>>` или обычный CSS, в том числе внутри shadow и iframe. */
export function querySelectorDeep(root: ParentNode, selector: string): Element | null {
  const pierced = querySelectorPiercing(root, selector);
  if (pierced) return pierced;
  let found: Element | null = null;
  forEachComposedElement(root, (el) => {
    if (found) return;
    try {
      if (el.matches(selector)) found = el;
    } catch {
      /* селектор не годится для matches */
    }
  });
  return found;
}

export function composedEventElement(event: Event): Element | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  for (const node of path) {
    if (isElementNode(node)) return node;
  }
  return isElementNode(event.target) ? event.target : null;
}

export function closestComposed(start: Element, selector: string): Element | null {
  let node: Node | null = start;
  const seen = new Set<Node>();
  while (node && !seen.has(node)) {
    seen.add(node);
    if (isElementNode(node)) {
      try {
        if (node.matches(selector)) return node;
      } catch {
        return null;
      }
      if (node.parentElement) {
        node = node.parentElement;
        continue;
      }
    }
    const root: Node | null = typeof node.getRootNode === 'function' ? node.getRootNode() : null;
    if (isShadowRootNode(root) && root.host !== node) {
      node = root.host;
      continue;
    }
    break;
  }
  return null;
}

export function readPageScroll(): PageScroll {
  const view = window;
  const doc = document;
  const scrolling = doc.scrollingElement;
  const x = view.scrollX || scrolling?.scrollLeft || doc.documentElement?.scrollLeft || doc.body?.scrollLeft || 0;
  const y = view.scrollY || scrolling?.scrollTop || doc.documentElement?.scrollTop || doc.body?.scrollTop || 0;
  return {
    x: Number.isFinite(x) ? Math.round(x) : 0,
    y: Number.isFinite(y) ? Math.round(y) : 0,
  };
}

/**
 * Восстанавливает прокрутку документа и внутренние scrollTop/scrollLeft.
 * Два вызова: из плеера `(document, scroll)` и из Playwright `page.evaluate(fn, scroll)`,
 * поэтому первый аргумент может быть документом или самим смещением.
 * Тело без вложенных функций: так `toString()` можно отдать в браузер.
 */
export function restoreFrozenScroll(docOrScroll?: Document | PageScroll | null, scroll?: PageScroll | null): void {
  const first = docOrScroll as (Document & PageScroll) | null | undefined;
  const passedDocument = !!first && typeof first === 'object' && first.nodeType === 9;
  const doc = passedDocument ? (first as Document) : document;
  const pageScroll = passedDocument ? (scroll ?? null) : (first ?? null);
  const stack: ParentNode[] = [doc];
  const seen: ParentNode[] = [];
  while (stack.length) {
    const scope = stack.pop();
    if (!scope || seen.includes(scope)) continue;
    seen.push(scope);
    let elements: Element[] = [];
    try {
      elements = [...scope.querySelectorAll('*')];
    } catch {
      elements = [];
    }
    for (let index = 0; index < elements.length; index += 1) {
      const el = elements[index];
      if (!el) continue;
      const rawTop = el.getAttribute('data-trainer-scroll-top');
      const rawLeft = el.getAttribute('data-trainer-scroll-left');
      if (rawTop != null && rawTop !== '') {
        const top = Number(rawTop);
        if (Number.isFinite(top)) el.scrollTop = top;
      }
      if (rawLeft != null && rawLeft !== '') {
        const left = Number(rawLeft);
        if (Number.isFinite(left)) el.scrollLeft = left;
      }
      const owner = el.ownerDocument;
      if (owner && (el === owner.documentElement || el === owner.body) && (rawTop != null || rawLeft != null)) {
        const x = rawLeft != null && Number.isFinite(Number(rawLeft)) ? Number(rawLeft) : 0;
        const y = rawTop != null && Number.isFinite(Number(rawTop)) ? Number(rawTop) : 0;
        try {
          owner.defaultView?.scrollTo(x, y);
        } catch {
          /* jsdom */
        }
      }
      let shadow: ShadowRoot | null = null;
      try {
        shadow = el.shadowRoot;
      } catch {
        shadow = null;
      }
      if (!shadow) {
        try {
          const helper = (el.ownerDocument?.defaultView as Window & { __trainerShadowRoot?: (node: Element) => ShadowRoot | null } | null)?.__trainerShadowRoot;
          if (typeof helper === 'function') shadow = helper(el);
        } catch {
          shadow = null;
        }
      }
      if (!shadow) {
        try {
          const chromeDom = (globalThis as { chrome?: { dom?: { openOrClosedShadowRoot?: (node: Element) => ShadowRoot | null } } }).chrome?.dom;
          if (chromeDom && typeof chromeDom.openOrClosedShadowRoot === 'function') shadow = chromeDom.openOrClosedShadowRoot(el);
        } catch {
          shadow = null;
        }
      }
      if (shadow) stack.push(shadow);
      if (el.tagName === 'TEMPLATE') {
        const mode = el.getAttribute('shadowrootmode');
        if (mode === 'open' || mode === 'closed') {
          const content = (el as HTMLTemplateElement).content;
          if (content) stack.push(content);
        }
      }
      if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
        try {
          const frame = el as HTMLIFrameElement;
          const child = frame.contentDocument;
          if (child && child.documentElement && child !== owner) {
            if (child.defaultView) void child.defaultView.location.href;
            stack.push(child);
          }
        } catch {
          /* cross-origin */
        }
      }
    }
  }
  const pageX = pageScroll && typeof pageScroll.x === 'number' ? pageScroll.x : null;
  const pageY = pageScroll && typeof pageScroll.y === 'number' ? pageScroll.y : null;
  if (pageX == null || pageY == null || !Number.isFinite(pageX) || !Number.isFinite(pageY)) return;
  try {
    doc.defaultView?.scrollTo(pageX, pageY);
  } catch {
    /* jsdom */
  }
  const root = doc.scrollingElement || doc.documentElement;
  if (root) {
    root.scrollLeft = pageX;
    root.scrollTop = pageY;
  }
}
