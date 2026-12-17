import type { DescribedElement, HotspotKind } from './types.ts';

const INTERACTIVE_SELECTOR = [
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'label',
  '[role="tab"]',
  '[role="button"]',
  '[role="menuitem"]',
  '[role="menuitemcheckbox"]',
  '[role="menuitemradio"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="listbox"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="switch"]',
  '[role="link"]',
  '[role="treeitem"]',
  '[role="gridcell"]',
  '[role="row"]',
  '[tabindex]',
].join(', ');

function cssEscape(doc: Document, value: string): string {
  const escape = doc.defaultView?.CSS?.escape;
  if (typeof escape === 'function') return escape(value);
  return value.replace(/([^a-zA-Z0-9_-])/g, '\\$1');
}

function tabIndexValue(el: Element): number | null {
  const raw = el.getAttribute('tabindex');
  if (raw === null || !/^-?\d+$/.test(raw)) return null;
  return Number(raw);
}

function isUserTabStop(el: Element): boolean {
  if (el === el.ownerDocument.body || el === el.ownerDocument.documentElement) return false;
  const index = tabIndexValue(el);
  return index !== null && index >= 0;
}

/** Клик или фокус: для gridcell и role=row, не для обычного текста. */
function hasWidgetAffordance(el: Element): boolean {
  if (isUserTabStop(el)) return true;
  const index = tabIndexValue(el);
  if (index !== null) return true;
  if (el.hasAttribute('onclick')) return true;
  if (el.hasAttribute('aria-selected') || el.hasAttribute('aria-checked') || el.hasAttribute('aria-expanded')) return true;
  const editable = (el.getAttribute('contenteditable') || '').toLowerCase();
  return editable === 'true' || editable === 'plaintext-only' || (editable === '' && el.hasAttribute('contenteditable'));
}

export function controlOfLabel(label: Element): Element | null {
  if (label.tagName !== 'LABEL') return null;
  const labeled = 'control' in label ? (label as HTMLLabelElement).control : null;
  const doc = label.ownerDocument;
  const forId = label.getAttribute('for');
  let control: Element | null = labeled;
  if (!control && forId) control = doc.getElementById(forId);
  if (!control) control = label.querySelector('button, input:not([type="hidden"]), select, textarea');
  if (!control || control === label) return null;
  if (control.tagName === 'INPUT' && (control.getAttribute('type') || '').toLowerCase() === 'hidden') return null;
  return control;
}

function isLooseControl(el: Element): boolean {
  if (el.getAttribute('role') === 'row') return true;
  if (el.getAttribute('role')) return false;
  const tag = el.tagName;
  if (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY' || tag === 'LABEL') {
    return false;
  }
  return isUserTabStop(el);
}

function isWidgetRole(role: string): boolean {
  return role === 'menuitemcheckbox'
    || role === 'menuitemradio'
    || role === 'option'
    || role === 'combobox'
    || role === 'listbox'
    || role === 'checkbox'
    || role === 'radio'
    || role === 'switch'
    || role === 'treeitem';
}

function isStrongControl(el: Element): boolean {
  const tag = el.tagName;
  if (tag === 'A' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || tag === 'SUMMARY' || tag === 'LABEL') {
    return true;
  }
  const role = el.getAttribute('role');
  return role === 'button'
    || role === 'link'
    || role === 'tab'
    || role === 'checkbox'
    || role === 'radio'
    || role === 'switch'
    || role === 'menuitem'
    || role === 'menuitemcheckbox'
    || role === 'menuitemradio'
    || role === 'option'
    || role === 'treeitem';
}

export function kindOf(el: Element): HotspotKind | null {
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
  if (role === 'button' || role === 'menuitem') return 'button';
  if (role === 'link') return 'link';
  if (role && isWidgetRole(role)) return 'clickable';
  if (role === 'gridcell') return hasWidgetAffordance(el) ? 'clickable' : null;
  if (tag === 'SUMMARY') return 'clickable';
  if (tag === 'LABEL' && controlOfLabel(el)) return 'clickable';
  if (role === 'row') return hasWidgetAffordance(el) ? 'clickable' : null;
  if (isUserTabStop(el)) return 'clickable';
  return null;
}

/**
 * Самый узкий интерактивный элемент под курсором.
 * tabindex=0 и role=row берутся только если клик не попал в обычный контрол.
 * Вложенный tabindex внутри button/ссылки не перехватывает клик у этого контрола.
 */
export function findClickTarget(target: Element): Element | null {
  if (!target || target.nodeType !== 1) return null;
  let loose: Element | null = null;
  let node: Element | null = target;
  const doc = target.ownerDocument;
  while (node && node !== doc.body && node !== doc.documentElement) {
    if (kindOf(node)) {
      if (isLooseControl(node)) {
        if (!loose) loose = node;
      } else if (loose && !isStrongControl(node)) {
        return loose;
      } else {
        return node;
      }
    }
    node = node.parentElement;
  }
  return loose;
}

function stableId(id: string): boolean {
  return /^[A-Za-z][\w:.-]{0,80}$/.test(id);
}

function unique(doc: Document, selector: string): boolean {
  try {
    return doc.querySelectorAll(selector).length === 1;
  } catch {
    return false;
  }
}

