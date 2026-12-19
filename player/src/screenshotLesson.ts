import type { Lesson } from '../../shared/lesson.ts';

/** Урок без HTML-разметки: только скриншоты (студия «из скриншотов» или пустой `screen.html` везде). */
export function isScreenshotOnlyLesson(lesson: Lesson): boolean {
  if (lesson.meta.sourceKind === 'screenshots') return true;
  if (lesson.screens.length === 0) return false;
  return lesson.screens.every((screen) => !screen.html);
}

export function fitScaleForWidth(containerWidth: number, viewportWidth: number): number {
  return Math.min(1, Math.max(0.2, (containerWidth - 8) / viewportWidth));
}