import {
  matchSelectOption,
  selectOptionValues,
  type Hotspot,
  type LessonStep,
  type SelectOption,
} from '../../shared/lesson.ts';

export function optionsForSelect(
  hotspot: Hotspot,
  html: string | null,
  step: LessonStep | null,
): SelectOption[] {
  const parsed = hotspot.options && hotspot.options.length > 0
    ? hotspot.options
    : (html ? selectOptionValues(html, hotspot.selector) : []);
  if (!step || step.action !== 'select' || step.hotspotId !== hotspot.id) return parsed;
  const known = matchSelectOption(parsed, step.expectedValue)
    ?? (step.expectedText ? matchSelectOption(parsed, step.expectedText) : undefined);
  if (known) return parsed;
  const text = step.expectedText || step.expectedValue;
  if (!step.expectedValue && !text) return parsed;
  return [...parsed, { value: step.expectedValue, text }];
}