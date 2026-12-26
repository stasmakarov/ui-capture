export type RecordSource = 'launch' | 'tab'

export function newLessonMissingFields(lessonName: string, browser: string, customPath: string): string[] {
  const missing: string[] = []
  if (!lessonName.trim()) missing.push('название урока')
  if (browser === 'custom' && !customPath.trim()) missing.push('файл браузера')
  return missing
}

/** Стартовая страница нужна только когда студия сама открывает браузер. */
export function showStartUrlField(source: RecordSource): boolean {
  return source === 'launch'
}

export function shouldValidateStartUrl(source: RecordSource): boolean {
  return showStartUrlField(source)
}

export function newLessonFieldHints(missing: string[]): { lessonName: boolean; customBrowser: boolean } {
  return {
    lessonName: missing.includes('название урока'),
    customBrowser: missing.includes('файл браузера'),
  }
}