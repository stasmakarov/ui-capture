import type { Box, DescribedElement, HotspotKind } from './types.ts';
import {
  FRAME_PIERCE,
  SHADOW_PIERCE,
  TRAINER_SCROLL_LEFT,
  TRAINER_SCROLL_TOP,
  forEachComposedElement,
  isShadowRootNode,
} from '../../shared/frozenDom.ts';

const CLICKABLE = 'a, button, input, select, textarea, [role="tab"], [role="button"]';

export function isPasswordInput(el: Element): boolean {
  if (el.tagName !== 'INPUT') return false;
  const type = (el.getAttribute('type') || '').toLowerCase();
  if (type === 'password') return true;
  const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
  return autocomplete.includes('current-password') || autocomplete.includes('new-password');
}

function stableId(id: string): boolean {
  return /^[A-Za-z][\w:.-]{0,80}$/.test(id);
}

function countMatches(root: ParentNode, selector: string): number {
  try {
    return root.querySelectorAll(selector).length;
  } catch {
    return 0;
  }
}

function selectorWithin(el: Element, scope: ParentNode): string {
  if (el.id && stableId(el.id)) {
    const sel = `#${CSS.escape(el.id)}`;
    if (countMatches(scope, sel) === 1) return sel;
  }
  const testId = el.getAttribute('data-testid');
  if (testId) {
    const sel = `[data-testid="${CSS.escape(testId)}"]`;
    if (countMatches(scope, sel) === 1) return sel;
  }
  const tag = el.tagName.toLowerCase();
  const name = el.getAttribute('name');
  if (name && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
    const sel = `${tag}[name="${CSS.escape(name)}"]`;
    if (countMatches(scope, sel) === 1) return sel;
  }
  for (const className of el.classList) {
    if (!/^[A-Za-z][\w-]{1,80}$/.test(className)) continue;
    const sel = `${tag}.${CSS.escape(className)}`;
    if (countMatches(scope, sel) === 1) return sel;
  }
  const parentId = el.parentElement?.id;
  if (parentId && stableId(parentId) && (tag === 'a' || tag === 'button')) {
    const sel = `#${CSS.escape(parentId)} ${tag}`;
    if (countMatches(scope, sel) === 1) return sel;
  }
  const parts: string[] = [];
  let node: Element | null = el;
  const doc = el.ownerDocument;
  while (node && node !== doc.body && node !== doc.documentElement) {
    if (node.id && stableId(node.id)) {
      parts.unshift(`#${CSS.escape(node.id)}`);
      break;
    }
    const nodeTag = node.tagName.toLowerCase();
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) {
      const rootNode = node.getRootNode();
      if (isShadowRootNode(rootNode)) {
        const same = [...rootNode.children].filter((child) => child.tagName === node?.tagName);
        const part = same.length > 1 ? `${nodeTag}:nth-of-type(${same.indexOf(node) + 1})` : nodeTag;
        parts.unshift(part);
      } else {
        parts.unshift(nodeTag);
      }
      break;
    }
    const same = [...parent.children].filter((child) => child.tagName === node?.tagName);
    const part = same.length > 1 ? `${nodeTag}:nth-of-type(${same.indexOf(node) + 1})` : nodeTag;
    parts.unshift(part);
    node = parent;
  }
  return parts.join(' > ');
}

function chainShadow(el: Element): string {
  const root = el.getRootNode();
  if (isShadowRootNode(root)) {
    return `${chainShadow(root.host)}${SHADOW_PIERCE}${selectorWithin(el, root)}`;
  }
  return selectorWithin(el, el.ownerDocument);
}

function frameElementOf(el: Element): Element | null {
  const view = el.ownerDocument?.defaultView;
  if (!view) return null;
  try {
    if (view.parent === view) return null;
    const frame = view.frameElement;
    if (!frame || frame.nodeType !== 1) return null;
    return frame;
  } catch {
    return null;
  }
}

