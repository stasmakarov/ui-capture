import type { RefObject } from 'react';
import { closestComposed, composedEventElement } from '../../shared/frozenDom.ts';
import { selectAttempt, type Attempt } from '../../shared/lesson.ts';

function hotspotIdOf(target: Element): string | null {
  return closestComposed(target, '[data-hotspot]')?.getAttribute('data-hotspot') ?? null;
}

function isFileInput(target: Element): target is HTMLInputElement {
  return target.tagName === 'INPUT' && (target.getAttribute('type') || '').toLowerCase() === 'file';
}

function isCheckboxInput(target: Element): target is HTMLInputElement {
  if (target.tagName === 'INPUT' && (target.getAttribute('type') || '').toLowerCase() === 'checkbox') return true;
  return target.getAttribute('role') === 'checkbox';
}

function checkboxChecked(target: Element): boolean {
  if (target.tagName === 'INPUT' && 'checked' in target) return Boolean((target as HTMLInputElement).checked);
  return target.getAttribute('aria-checked') === 'true';
}

function fileValue(input: HTMLInputElement): string {
  const named = input.files?.[0]?.name?.trim();
  if (named) return named;
  const raw = String(input.value ?? '').trim();
  if (!raw) return '';
  const parts = raw.split(/[/\\]/);
  return parts[parts.length - 1] || raw;
}

export function bindDocument(
  doc: Document,
  attemptRef: RefObject<((attempt: Attempt) => void) | null>,
  interactiveRef: RefObject<boolean>,
) {
  if (!doc.documentElement || doc.documentElement.dataset.trainerBound === 'yes') return;
  doc.documentElement.dataset.trainerBound = 'yes';
  const style = doc.createElement('style');
  style.textContent = '.trainer-target{outline:3px solid #e0a800 !important;outline-offset:2px !important;box-shadow:0 0 0 6px rgba(255,214,70,.45) !important}.trainer-target-preview{outline:3px solid #00a59c !important;outline-offset:3px !important;box-shadow:0 0 0 8px rgba(0,165,156,.38) !important}';
  doc.head.appendChild(style);
  doc.addEventListener('submit', (event) => event.preventDefault(), true);
  doc.addEventListener('click', (event) => {
    const target = composedEventElement(event);
    if (!target) return;
    const host = closestComposed(target, '[data-hotspot]');
    if (host?.tagName === 'SELECT') return;
    const fileHost = host && isFileInput(host) ? host : (isFileInput(target) ? target : null);
    if (fileHost) {
      // Песочница iframe часто не даёт системному диалогу изменить frozen DOM.
      // Клик по полю файла всё равно считаем попыткой выбора.
      if (!interactiveRef.current) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      const id = hotspotIdOf(fileHost);
      if (id) attemptRef.current?.({ type: 'click', hotspotId: id });
      return;
    }
    const checkboxHost = host && (isCheckboxInput(host) || isCheckboxInput(target))
      ? (isCheckboxInput(host) ? host : target)
      : null;
    if (checkboxHost) {
      // Не глушим click: браузер сам переключает флажок, итог читаем в change.
      if (!interactiveRef.current) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (!interactiveRef.current || !host) return;
    const id = host.getAttribute('data-hotspot');
    if (!id) return;
    const tag = host.tagName;
    const type = (host.getAttribute('type') || 'text').toLowerCase();
    const textual = tag === 'TEXTAREA' || (tag === 'INPUT' && !['button', 'submit', 'checkbox', 'radio', 'image', 'reset'].includes(type));
    if (textual) return;
    attemptRef.current?.({ type: 'click', hotspotId: id });
  }, true);
  doc.addEventListener('input', (event) => {
    if (!interactiveRef.current) return;
    const target = composedEventElement(event);
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA')) return;
    if (isFileInput(target)) return;
    const id = hotspotIdOf(target);
    if (!id || !('value' in target)) return;
    attemptRef.current?.({ type: 'input', hotspotId: id, value: String(target.value), confirm: 'input' });
  }, true);
  doc.addEventListener('change', (event) => {
    if (!interactiveRef.current) return;
    const start = composedEventElement(event);
    if (!start) return;
    if (isCheckboxInput(start) || closestComposed(start, 'input[type="checkbox"], [role="checkbox"]')) {
      const box = isCheckboxInput(start)
        ? start
        : closestComposed(start, 'input[type="checkbox"], [role="checkbox"]');
      if (!box) return;
      const id = hotspotIdOf(box);
      if (!id) return;
      attemptRef.current?.({ type: 'click', hotspotId: id, checked: checkboxChecked(box) });
      return;
    }
    if (isFileInput(start) || closestComposed(start, 'input[type="file"]')) {
      const fileInput = isFileInput(start)
        ? start
        : closestComposed(start, 'input[type="file"]') as HTMLInputElement | null;
      if (!fileInput) return;
      const id = hotspotIdOf(fileInput);
      if (!id) return;
      const value = fileValue(fileInput);
      if (!value && !(fileInput.files && fileInput.files.length > 0)) return;
      attemptRef.current?.({
        type: 'input',
        hotspotId: id,
        value: value || 'файл',
        confirm: 'input',
      });
      return;
    }
    const target = start.tagName === 'SELECT' ? start : closestComposed(start, 'select');
    if (!target || target.tagName !== 'SELECT' || !('value' in target)) return;
    const id = hotspotIdOf(target);
    if (!id) return;
    const select = target as HTMLSelectElement;
    const option = select.selectedOptions?.[0] ?? select.options?.[select.selectedIndex];
    const text = option ? String(option.text ?? '').trim() : '';
    attemptRef.current?.(selectAttempt(id, { value: String(select.value), text }));
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !interactiveRef.current) return;
    const target = composedEventElement(event);
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') || !('value' in target)) return;
    if (isFileInput(target)) return;
    const id = hotspotIdOf(target);
    if (!id) return;
    event.preventDefault();
    attemptRef.current?.({ type: 'input', hotspotId: id, value: String(target.value), confirm: 'enter' });
  }, true);
  doc.addEventListener('focusout', (event) => {
    if (!interactiveRef.current) return;
    const target = composedEventElement(event);
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') || !('value' in target)) return;
    if (isFileInput(target)) return;
    const id = hotspotIdOf(target);
    if (!id) return;
    attemptRef.current?.({ type: 'input', hotspotId: id, value: String(target.value), confirm: 'blur' });
  }, true);
}
