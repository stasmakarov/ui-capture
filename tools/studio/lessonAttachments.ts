import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { isSafeAttachmentPath, parseLesson, type Lesson, type LessonAttachment } from '../../shared/lesson.ts'
import { isInsideRoot } from './safePath.ts'
import { lessonFile, withLessonLock, writeLessonAtomic } from './lessonLock.ts'

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
}

export function safeAttachmentFileName(name: string): string {
  const normalized = name.replace(/\\/g, '/').split('/').pop() ?? ''
  const cleaned = normalized.replace(/[^\w.\- ()а-яА-ЯёЁ]+/g, '_').replace(/^\.+/, '').trim()
  if (!cleaned || cleaned === '.' || cleaned === '..') throw new Error('Некорректное имя файла')
  return cleaned.slice(0, 120)
}

function mimeOf(fileName: string, fallback?: string): string | undefined {
  if (fallback && fallback.trim()) return fallback.trim()
  return MIME_BY_EXT[path.extname(fileName).toLowerCase()]
}

function nextAttachmentId(lesson: Lesson): string {
  const used = new Set((lesson.attachments ?? []).map((item) => item.id))
  let index = (lesson.attachments?.length ?? 0) + 1
  while (used.has(`att-${index}`)) index += 1
  return `att-${index}`
}

export async function attachLessonFile(
  lessonsDir: string,
  lessonId: string,
  fileName: string,
  bytes: Buffer,
  mimeType?: string,
): Promise<Lesson> {
  if (bytes.length === 0) throw new Error('Пустой файл')
  if (bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Файл слишком большой')
  const safeName = safeAttachmentFileName(fileName)
  return withLessonLock(lessonId, async () => {
    const file = lessonFile(lessonsDir, lessonId)
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    const id = nextAttachmentId(lesson)
    const relative = `assets/attachments/${id}-${safeName}`
    if (!isSafeAttachmentPath(relative)) throw new Error('Некорректный путь вложения')
    const lessonRoot = path.join(lessonsDir, lessonId)
    const target = path.join(lessonRoot, relative)
    if (!isInsideRoot(lessonRoot, target)) throw new Error('Путь вложения выходит за каталог урока')
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, bytes)
    const attachment: LessonAttachment = {
      id,
      name: safeName,
      path: relative,
      size: bytes.length,
    }
    const mime = mimeOf(safeName, mimeType)
    if (mime) attachment.mimeType = mime
    lesson.attachments = [...(lesson.attachments ?? []), attachment]
    await writeLessonAtomic(file, lesson)
    return lesson
  })
}

export async function removeLessonAttachment(
  lessonsDir: string,
  lessonId: string,
  attachmentId: string,
): Promise<Lesson> {
  return withLessonLock(lessonId, async () => {
    const file = lessonFile(lessonsDir, lessonId)
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    const current = lesson.attachments ?? []
    const found = current.find((item) => item.id === attachmentId)
    if (!found) throw new Error('Вложение не найдено')
    const next = current.filter((item) => item.id !== attachmentId)
    if (next.length > 0) lesson.attachments = next
    else delete lesson.attachments
    await writeLessonAtomic(file, lesson)
    if (isSafeAttachmentPath(found.path)) {
      const lessonRoot = path.join(lessonsDir, lessonId)
      const target = path.join(lessonRoot, found.path)
      if (isInsideRoot(lessonRoot, target)) await rm(target, { force: true })
    }
    return lesson
  })
}
