import type { RefObject } from 'react';
import { selectAttempt, type Attempt } from '../../shared/lesson.ts';

export function bindDocument(
  doc: Document,
  attemptRef: RefObject<((attempt: Attempt) => void) | null>,
  interactiveRef: RefObject<boolean>,
) {
  if (!doc.documentElement || doc.documentElement.dataset.trainerBound === 'yes') return;
  doc.documentElement.dataset.trainerBound = 'yes';
  const style = doc.createElement('style');
  style.textContent = '.trainer-target{outline:3px solid #e0a800 !important;outline-offset:2px !important;box-shadow:0 0 0 6px rgba(255,214,70,.45) !important}';
  doc.head.appendChild(style);
  doc.addEventListener('submit', (event) => event.preventDefault(), true);
  doc.addEventListener('click', (event) => {
    const target = asElement(event.target);
    if (!target) return;
    const host = target.closest('[data-hotspot]');
    if (host?.tagName === 'SELECT') return;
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
    const target = asElement(event.target);
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA')) return;
    const id = target.closest('[data-hotspot]')?.getAttribute('data-hotspot');
    if (!id || !('value' in target)) return;
    attemptRef.current?.({ type: 'input', hotspotId: id, value: String(target.value), confirm: 'input' });
  }, true);
  doc.addEventListener('change', (event) => {
    if (!interactiveRef.current) return;
    const target = asElement(event.target);
    if (!target || target.tagName !== 'SELECT' || !('value' in target)) return;
    const id = target.closest('[data-hotspot]')?.getAttribute('data-hotspot');
    if (!id) return;
    const select = target as HTMLSelectElement;
    const option = select.selectedOptions?.[0] ?? select.options?.[select.selectedIndex];
    const text = option ? String(option.text ?? '').trim() : '';
    attemptRef.current?.(selectAttempt(id, { value: String(select.value), text }));
  }, true);
  doc.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || !interactiveRef.current) return;
    const target = asElement(event.target);
    if (!target || (target.tagName !== 'INPUT' && target.tagName !== 'TEXTAREA') || !('value' in target)) return;
    const id = target.closest('[data-hotspot]')?.getAttribute('data-hotspot');
    if (!id) return;
    event.preventDefault();
    attemptRef.current?.({ type: 'input', hotspotId: id, value: String(target.value), confirm: 'enter' });
  }, true);
}

function asElement(target: EventTarget | null): (Element & { value?: string }) | null {
  if (!target || typeof target !== 'object' || !('tagName' in target)) return null;
  return target as Element & { value?: string };
}