function chainFrame(el: Element, seen = new Set<Element>()): string {
  if (seen.has(el)) return selectorWithin(el, el.ownerDocument);
  seen.add(el);
  const local = chainShadow(el);
  const frame = frameElementOf(el);
  if (!frame) return local;
  return `${chainFrame(frame, seen)}${FRAME_PIERCE}${local}`;
}

export function selectorFor(el: Element): string {
  return chainFrame(el);
}

export function viewportBox(el: Element): Box {
  const rect = el.getBoundingClientRect();
  let x = rect.x;
  let y = rect.y;
  let view: Window | null = el.ownerDocument?.defaultView ?? null;
  const seen = new Set<Window>();
  while (view && !seen.has(view)) {
    seen.add(view);
    let parent: Window | null = null;
    let frameEl: Element | null = null;
    try {
      parent = view.parent;
      if (!parent || parent === view) break;
      frameEl = view.frameElement;
    } catch {
      break;
    }
    if (!frameEl) break;
    const frameRect = frameEl.getBoundingClientRect();
    const borderLeft = 'clientLeft' in frameEl ? frameEl.clientLeft : 0;
    const borderTop = 'clientTop' in frameEl ? frameEl.clientTop : 0;
    x += frameRect.left + borderLeft;
    y += frameRect.top + borderTop;
    view = parent;
  }
  return { x, y, width: rect.width, height: rect.height };
}

function kindOf(el: Element): HotspotKind | null {
  const tag = el.tagName;
  if (tag === 'TEXTAREA') return 'textarea';
  if (tag === 'SELECT') return 'select';
  if (tag === 'INPUT') {
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'hidden') return null;
    if (type === 'submit' || type === 'button' || type === 'image' || type === 'reset') return 'button';
    if (type === 'checkbox' || type === 'radio') return 'clickable';
    return 'input';
  }
  if (tag === 'BUTTON') return 'button';
  const role = el.getAttribute('role');
  if (role === 'tab') return 'tab';
  if (tag === 'A') {
    const parentId = el.parentElement?.id ?? '';
    if (parentId.startsWith('ca-')) return 'tab';
    return 'link';
  }
  if (role === 'button') return 'button';
  return null;
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 140);
}

function labelRoot(el: Element): ParentNode {
  const root = el.getRootNode();
  if (isShadowRootNode(root) || root.nodeType === 9) return root as ParentNode;
  return el.ownerDocument;
}

function labelOf(el: Element): string {
  const aria = el.getAttribute('aria-label');
  if (aria?.trim()) return clean(aria);
  if (el.id) {
    let lab: Element | null = null;
    try {
      lab = labelRoot(el).querySelector(`label[for="${CSS.escape(el.id)}"]`);
    } catch {
      lab = null;
    }
    const text = lab?.textContent;
    if (text?.trim()) return clean(text);
  }
  const own = clean(el.textContent || '');
  if (own) return own;
  const placeholder = el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('name');
  if (placeholder) return clean(placeholder);
  if (!isPasswordInput(el) && 'value' in el && typeof (el as HTMLInputElement).value === 'string' && (el as HTMLInputElement).value) {
    return clean((el as HTMLInputElement).value);
  }
  return el.tagName.toLowerCase();
}

