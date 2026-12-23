export function newLessonMissingFields(lessonName: string, browser: string, customPath: string): string[] {
  const missing: string[] = []
  if (!lessonName.trim()) missing.push('название урока')
  if (browser === 'custom' && !customPath.trim()) missing.push('файл браузера')
  return missing
}

export function newLessonFieldHints(missing: string[]): { lessonName: boolean; customBrowser: boolean } {
  return {
    lessonName: missing.includes('название урока'),
    customBrowser: missing.includes('файл браузера'),
  }
}