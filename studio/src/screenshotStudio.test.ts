import { describe, expect, it } from 'vitest'
import type { Lesson } from '../../shared/lesson.ts'
import { zipStore } from '../../tools/package/zipStore.ts'
import {
  applyScreenshotAction,
  boxFromDrag,
  clampBox,
  clientPointToViewport,
  inspectClientImage,
  moveItem,
  prepareFolderImport,
  prepareLooseFiles,
  relinkScreenshotLesson,
  resizeBox,
  screenshotStepIssues,
  skipReasonForImportPath,
  unwrapLessonPayload,
} from './screenshotStudio.ts'
import { buildRar4, buildRar5 } from '../../tools/studio/rarTestFixtures.ts'
import { prepareArchiveImport, prepareZipImport } from './screenshotZipPreview.ts'

function pngBytes(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  bytes[11] = 13
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  bytes[16] = (width >>> 24) & 0xff
  bytes[17] = (width >>> 16) & 0xff
  bytes[18] = (width >>> 8) & 0xff
  bytes[19] = width & 0xff
  bytes[20] = (height >>> 24) & 0xff
  bytes[21] = (height >>> 16) & 0xff
  bytes[22] = (height >>> 8) & 0xff
  bytes[23] = height & 0xff
  return bytes
}

function jpegBytes(width: number, height: number): Uint8Array {
  return Uint8Array.from([
    0xff, 0xd8,
    0xff, 0xc0, 0x00, 0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01, 0x11, 0x00,
    0xff, 0xd9,
  ])
}

function fileFrom(name: string, bytes: Uint8Array, relative?: string): File {
  const file = new File([new Uint8Array(bytes)], name, { type: name.endsWith('.jpg') ? 'image/jpeg' : 'image/png' })
  if (relative) Object.defineProperty(file, 'webkitRelativePath', { value: relative })
  return file
}

function sampleLesson(): Lesson {
  return {
    schemaVersion: 1,
    id: 'shot-lesson',
    title: 'Скриншоты',
    description: '',
    sourceSite: '',
    viewport: { width: 400, height: 300 },
    screens: [
      {
        id: 's1',
        title: 'Экран 1',
        url: '',
        html: '',
        screenshot: 'original/s1.png',
        viewport: { width: 400, height: 300 },
        hotspots: [{ id: 'hs-s1-1', kind: 'clickable', label: '', selector: '', box: { x: 0, y: 0, width: 0, height: 0 } }],
      },
      {
        id: 's2',
        title: 'Экран 2',
        url: '',
        html: '',
        screenshot: 'original/s2.png',
        viewport: { width: 200, height: 100 },
        hotspots: [{ id: 'hs-s2-1', kind: 'clickable', label: '', selector: '', box: { x: 10, y: 10, width: 40, height: 20 } }],
      },
    ],
    steps: [
      {
        id: 'step-1',
        index: 0,
        screenId: 's1',
        action: 'click',
        hotspotId: 'hs-s1-1',
        expectedValue: '',
        confirm: null,
        nextScreenId: 's2',
        instruction: 'Шаг 1',
        hint: '',
        errorText: '',
      },
      {
        id: 'step-2',
        index: 1,
        screenId: 's2',
        action: 'click',
        hotspotId: 'hs-s2-1',
        expectedValue: '',
        confirm: null,
        nextScreenId: null,
        instruction: 'Шаг 2',
        hint: '',
        errorText: '',
      },
    ],
    meta: {
      generatedAt: '2026-12-19T00:00:00.000Z',
      generator: 'studio-screenshots',
      stepCount: 2,
      manuallyEditedSteps: 2,
      autoStepRatio: 0,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'screenshot',
      sourceKind: 'screenshots',
    },
  }
}

describe('inspectClientImage', () => {
  it('читает размеры PNG и JPEG', () => {
    expect(inspectClientImage(pngBytes(640, 480))).toMatchObject({ format: 'png', width: 640, height: 480 })
    expect(inspectClientImage(jpegBytes(320, 200))).toMatchObject({ format: 'jpeg', width: 320, height: 200 })
  })

  it('отклоняет не картинку', () => {
    expect(() => inspectClientImage(Uint8Array.from([1, 2, 3, 4]))).toThrow(/PNG и JPEG/)
  })
})