function hotspotId(selector: string): string {
  let hash = 2166136261;
  for (let i = 0; i < selector.length; i += 1) {
    hash ^= selector.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h${(hash >>> 0).toString(16)}`;
}

export function describeElement(el: Element): DescribedElement {
  const selector = selectorFor(el);
  const autocomplete = el.getAttribute('autocomplete') ?? undefined;
  return {
    hotspotId: hotspotId(selector),
    selector,
    kind: kindOf(el) ?? 'clickable',
    label: labelOf(el),
    box: viewportBox(el),
    inputType: el.getAttribute('type') ?? undefined,
    placeholder: el.getAttribute('placeholder') ?? undefined,
    ...(autocomplete ? { autocomplete } : {}),
  };
}

function topInnerHeight(doc: Document): number {
  let view: Window | null = doc.defaultView;
  if (!view) return 0;
  try {
    if (view.top) view = view.top;
  } catch {
    /* cross-origin top */
  }
  if (!view) return 0;
  const height = view.innerHeight;
  return Number.isFinite(height) ? height : 0;
}

export function listInteractive(doc: Document): DescribedElement[] {
  const height = topInnerHeight(doc);
  const found: DescribedElement[] = [];
  const seen = new Set<string>();
  forEachComposedElement(doc, (el) => {
    let listed = false;
    try {
      listed = el.matches('input, textarea, select, button, a, [role="tab"]');
    } catch {
      listed = false;
    }
    if (!listed || !kindOf(el)) return;
    let box: Box;
    try {
      box = viewportBox(el);
    } catch {
      return;
    }
    if (box.width < 2 || box.height < 2) return;
    if (box.y + box.height < 0 || box.y > height) return;
    const item = describeElement(el);
    if (seen.has(item.hotspotId)) return;
    seen.add(item.hotspotId);
    found.push(item);
  });
  return found;
}

export function findClickTarget(event: Event): Element | null {
  const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
  let start: Element | null = null;
  for (const node of path) {
    if (node && typeof node === 'object' && (node as Node).nodeType === 1) {
      start = node as Element;
      break;
    }
  }
  if (!start && event.target && typeof event.target === 'object' && (event.target as Node).nodeType === 1) {
    start = event.target as Element;
  }
  if (!start) return null;
  let node: Node | null = start;
  const seen = new Set<Node>();
  while (node && !seen.has(node)) {
    seen.add(node);
    if (node.nodeType === 1) {
      const el = node as Element;
      let matched = false;
      try {
        matched = el.matches(CLICKABLE);
      } catch {
        matched = false;
      }
      if (matched) return el;
      if (el.parentElement) {
        node = el.parentElement;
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

function bakeScroll(live: Element, clone: Element): void {
  let top = live.scrollTop || 0;
  let left = live.scrollLeft || 0;
  const owner = live.ownerDocument;
  if (owner && live === owner.documentElement) {
    const view = owner.defaultView;
    if (view) {
      try {
        const x = Number(view.scrollX);
        const y = Number(view.scrollY);
        if (Number.isFinite(x) && x) left = x;
        if (Number.isFinite(y) && y) top = y;
      } catch {
        /* cross-origin window */
      }
    }
  }
  const topRounded = Math.round(top);
  const leftRounded = Math.round(left);
  if (topRounded > 0) clone.setAttribute(TRAINER_SCROLL_TOP, String(topRounded));
  else clone.removeAttribute(TRAINER_SCROLL_TOP);
  if (leftRounded > 0) clone.setAttribute(TRAINER_SCROLL_LEFT, String(leftRounded));
  else clone.removeAttribute(TRAINER_SCROLL_LEFT);
}

function bakeControl(live: Element, clone: Element): void {
  if (live.tagName === 'INPUT' && clone.tagName === 'INPUT') {
    const input = live as HTMLInputElement;
    const type = (input.getAttribute('type') || 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      if (input.checked) clone.setAttribute('checked', '');
      else clone.removeAttribute('checked');
    } else if (isPasswordInput(input)) {
      (clone as HTMLInputElement).value = '';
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
}

function isDeclarativeShadowTemplate(node: Element): boolean {
  return node.tagName === 'TEMPLATE' && node.getAttribute('shadowrootmode') === 'open';
}

function elementChildren(node: Element): Element[] {
  return [...node.children].filter((child) => child.tagName !== 'SCRIPT' && !isDeclarativeShadowTemplate(child));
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

function adoptedCss(root: Document | ShadowRoot): string {
  let sheets: CSSStyleSheet[] = [];
  try {
    sheets = [...(root.adoptedStyleSheets ?? [])];
  } catch {
    return '';
  }
  const parts: string[] = [];
  for (const sheet of sheets) {
    try {
      parts.push(rulesText(sheet));
    } catch {
      /* пустой лист */
    }
  }
  return parts.filter(Boolean).join('\n');
}

function writeShadow(live: Element, clone: Element): void {
  let shadow: ShadowRoot | null = null;
  try {
    if (live.shadowRoot && live.shadowRoot.mode === 'open') shadow = live.shadowRoot;
  } catch {
    return;
  }
  if (!shadow) return;
  const doc = clone.ownerDocument;
  if (!doc) return;
  const template = doc.createElement('template');
  template.setAttribute('shadowrootmode', 'open');
  for (const child of [...shadow.childNodes]) {
    template.content.appendChild(child.cloneNode(true));
  }
  const liveKids = [...shadow.children].filter((child) => child.tagName !== 'SCRIPT');
  const cloneKids = [...template.content.children].filter((child) => child.tagName !== 'SCRIPT');
  const count = Math.min(liveKids.length, cloneKids.length);
  for (let i = 0; i < count; i += 1) {
    const liveChild = liveKids[i];
    const cloneChild = cloneKids[i];
    if (liveChild && cloneChild) bakePair(liveChild, cloneChild);
  }
  try {
    template.content.querySelectorAll('script').forEach((node) => node.remove());
  } catch {
    /* фрагмент без querySelectorAll */
  }
  const css = adoptedCss(shadow);
  if (css) {
    const style = doc.createElement('style');
    style.setAttribute('data-trainer-adopted', '');
    style.textContent = css.replace(/<\/style/gi, '<\\/style');
    template.content.insertBefore(style, template.content.firstChild);
  }
  clone.insertBefore(template, clone.firstChild);
}

function bakePair(live: Element, clone: Element): void {
  bakeControl(live, clone);
  bakeScroll(live, clone);
  writeShadow(live, clone);
  const liveChildren = elementChildren(live);
  const cloneChildren = elementChildren(clone);
  const count = Math.min(liveChildren.length, cloneChildren.length);
  for (let i = 0; i < count; i += 1) {
    const liveChild = liveChildren[i];
    const cloneChild = cloneChildren[i];
    if (liveChild && cloneChild) bakePair(liveChild, cloneChild);
  }
}

function readSheets(doc: Document): { href: string | null; css: string }[] {
  const styles: { href: string | null; css: string }[] = [];
  for (const sheet of [...doc.styleSheets]) {
    try {
      styles.push({ href: sheet.href, css: rulesText(sheet) });
    } catch {
      styles.push({ href: sheet.href, css: '' });
    }
  }
  try {
    for (const sheet of doc.adoptedStyleSheets ?? []) {
      try {
        styles.push({ href: null, css: rulesText(sheet) });
      } catch {
        /* пустой лист */
      }
    }
  } catch {
    /* adoptedStyleSheets недоступны */
  }
  return styles;
}

export function freezeDocument(doc: Document): string {
  const styles = readSheets(doc);
  const clone = doc.documentElement.cloneNode(true) as HTMLElement;
  clone.querySelectorAll('script').forEach((node) => node.remove());
  const head = clone.querySelector('head');
  for (const item of styles) {
    if (!item.css) continue;
    const style = doc.createElement('style');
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
  bakePair(doc.documentElement, clone);
  return `<!DOCTYPE html>\n${clone.outerHTML}`;
}

export function blankSecretInputs(doc: Document): () => void {
  const fields: Element[] = [];
  const saved: Array<{ value: string; attr: string | null }> = [];
  forEachComposedElement(doc, (el) => {
    if (!isPasswordInput(el)) return;
    const type = (el.getAttribute('type') || '').toLowerCase();
    const shadowed = isShadowRootNode(el.getRootNode());
    const framed = el.ownerDocument !== doc;
    if (type === 'password' && !shadowed && !framed) return;
    const input = el as HTMLInputElement;
    fields.push(el);
    saved.push({ value: String(input.value ?? ''), attr: el.getAttribute('value') });
    input.value = '';
    el.removeAttribute('value');
  });
  return () => {
    for (let i = 0; i < fields.length; i += 1) {
      const el = fields[i];
      const item = saved[i];
      if (!el || !item) continue;
      (el as HTMLInputElement).value = item.value;
      if (item.attr == null) el.removeAttribute('value');
      else el.setAttribute('value', item.attr);
    }
  };
}
