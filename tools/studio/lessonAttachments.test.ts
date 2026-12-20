import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { attachLessonFile, removeLessonAttachment, safeAttachmentFileName } from './lessonAttachments.ts'

const lesson = {
  schemaVersion: 1,
  id: 'attach-demo',
  title: 'Файлы',
  description: '',
  sourceSite: 'https://example.test',
  viewport: { width: 1280, height: 800 },
  screens: [{
    id: 's1',
    title: 'Экран',
    url: 'https://example.test',
    html: 'screens/s1.html',
    screenshot: 'original/s1.png',
    hotspots: [],
    viewport: { width: 1280, height: 800 },
  }],
  steps: [{
    id: 'step-1',
    index: 0,
    screenId: 's1',
    action: 'click',
    hotspotId: 'h1',
    expectedValue: '',
    confirm: null,
    nextScreenId: null,
    instruction: 'Нажмите',
    hint: '',
    errorText: '',
  }],
  meta: {
    generatedAt: '2026-12-20',
    generator: 'test',
    stepCount: 1,
    manuallyEditedSteps: 0,
    autoStepRatio: 1,
    fidelity: [],
    warnings: [],
    defaultRenderMode: 'dom',
  },
}

describe('lessonAttachments', () => {
  it('сохраняет файл в assets/attachments и обновляет lesson.json', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'ui-attach-'))
    const dir = path.join(root, 'attach-demo')
    await mkdir(dir, { recursive: true })
    await writeFile(path.join(dir, 'lesson.json'), JSON.stringify(lesson))
    try {
      const saved = await attachLessonFile(root, 'attach-demo', 'Макет задания.pdf', Buffer.from('%PDF'), 'application/pdf')
      expect(saved.attachments).toHaveLength(1)
      expect(saved.attachments?.[0]?.path.startsWith('assets/attachments/')).toBe(true)
      expect(saved.attachments?.[0]?.name).toContain('Макет')
      const disk = JSON.parse(await readFile(path.join(dir, 'lesson.json'), 'utf8')) as { attachments: Array<{ path: string }> }
      const bytes = await readFile(path.join(dir, disk.attachments[0]!.path))
      expect(bytes.toString()).toBe('%PDF')
      const removed = await removeLessonAttachment(root, 'attach-demo', saved.attachments![0]!.id)
      expect(removed.attachments).toBeUndefined()
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('отклоняет выход из каталога в имени файла', () => {
    expect(() => safeAttachmentFileName('../secret.pdf')).not.toThrow()
    expect(safeAttachmentFileName('../secret.pdf')).toBe('secret.pdf')
    expect(() => safeAttachmentFileName('..')).toThrow(/имя файла/)
  })
})