function ariaRoleSelector(el: Element, tag: string, doc: Document): string | null {
  const aria = el.getAttribute('aria-label')?.trim();
  const role = el.getAttribute('role')?.trim();
  const candidates: string[] = [];
  if (aria) {
    const escaped = cssEscape(doc, aria);
    if (role) candidates.push(`[role="${cssEscape(doc, role)}"][aria-label="${escaped}"]`);
    candidates.push(`${tag}[aria-label="${escaped}"]`);
    candidates.push(`[aria-label="${escaped}"]`);
  }
  if (role) {
    const escapedRole = cssEscape(doc, role);
    candidates.push(`${tag}[role="${escapedRole}"]`);
    candidates.push(`[role="${escapedRole}"]`);
  }
  for (const selector of candidates) {
    if (unique(doc, selector)) return selector;
  }
  return null;
}

export function selectorFor(el: Element): string {
  const doc = el.ownerDocument;
  if (el.id && stableId(el.id)) {
    const sel = `#${cssEscape(doc, el.id)}`;
    if (unique(doc, sel)) return sel;
  }
  const testId = el.getAttribute('data-testid');
  if (testId) {
    const sel = `[data-testid="${cssEscape(doc, testId)}"]`;
    if (unique(doc, sel)) return sel;
  }
  const tag = el.tagName.toLowerCase();
  const name = el.getAttribute('name');
  if (name && (tag === 'input' || tag === 'textarea' || tag === 'select')) {
    const sel = `${tag}[name="${cssEscape(doc, name)}"]`;
    if (unique(doc, sel)) return sel;
  }
  for (const className of el.classList) {
    if (!/^[A-Za-z][\w-]{1,80}$/.test(className)) continue;
    const sel = `${tag}.${cssEscape(doc, className)}`;
    if (unique(doc, sel)) return sel;
  }
  const parentId = el.parentElement?.id;
  if (parentId && stableId(parentId) && (tag === 'a' || tag === 'button')) {
    const sel = `#${cssEscape(doc, parentId)} ${tag}`;
    if (unique(doc, sel)) return sel;
  }
  const ariaSel = ariaRoleSelector(el, tag, doc);
  if (ariaSel) return ariaSel;
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && node !== doc.body && node !== doc.documentElement) {
    if (node.id && stableId(node.id)) {
      parts.unshift(`#${cssEscape(doc, node.id)}`);
      break;
    }
    const nodeTag = node.tagName.toLowerCase();
    const parent: HTMLElement | null = node.parentElement;
    if (!parent) {
      parts.unshift(nodeTag);
      break;
    }
    const same = [...parent.children].filter((child) => child.tagName === node?.tagName);
    const part = same.length > 1 ? `${nodeTag}:nth-of-type(${same.indexOf(node) + 1})` : nodeTag;
    parts.unshift(part);
    node = parent;
  }
  return parts.join(' > ');
}

export function isPasswordInput(el: Element): boolean {
  if (el.tagName !== 'INPUT') return false;
  const type = (el.getAttribute('type') || '').toLowerCase();
  if (type === 'password') return true;
  const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
  return autocomplete.includes('current-password') || autocomplete.includes('new-password');
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim().slice(0, 140);
}

export function labelOf(el: Element): string {
  const doc = el.ownerDocument;
  const aria = el.getAttribute('aria-label');
  if (aria?.trim()) return clean(aria);
  const labelledBy = el.getAttribute('aria-labelledby');
  if (labelledBy) {
    const text = labelledBy.split(/\s+/).map((id) => doc.getElementById(id)?.textContent ?? '').join(' ');
    if (text.trim()) return clean(text);
  }
  if (el.id) {
    const lab = doc.querySelector(`label[for="${cssEscape(doc, el.id)}"]`);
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

function boxOf(el: Element): DescribedElement['box'] {
  const rect = el.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

export function describe(el: Element): DescribedElement {
  const selector = selectorFor(el);
  const autocomplete = el.getAttribute('autocomplete') ?? undefined;
  return {
    hotspotId: hotspotId(selector),
    selector,
    kind: kindOf(el) ?? 'clickable',
    label: labelOf(el),
    box: boxOf(el),
    inputType: el.getAttribute('type') ?? undefined,
    placeholder: el.getAttribute('placeholder') ?? undefined,
    ...(autocomplete ? { autocomplete } : {}),
  };
}

export function listInteractive(): DescribedElement[] {
  const doc = document;
  const nodes = doc.querySelectorAll(INTERACTIVE_SELECTOR);
  const found: DescribedElement[] = [];
  const seen = new Set<string>();
  const height = doc.defaultView?.innerHeight ?? 0;
  for (const el of nodes) {
    if (!kindOf(el)) continue;
    const box = boxOf(el);
    if (box.width < 2 || box.height < 2) continue;
    if (box.y + box.height < 0 || box.y > height) continue;
    const item = describe(el);
    if (seen.has(item.hotspotId)) continue;
    seen.add(item.hotspotId);
    found.push(item);
  }
  return found;
}

/** Тот же код, что исполняется внутри страницы при записи кликов. */
export function recorderHelperSource(): string {
  const source = [tabIndexValue, isUserTabStop, hasWidgetAffordance, controlOfLabel, isLooseControl, isWidgetRole, isStrongControl, kindOf, findClickTarget]
    .map((fn) => fn.toString())
    .join('\n');
  if (!source.includes('function findClickTarget') || !source.includes('function controlOfLabel') || !source.includes('function kindOf')) {
    throw new Error('Не удалось встроить распознавание контролов в скрипт записи');
  }
  return source;
}
