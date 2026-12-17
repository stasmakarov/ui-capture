/**
 * Отпечаток экрана для решения «снимать ли новый кадр».
 * Функция самодостаточна: её можно выполнить и в jsdom, и через page.evaluate.
 */
export function collectScreenFingerprint(): string {
  const hash = (value: string): string => {
    let h1 = 0x811c9dc5;
    let h2 = 0x811c9dc5 ^ value.length;
    for (let i = 0; i < value.length; i += 1) {
      const code = value.charCodeAt(i);
      h1 ^= code;
      h1 = Math.imul(h1, 0x01000193);
      h2 ^= code + i;
      h2 = Math.imul(h2, 0x01000193);
    }
    return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
  };

  const selectAll = (selector: string): Element[] => {
    try {
      return [...document.querySelectorAll(selector)];
    } catch {
      return [];
    }
  };

  const shown = (el: Element): boolean => {
    const view = el.ownerDocument.defaultView;
    let node: Element | null = el;
    while (node && node.nodeType === 1) {
      if (node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') return false;
      if (node.tagName === 'DIALOG' && !node.hasAttribute('open')) return false;
      const inline = (node as HTMLElement).style;
      if (inline && (inline.display === 'none' || inline.visibility === 'hidden' || inline.visibility === 'collapse')) return false;
      if (view) {
        try {
          const computed = view.getComputedStyle(node);
          if (computed.display === 'none' || computed.visibility === 'hidden' || computed.visibility === 'collapse') return false;
        } catch {
          /* нет вычисленного стиля */
        }
      }
      if (node === node.ownerDocument.body) break;
      node = node.parentElement;
    }
    return true;
  };

  const body = document.body;
  const raw = body && typeof body.innerText === 'string' ? body.innerText : (body?.textContent ?? '');
  const text = raw.replace(/\s+/g, ' ').trim();

  const widgetSelectors = [
    'dialog[open]',
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[role="menu"]',
    '[role="listbox"]',
    '[aria-expanded="true"]',
    '[aria-selected="true"]',
    '[aria-checked="true"]',
  ];
  const widgets: string[] = [];
  const widgetSeen = new Set<Element>();
  for (const selector of widgetSelectors) {
    for (const el of selectAll(selector)) {
      if (widgetSeen.has(el) || !shown(el)) continue;
      widgetSeen.add(el);
      const snippet = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      const label = (el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      widgets.push([
        el.tagName.toLowerCase(),
        el.getAttribute('role') || '',
        label,
        el.getAttribute('aria-expanded') || '',
        el.getAttribute('aria-selected') || '',
        el.getAttribute('aria-checked') || '',
        snippet,
      ].join('|'));
    }
  }

  const interactiveSelector = [
    'a', 'button', 'input', 'select', 'textarea', 'summary', 'label',
    '[role="tab"]', '[role="button"]', '[role="menuitem"]', '[role="menuitemcheckbox"]',
    '[role="menuitemradio"]', '[role="option"]', '[role="combobox"]', '[role="listbox"]',
    '[role="checkbox"]', '[role="radio"]', '[role="switch"]', '[role="link"]',
    '[role="treeitem"]', '[role="gridcell"]', '[role="row"]', '[tabindex="0"]',
  ].join(', ');
  const controls: string[] = [];
  const controlSeen = new Set<Element>();
  for (const el of selectAll(interactiveSelector)) {
    if (controlSeen.has(el) || !shown(el)) continue;
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (el.tagName === 'INPUT' && type === 'hidden') continue;
    controlSeen.add(el);
    let checked = el.getAttribute('aria-checked') || '';
    if (!checked && (type === 'checkbox' || type === 'radio') && 'checked' in el) {
      checked = (el as HTMLInputElement).checked ? 'true' : 'false';
    }
    let selected = el.getAttribute('aria-selected') || '';
    if (!selected && el.tagName === 'SELECT' && 'selectedIndex' in el) {
      selected = String((el as HTMLSelectElement).selectedIndex);
    }
    const name = (el.getAttribute('aria-label') || el.getAttribute('name') || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    controls.push([
      el.tagName,
      el.getAttribute('role') || '',
      type,
      name,
      el.getAttribute('aria-expanded') || '',
      selected,
      checked,
      el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true' ? '1' : '0',
    ].join('|'));
  }

  return [
    location.href,
    `t:${hash(text)}:${text.length}`,
    `w:${widgets.join(';;')}`,
    `i:${hash(controls.join('\n'))}:${controls.length}`,
  ].join('\n');
}
