import type { Lesson } from './lesson.ts'

export type TranscribeStatus = 'queued' | 'running' | 'done' | 'skipped' | 'error'

export type StepTranscribeState = { status: TranscribeStatus; error?: string; updatedAt?: number }

export type CatalogTranscribeItem = { transcribing?: number }

export function pendingForLesson(
  states: Record<string, StepTranscribeState> | undefined,
  catalogItem?: CatalogTranscribeItem,
): number {
  const entries = Object.values(states ?? {})
  if (entries.length > 0) {
    return entries.filter((item) => item.status === 'queued' || item.status === 'running').length
  }
  return catalogItem?.transcribing ?? 0
}

export function mergeAutoNarrationBaseline(
  prevJson: string,
  lessonId: string,
  stepId: string,
  patch: { narration: string; hint?: string },
): string {
  try {
    const parsed = JSON.parse(prevJson) as Lesson
    if (parsed.id !== lessonId) return prevJson
    return JSON.stringify({
      ...parsed,
      steps: parsed.steps.map((item) => {
        if (item.id !== stepId) return item
        return {
          ...item,
          narration: patch.narration,
          ...(patch.hint !== undefined ? { hint: patch.hint } : {}),
        }
      }),
    })
  } catch {
    return prevJson
  }
}
