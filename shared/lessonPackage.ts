/**
 * Санитизация lesson.json перед упаковкой и экспортом trainer.html.
 * Локальное имя исходного видео и координаты масок не должны попадать
 * в опубликованный или скачанный пакет.
 */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function sanitizeImportSourceForExport(importSource: unknown): unknown {
  if (!isRecord(importSource)) return importSource
  const sanitized = { ...importSource }
  delete sanitized.fileName
  delete sanitized.masks
  return sanitized
}

export function sanitizeLessonForExport<T>(lesson: T): T {
  if (!isRecord(lesson) || !isRecord(lesson.meta) || lesson.meta.importSource === undefined) {
    return lesson
  }
  return {
    ...lesson,
    meta: {
      ...lesson.meta,
      importSource: sanitizeImportSourceForExport(lesson.meta.importSource),
    },
  } as T
}

export function sanitizeLessonJsonBytes(bytes: Uint8Array): Uint8Array {
  const parsed = JSON.parse(new TextDecoder().decode(bytes)) as unknown
  const sanitized = sanitizeLessonForExport(parsed)
  if (sanitized === parsed) return bytes
  return new TextEncoder().encode(`${JSON.stringify(sanitized, null, 2)}\n`)
}

const PACK_SCRIPT = /(<script type="application\/json" id="uitrainer-pack">)([\s\S]*?)(<\/script>)/

export function sanitizeTrainerHtml(html: string): string {
  return html.replace(PACK_SCRIPT, (_all, open: string, body: string, close: string) => {
    const decoded = body
      .replace(/\\u003c/g, '<')
      .replace(/\\u2028/g, '\u2028')
      .replace(/\\u2029/g, '\u2029')
    let pack: unknown
    try {
      pack = JSON.parse(decoded)
    } catch {
      return `${open}${body}${close}`
    }
    if (!isRecord(pack) || !Array.isArray(pack.lessons)) return `${open}${body}${close}`
    const lessons = pack.lessons.map((entry) => {
      if (!isRecord(entry) || entry.lesson === undefined) return entry
      return { ...entry, lesson: sanitizeLessonForExport(entry.lesson) }
    })
    const json = JSON.stringify({ ...pack, lessons })
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029')
    return `${open}${json}${close}`
  })
}