describe('folder and zip preview', () => {
  it('пропускает мусор и ставит порядок по index.txt', async () => {
    const prepared = await prepareFolderImport([
      fileFrom('10.png', pngBytes(10, 8), 'album/10.png'),
      fileFrom('2.png', pngBytes(6, 4), 'album/2.png'),
      fileFrom('notes.txt', Uint8Array.from([1, 2, 3]), 'album/notes.txt'),
      fileFrom('index.txt', new TextEncoder().encode('2.png\n10.png\n'), 'album/index.txt'),
      fileFrom('.hidden.png', pngBytes(4, 4), 'album/.hidden.png'),
    ])
    expect(prepared.shots.map((shot) => shot.path)).toEqual(['album/2.png', 'album/10.png'])
    expect(prepared.skipped.map((item) => item.path).sort()).toEqual(['album/.hidden.png', 'album/notes.txt'])
    expect(prepared.warnings).toEqual([])
    expect(prepared.source.kind).toBe('folder')
  })

  it('натурально сортирует обычные файлы', async () => {
    const prepared = await prepareLooseFiles([
      fileFrom('10.png', pngBytes(10, 8)),
      fileFrom('2.png', pngBytes(6, 4)),
    ])
    expect(prepared.shots.map((shot) => shot.name)).toEqual(['2.png', '10.png'])
  })

  it('читает zip, index.txt и отчёт о пропусках', async () => {
    const archive = zipStore([
      { path: '10.png', bytes: pngBytes(10, 10) },
      { path: '2.png', bytes: pngBytes(2, 2) },
      { path: 'notes.txt', bytes: new TextEncoder().encode('skip me') },
      { path: 'index.txt', bytes: new TextEncoder().encode('# start\n2.png\n') },
    ])
    const prepared = await prepareZipImport(new File([new Uint8Array(archive)], 'shots.zip', { type: 'application/zip' }))
    expect(prepared.shots.map((shot) => shot.width)).toEqual([2, 10])
    expect(prepared.skipped).toEqual([{ path: 'notes.txt', reason: 'не PNG/JPEG' }])
    expect(prepared.warnings).toEqual([{ kind: 'unlisted', path: '10.png' }])
    expect(prepared.source.kind).toBe('zip')
  })

  it('читает rar4/rar5, index.txt и отчёт о пропусках', async () => {
    for (const archive of [
      buildRar4([
        { path: '10.png', bytes: pngBytes(10, 10) },
        { path: '2.png', bytes: pngBytes(2, 2) },
        { path: 'notes.txt', bytes: new TextEncoder().encode('skip me') },
        { path: 'index.txt', bytes: new TextEncoder().encode('# start\n2.png\n') },
      ]),
      buildRar5([
        { path: '10.png', bytes: pngBytes(10, 10) },
        { path: '2.png', bytes: pngBytes(2, 2) },
        { path: 'notes.txt', bytes: new TextEncoder().encode('skip me') },
        { path: 'index.txt', bytes: new TextEncoder().encode('# start\n2.png\n') },
      ]),
    ]) {
      const prepared = await prepareArchiveImport(new File([new Uint8Array(archive)], 'shots.rar', { type: 'application/x-rar-compressed' }))
      expect(prepared.shots.map((shot) => shot.width)).toEqual([2, 10])
      expect(prepared.skipped).toEqual([{ path: 'notes.txt', reason: 'не PNG/JPEG' }])
      expect(prepared.warnings).toEqual([{ kind: 'unlisted', path: '10.png' }])
      expect(prepared.source.kind).toBe('zip')
    }
  })
})

describe('zone math', () => {
  it('переводит координаты указателя в пиксели viewport', () => {
    expect(clientPointToViewport(150, 80, { left: 50, top: 20, width: 200, height: 100 }, { width: 400, height: 200 }))
      .toEqual({ x: 200, y: 120 })
  })

  it('держит зону внутри экрана и не меньше 12 px', () => {
    expect(clampBox({ x: -4, y: 90, width: 4, height: 4 }, { width: 100, height: 80 }))
      .toEqual({ x: 0, y: 68, width: 12, height: 12 })
    expect(boxFromDrag({ x: 40, y: 30 }, { x: 10, y: 10 }, { width: 100, height: 80 }))
      .toEqual({ x: 10, y: 10, width: 30, height: 20 })
    expect(resizeBox({ x: 10, y: 10, width: 30, height: 20 }, 'se', { x: 50, y: 40 }, { width: 100, height: 80 }))
      .toEqual({ x: 10, y: 10, width: 40, height: 30 })
  })
})

describe('screenshot lesson editing helpers', () => {
  it('переставляет шаги и экраны, пересчитывает nextScreenId', () => {
    const lesson = sampleLesson()
    const moved = relinkScreenshotLesson({
      ...lesson,
      steps: [lesson.steps[1]!, lesson.steps[0]!],
    })
    expect(moved.steps.map((step) => step.screenId)).toEqual(['s2', 's1'])
    expect(moved.screens.map((screen) => screen.id)).toEqual(['s2', 's1'])
    expect(moved.steps[0]?.nextScreenId).toBe('s1')
    expect(moved.steps[1]?.nextScreenId).toBeNull()
    expect(moved.viewport).toEqual({ width: 200, height: 100 })
  })

  it('переключает действие и варианты списка', () => {
    const lesson = sampleLesson()
    const input = applyScreenshotAction(lesson, 0, 'input')
    expect(input.steps[0]?.action).toBe('input')
    expect(input.steps[0]?.confirm).toBe('match')
    expect(input.screens[0]?.hotspots[0]?.kind).toBe('input')
    const select = applyScreenshotAction(input, 0, 'select')
    expect(select.steps[0]?.action).toBe('select')
    expect(select.screens[0]?.hotspots[0]?.kind).toBe('select')
    expect(select.screens[0]?.hotspots[0]?.options).toHaveLength(2)
  })

  it('подсвечивает шаг без зоны и без ожидаемого значения', () => {
    const lesson = sampleLesson()
    expect(screenshotStepIssues(lesson, lesson.steps[0]!)).toContain('Нет активной зоны')
    const select = applyScreenshotAction(lesson, 1, 'select')
    expect(screenshotStepIssues(select, select.steps[1]!)).toContain('Не указано ожидаемое значение')
  })

  it('не требует точного значения для любого непустого ввода и любого файла', () => {
    const lesson = applyScreenshotAction(sampleLesson(), 0, 'input')
    const withZone = {
      ...lesson,
      screens: lesson.screens.map((screen, index) => index === 0
        ? { ...screen, hotspots: screen.hotspots.map((hotspot) => ({ ...hotspot, box: { x: 10, y: 10, width: 80, height: 24 } })) }
        : screen),
    }
    expect(screenshotStepIssues(withZone, withZone.steps[0]!)).toContain('Не указано ожидаемое значение')
    const flexible = {
      ...withZone,
      steps: withZone.steps.map((step, index) => index === 0 ? { ...step, inputMatchMode: 'anyNonEmpty' as const } : step),
    }
    expect(screenshotStepIssues(flexible, flexible.steps[0]!)).not.toContain('Не указано ожидаемое значение')
    const fileStep = {
      ...flexible,
      steps: flexible.steps.map((step, index) => index === 0 ? { ...step, inputMatchMode: 'anyFile' as const } : step),
    }
    expect(screenshotStepIssues(fileStep, fileStep.steps[0]!)).not.toContain('Не указано ожидаемое значение')
    const dateStep = {
      ...flexible,
      steps: flexible.steps.map((step, index) => index === 0 ? { ...step, inputMatchMode: 'relativeDate' as const, relativeDateOffsetDays: 5 } : step),
    }
    expect(screenshotStepIssues(dateStep, dateStep.steps[0]!)).not.toContain('Не указано ожидаемое значение')
  })

  it('разбирает ответ создания с отчётом и без него', () => {
    const lesson = sampleLesson()
    expect(unwrapLessonPayload(lesson).report).toBeNull()
    expect(unwrapLessonPayload({ lesson, imported: 2, skipped: [], warnings: [] }).report?.imported).toBe(2)
  })

  it('двигает элементы ленты', () => {
    expect(moveItem(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
    expect(skipReasonForImportPath('album/__MACOSX/x.png')).toBe('служебный каталог __MACOSX')
  })
})
