import { useEffect, useRef, useState } from 'react'
import type { Lesson, LessonStep, SelectOption } from '../../shared/lesson.ts'
import { DEFAULT_AUTO_RENDER_MATCH_THRESHOLD, expectedCheckedOf, inputMatchModeOf, instructionForStep, instructionIsCustom, matchSelectOption, parseAutoRenderMatchThreshold, relativeDateExpectedValue, relativeDateFormatOf, relativeDateOffsetDaysOf, selectOptionValues, selectValueKnown, stepWeightOf, syncInstructionIfDefault, type InputMatchMode, type RelativeDateFormat } from '../../shared/lesson.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { IconAudio, IconDown, IconHint, IconUp } from './icons.tsx'
import { ScreenshotDropzone } from './ScreenshotDropzone.tsx'
import { ScreenshotZoneCanvas } from './ScreenshotZoneCanvas.tsx'
import { SelectOptionsEditor } from './SelectOptionsEditor.tsx'
import {
  appendAddForm,
  applyScreenshotAction,
  isScreenshotLesson,
  relinkScreenshotLesson,
  screenshotLessonIssues,
  screenshotStepIssues,
  unwrapLessonPayload,
  updateHotspotBox,
  updateSelectOptions,
  type ImportSource,
  type PreviewShot,
  type ScreenshotImportReport,
} from './screenshotStudio.ts'
import { studioFetch } from './studioApi.ts'

type ConfirmKind = 'step' | 'audio' | null

function transcribeLabel(state?: { status: string; error?: string }): string {
  if (!state) return ''
  if (state.status === 'queued') return 'В очереди'
  if (state.status === 'running') return 'Распознаю…'
  if (state.status === 'done') return 'Готово'
  if (state.status === 'skipped') return state.error || 'Без речи'
  return state.error ? `Ошибка: ${state.error}` : 'Ошибка'
}

export function StepEditor({
  lesson,
  dirty,
  transcribe = {},
  pendingNarration = {},
  onApplyNarration,
  onTranscribeMissing,
  onChange,
  onSave,
  onBack,
  onTranscribe,
  onReplaceLesson,
  anonymizationStatus,
  onAnonymize,
  onSplitHere,
}: {
  lesson: Lesson
  dirty: boolean
  transcribe?: Record<string, { status: string; error?: string }>
  pendingNarration?: Record<string, string>
  onApplyNarration?: (stepId: string) => void
  onTranscribeMissing?: () => void
  onChange: (lesson: Lesson) => void
  onSave: () => void | Promise<boolean | void>
  onBack: () => void
  onTranscribe: (stepId: string) => void
  onReplaceLesson?: (lesson: Lesson) => void
  anonymizationStatus?: 'pending' | 'done' | 'not_needed'
  onAnonymize?: () => void
  onSplitHere?: (boundary: number) => void
}) {
  const screenshotLesson = isScreenshotLesson(lesson)
  const [selected, setSelected] = useState(0)
  const [confirm, setConfirm] = useState<ConfirmKind>(null)
  const [dragOver, setDragOver] = useState<number | null>(null)
  const [expectedDraft, setExpectedDraft] = useState('')
  const [expectedError, setExpectedError] = useState('')
  const [selectHtml, setSelectHtml] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [addShots, setAddShots] = useState<PreviewShot[]>([])
  const [addSource, setAddSource] = useState<ImportSource>({ kind: 'files' })
  const [addReport, setAddReport] = useState<ScreenshotImportReport | null>(null)
  const [addDirty, setAddDirty] = useState(false)
  const [editorNotice, setEditorNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const replaceRef = useRef<HTMLInputElement | null>(null)
  const index = Math.min(selected, Math.max(0, lesson.steps.length - 1))
  const step = lesson.steps[index]
  const issues = screenshotLesson ? screenshotLessonIssues(lesson) : []

  useEffect(() => {
    if (!dirty) return
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', onLeave)
    return () => window.removeEventListener('beforeunload', onLeave)
  }, [dirty])

  function commitLesson(next: Lesson) {
    onChange(screenshotLesson ? relinkScreenshotLesson(next) : next)
  }

  function commit(steps: LessonStep[]) {
    commitLesson({ ...lesson, steps: steps.map((item, stepIndex) => ({ ...item, index: stepIndex })) })
  }

  function update(patch: Partial<LessonStep>, clearExpectedText = false) {
    if (!step) return
    commit(lesson.steps.map((item, stepIndex) => {
      if (stepIndex !== index) return item
      const next = { ...item, ...patch }
      if (clearExpectedText) delete next.expectedText
      if (next.inputMatchMode === undefined || next.inputMatchMode === 'exact') delete next.inputMatchMode
      if (next.inputMatchMode !== 'relativeDate') {
        delete next.relativeDateOffsetDays
        delete next.relativeDateFormat
      }
      if (next.expectedChecked === undefined) delete next.expectedChecked
      if (next.weight === undefined || next.weight === 1) delete next.weight
      if (next.audio === undefined) delete next.audio
      return next
    }))
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= lesson.steps.length || from === to) return
    const steps = [...lesson.steps]
    const [item] = steps.splice(from, 1)
    if (!item) return
    steps.splice(to, 0, item)
    commit(steps)
    setSelected(to)
  }

  async function persistIfNeeded(): Promise<boolean> {
    if (!dirty) return true
    const result = await onSave()
    return result !== false
  }

  async function removeStep() {
    if (screenshotLesson && step) {
      setBusy(true)
      try {
        if (!(await persistIfNeeded())) return
        const response = await studioFetch(`/api/lessons/${lesson.id}/screens/${encodeURIComponent(step.screenId)}`, { method: 'DELETE' })
        const payload = await response.json() as Lesson & { error?: string }
        if (!response.ok) {
          setEditorNotice(payload.error ?? 'Не удалось удалить скриншот')
          return
        }
        onReplaceLesson?.(payload)
        setSelected(Math.max(0, index - 1))
      } finally {
        setBusy(false)
        setConfirm(null)
      }
      return
    }
    const steps = lesson.steps.filter((_, stepIndex) => stepIndex !== index)
    commit(steps)
    setSelected(Math.max(0, index - 1))
    setConfirm(null)
  }

  async function addScreens() {
    if (addShots.length === 0) return
    setBusy(true)
    setEditorNotice('')
    try {
      if (!(await persistIfNeeded())) return
      const insertIndex = lesson.steps.length === 0 ? 0 : index + 1
      const response = await studioFetch(`/api/lessons/${lesson.id}/screens`, {
        method: 'POST',
        body: appendAddForm({ insertIndex, shots: addShots, source: addSource, orderDirty: addDirty }),
      })
      const payload = await response.json() as { error?: string }
      if (!response.ok) {
        setEditorNotice(payload.error ?? 'Не удалось добавить скриншоты')
        return
      }
      const created = unwrapLessonPayload(payload)
      onReplaceLesson?.(created.lesson)
      setAddOpen(false)
      setAddShots([])
      setAddReport(created.report)
      setSelected(insertIndex)
    } finally {
      setBusy(false)
    }
  }

  async function replaceImage(file: File) {
    if (!step) return
    setBusy(true)
    setEditorNotice('')
    try {
      if (!(await persistIfNeeded())) return
      const before = lesson.screens.find((item) => item.id === step.screenId)?.viewport
      const form = new FormData()
      form.append('file', file, file.name)
      const response = await studioFetch(`/api/lessons/${lesson.id}/screens/${encodeURIComponent(step.screenId)}/image`, {
        method: 'PUT',
        body: form,
      })
      const payload = await response.json() as Lesson & { error?: string }
      if (!response.ok) {
        setEditorNotice(payload.error ?? 'Не удалось заменить картинку')
        return
      }
      onReplaceLesson?.(payload)
      const after = payload.screens.find((item) => item.id === step.screenId)?.viewport
      if (before && after && (before.width !== after.width || before.height !== after.height)) {
        setEditorNotice('Картинка заменена, проверьте положение зоны')
      }
    } finally {
      setBusy(false)
    }
  }

  const screen = step ? lesson.screens.find((item) => item.id === step.screenId) : undefined
  const hotspot = screen?.hotspots.find((item) => item.id === step?.hotspotId)
  const viewport = screen?.viewport ?? lesson.viewport
  const showExpected = step?.action === 'input' || step?.action === 'select'
  const matchMode = step ? inputMatchModeOf(step) : 'exact'
  const expectedOptional = step?.action === 'input' && matchMode !== 'exact'
  const checkboxExpected = step ? expectedCheckedOf(step) : undefined
  const instructionLocked = !!step && showExpected && instructionIsCustom(lesson, step)
  const unknownSelect = step?.action === 'select' && hotspot && expectedDraft.trim() !== ''
    && selectHtml !== ''
    && !selectValueKnown(selectHtml, hotspot.selector, expectedDraft)
  const currentIssues = step && screenshotLesson ? screenshotStepIssues(lesson, step) : []

  useEffect(() => {
    if (!step) return
    setExpectedDraft(step.action === 'select' ? (step.expectedText || step.expectedValue) : step.expectedValue)
    setExpectedError('')
  }, [step?.id])

  useEffect(() => {
    if (!step || step.action !== 'select' || !screen?.html) {
      setSelectHtml('')
      return
    }
    let cancelled = false
    void fetch(`/lessons/${lesson.id}/${screen.html}`).then(async (response) => {
      const html = await response.text()
      if (!cancelled) setSelectHtml(html)
    }).catch(() => {
      if (!cancelled) setSelectHtml('')
    })
    return () => { cancelled = true }
  }, [lesson.id, step?.id, step?.action, screen?.html])

  function applyExpected(next: string) {
    if (!step) return
    setExpectedDraft(next)
    if (!next.trim()) {
      if (expectedOptional) {
        setExpectedError('')
        update({ expectedValue: '' })
        return
      }
      setExpectedError('Укажите ожидаемый ввод')
      return
    }
    setExpectedError('')
    const trimmed = next.trim()
    if (step.action === 'select') {
      const options = hotspot?.options?.length
        ? hotspot.options
        : (hotspot && selectHtml ? selectOptionValues(selectHtml, hotspot.selector) : [])
      const resolved = matchSelectOption(options, trimmed)
      const synced = syncInstructionIfDefault(lesson, step, resolved?.text ?? trimmed)
      if (resolved) {
        update({ expectedValue: resolved.value, expectedText: resolved.text, instruction: synced.instruction })
      } else {
        update({ expectedValue: trimmed, instruction: synced.instruction }, true)
      }
      return
    }
    if (expectedOptional) {
      const instruction = instructionIsCustom(lesson, step)
        ? step.instruction
        : instructionForStep(lesson, { ...step, expectedValue: trimmed })
      update({ expectedValue: trimmed, instruction })
      return
    }
    const synced = syncInstructionIfDefault(lesson, step, trimmed)
    update({ expectedValue: trimmed, instruction: synced.instruction })
  }

  function applyMatchMode(nextMode: InputMatchMode) {
    if (!step || step.action !== 'input') return
    const patched = {
      ...step,
      inputMatchMode: nextMode === 'exact' ? undefined : nextMode,
      relativeDateOffsetDays: nextMode === 'relativeDate' ? relativeDateOffsetDaysOf(step) : undefined,
      relativeDateFormat: nextMode === 'relativeDate' ? relativeDateFormatOf(step) : undefined,
    }
    if (nextMode === 'exact') delete patched.inputMatchMode
    if (nextMode !== 'relativeDate') {
      delete patched.relativeDateOffsetDays
      delete patched.relativeDateFormat
    }
    const instruction = instructionIsCustom(lesson, step)
      ? step.instruction
      : instructionForStep(lesson, patched)
    update({
      inputMatchMode: nextMode === 'exact' ? undefined : nextMode,
      relativeDateOffsetDays: nextMode === 'relativeDate' ? relativeDateOffsetDaysOf(step) : undefined,
      relativeDateFormat: nextMode === 'relativeDate' && relativeDateFormatOf(step) !== 'DD.MM.YYYY'
        ? relativeDateFormatOf(step)
        : undefined,
      instruction,
    })
    if (nextMode !== 'exact') setExpectedError('')
  }

  function applyRelativeDate(offsetDays: number, format: RelativeDateFormat) {
    if (!step || step.action !== 'input') return
    const patched = {
      ...step,
      inputMatchMode: 'relativeDate' as const,
      relativeDateOffsetDays: offsetDays,
      relativeDateFormat: format,
    }
    const instruction = instructionIsCustom(lesson, step)
      ? step.instruction
      : instructionForStep(lesson, patched)
    update({
      inputMatchMode: 'relativeDate',
      relativeDateOffsetDays: offsetDays,
      relativeDateFormat: format === 'DD.MM.YYYY' ? undefined : format,
      instruction,
    })
  }

  function applyCheckboxState(next: boolean | undefined) {
    if (!step) return
    const patched = { ...step, expectedChecked: next, expectedValue: next === undefined ? '' : String(next) }
    if (next === undefined) delete patched.expectedChecked
    const instruction = instructionIsCustom(lesson, step)
      ? step.instruction
      : instructionForStep(lesson, patched)
    update({
      expectedChecked: next,
      expectedValue: next === undefined ? '' : String(next),
      instruction,
    })
  }

  async function attachReferenceFile(file: File) {
    setBusy(true)
    setEditorNotice('')
    try {
      if (!(await persistIfNeeded())) return
      const form = new FormData()
      form.append('file', file, file.name)
      const response = await studioFetch(`/api/lessons/${lesson.id}/attachments`, { method: 'POST', body: form })
      const payload = await response.json() as Lesson & { error?: string }
      if (!response.ok) {
        setEditorNotice(payload.error ?? 'Не удалось приложить файл')
        return
      }
      onReplaceLesson?.(payload)
    } finally {
      setBusy(false)
    }
  }

  async function removeReferenceFile(attachmentId: string) {
    setBusy(true)
    setEditorNotice('')
    try {
      if (!(await persistIfNeeded())) return
      const response = await studioFetch(`/api/lessons/${lesson.id}/attachments/${encodeURIComponent(attachmentId)}`, { method: 'DELETE' })
      const payload = await response.json() as Lesson & { error?: string }
      if (!response.ok) {
        setEditorNotice(payload.error ?? 'Не удалось удалить файл')
        return
      }
      onReplaceLesson?.(payload)
    } finally {
      setBusy(false)
    }
  }

  function pickExpected(option: SelectOption) {
    if (!step) return
    const synced = syncInstructionIfDefault(lesson, step, option.text)
    update({ expectedValue: option.value, expectedText: option.text, instruction: synced.instruction })
    setExpectedDraft(option.text)
    setExpectedError('')
  }

  return (
    <section className="editor-screen">
      <div className="toolbar">
        <h1>{lesson.title}</h1>
        {dirty && <p className="dirty">Есть несохранённые изменения</p>}
        <button type="button" className="primary" onClick={() => void onSave()}>Сохранить</button>
        <button type="button" className="tertiary" onClick={onBack}>К просмотру</button>
        {onAnonymize && (
          <button type="button" className="tertiary" data-testid="editor-anonymize" onClick={() => onAnonymize()}>
            {anonymizationStatus === 'done' || anonymizationStatus === 'not_needed' ? 'Обезличивание' : 'Обезличить'}
          </button>
        )}
        {onTranscribeMissing && <button type="button" className="tertiary" onClick={onTranscribeMissing}>Распознать шаги без текста</button>}
        {onSplitHere && (
          <button
            type="button"
            className="tertiary"
            data-testid="split-here"
            disabled={lesson.steps.length < 2 || index === 0}
            title={index === 0 ? 'Выберите шаг после первого, чтобы разрезать перед ним' : undefined}
            onClick={() => onSplitHere(index)}
          >
            Разрезать здесь
          </button>
        )}
      </div>
      {screenshotLesson && (
        <p className="hint shot-privacy">
          Картинки не обезличиваются автоматически: студия не распознаёт и не скрывает текст на скриншотах.
        </p>
      )}
      <label className="check shot-sensitive">
        <input
          type="checkbox"
          checked={lesson.meta.containsSensitiveData !== false}
          onChange={(event) => {
            commitLesson({
              ...lesson,
              meta: { ...lesson.meta, containsSensitiveData: event.target.checked },
            })
          }}
        />
        Содержатся конфиденциальные данные
      </label>
      {screenshotLesson && (
        <label className="field shot-threshold">
          <span>Порог прохождения, %</span>
          <input
            type="number"
            min={0}
            max={100}
            value={lesson.meta.autoRenderMatchThreshold ?? DEFAULT_AUTO_RENDER_MATCH_THRESHOLD}
            onChange={(event) => {
              try {
                commitLesson({
                  ...lesson,
                  meta: { ...lesson.meta, autoRenderMatchThreshold: parseAutoRenderMatchThreshold(event.target.value) },
                })
              } catch {
                // keep previous value until the author enters a valid number
              }
            }}
          />
        </label>
      )}
      {issues.length > 0 && (
        <p className="field-error" role="status">
          Проверьте шаги: {issues.map((item) => {
            const stepIndex = lesson.steps.findIndex((entry) => entry.id === item.stepId)
            return `${stepIndex + 1} (${item.issues.join(', ')})`
          }).join('; ')}
        </p>
      )}
      {editorNotice && <p className="whisper" role="status">{editorNotice}</p>}
      {screenshotLesson && (
        <div className="row shot-add-bar">
          <button type="button" className="tertiary" disabled={busy} onClick={() => setAddOpen((value) => !value)}>
            + Добавить скриншоты
          </button>
        </div>
      )}
      {addOpen && screenshotLesson && (
        <div className="panel">
          <ScreenshotDropzone
            shots={addShots}
            source={addSource}
            report={addReport}
            disabled={busy}
            onChange={(next) => {
              setAddShots(next.shots)
              setAddSource(next.source)
              setAddReport(next.report)
              setAddDirty(next.orderDirty)
            }}
          />
          <div className="action-bar">
            <button type="button" className="primary" disabled={busy || addShots.length === 0} onClick={() => void addScreens()}>
              Добавить в урок
            </button>
            <button type="button" className="tertiary" onClick={() => setAddOpen(false)}>Закрыть</button>
          </div>
        </div>
      )}
      {lesson.steps.length === 0 && <p className="hint">В уроке нет шагов.</p>}
      {step && (
        <div className="editor">
          <ol className="step-list">
            {lesson.steps.map((item, stepIndex) => {
              const thumb = lesson.screens.find((screenItem) => screenItem.id === item.screenId)
              const itemIssues = screenshotLesson ? screenshotStepIssues(lesson, item) : []
              return (
                <li
                  key={item.id}
                  className={[
                    stepIndex === index ? 'selected' : '',
                    dragOver === stepIndex ? 'drag-over' : '',
                    itemIssues.length ? 'invalid' : '',
                  ].filter(Boolean).join(' ') || undefined}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData('text/plain', String(stepIndex))
                    event.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragOver={(event) => {
                    event.preventDefault()
                    setDragOver(stepIndex)
                  }}
                  onDragLeave={() => setDragOver((current) => current === stepIndex ? null : current)}
                  onDrop={(event) => {
                    event.preventDefault()
                    setDragOver(null)
                    move(Number(event.dataTransfer.getData('text/plain')), stepIndex)
                  }}
                >
                  <button type="button" className="step-select" onClick={() => setSelected(stepIndex)}>
                    <span className="step-num">{stepIndex + 1}</span>
                    {thumb?.screenshot ? (
                      <img className="thumb" alt="" src={`/lessons/${lesson.id}/${thumb.screenshot}`} />
                    ) : (
                      <span className="thumb empty" />
                    )}
                    <span className="step-text">{item.instruction || 'Без инструкции'}</span>
                    <span className="badges">
                      <span className={item.audio ? 'on' : ''} title={item.audio ? 'Есть аудио' : 'Нет аудио'}>
                        <IconAudio />
                      </span>
                      {!item.hint.trim() && (
                        <span className="warn" title="Нет подсказки">
                          <IconHint />
                        </span>
                      )}
                    </span>
                  </button>
                  <div className="step-move">
                    <button
                      type="button"
                      className="icon"
                      title="Переместить шаг выше"
                      aria-label="Переместить шаг выше"
                      disabled={stepIndex === 0}
                      onClick={() => move(stepIndex, stepIndex - 1)}
                    >
                      <IconUp />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      title="Переместить шаг ниже"
                      aria-label="Переместить шаг ниже"
                      disabled={stepIndex === lesson.steps.length - 1}
                      onClick={() => move(stepIndex, stepIndex + 1)}
                    >
                      <IconDown />
                    </button>
                  </div>
                </li>
              )
            })}
          </ol>
          <div className="panel detail">
            {screenshotLesson && screen?.screenshot ? (
              <ScreenshotZoneCanvas
                src={`/lessons/${lesson.id}/${screen.screenshot}`}
                alt={screen.title}
                viewport={viewport}
                box={hotspot?.box ?? { x: 0, y: 0, width: 0, height: 0 }}
                onChange={(box) => {
                  if (!hotspot) return
                  commitLesson(updateHotspotBox(lesson, screen.id, hotspot.id, box))
                }}
              />
            ) : (
              <div className="screen-preview">
                {screen?.screenshot ? (
                  <img alt={screen.title} src={`/lessons/${lesson.id}/${screen.screenshot}`} />
                ) : (
                  <p className="hint">Нет снимка экрана</p>
                )}
                {hotspot && (
                  <span
                    className="hotspot-mark"
                    title={hotspot.label}
                    style={{
                      left: `${(hotspot.box.x / viewport.width) * 100}%`,
                      top: `${(hotspot.box.y / viewport.height) * 100}%`,
                      width: `${(hotspot.box.width / viewport.width) * 100}%`,
                      height: `${(hotspot.box.height / viewport.height) * 100}%`,
                    }}
                  />
                )}
              </div>
            )}
            {screenshotLesson && (
              <div className="row">
                <button type="button" className="tertiary" disabled={busy} onClick={() => replaceRef.current?.click()}>
                  Заменить картинку
                </button>
                <input
                  ref={replaceRef}
                  type="file"
                  accept="image/png,image/jpeg"
                  hidden
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void replaceImage(file)
                  }}
                />
              </div>
            )}
            {screenshotLesson && (
              <fieldset className="action-kind">
                <legend>Действие</legend>
                <label className="check">
                  <input
                    type="radio"
                    name="shot-action"
                    checked={step.action === 'click'}
                    onChange={() => commitLesson(applyScreenshotAction(lesson, index, 'click'))}
                  />
                  Клик
                </label>
                <label className="check">
                  <input
                    type="radio"
                    name="shot-action"
                    checked={step.action === 'input'}
                    onChange={() => commitLesson(applyScreenshotAction(lesson, index, 'input'))}
                  />
                  Ввод текста
                </label>
                <label className="check">
                  <input
                    type="radio"
                    name="shot-action"
                    checked={step.action === 'select'}
                    onChange={() => commitLesson(applyScreenshotAction(lesson, index, 'select'))}
                  />
                  Выбор из списка
                </label>
              </fieldset>
            )}
            {currentIssues.length > 0 && <p className="field-error">{currentIssues.join('. ')}</p>}
            {step.action === 'input' && (
              <label className="field">
                <span>Проверка ввода</span>
                <select
                  value={matchMode}
                  onChange={(event) => applyMatchMode(event.target.value as InputMatchMode)}
                >
                  <option value="exact">Точное совпадение</option>
                  <option value="anyNonEmpty">Любое непустое значение</option>
                  <option value="anyFile">Любой файл</option>
                  <option value="relativeDate">Относительная дата</option>
                </select>
              </label>
            )}
            {step.action === 'input' && matchMode === 'relativeDate' && (
              <>
                <label className="field">
                  <span>Смещение в днях</span>
                  <input
                    type="number"
                    step={1}
                    value={relativeDateOffsetDaysOf(step)}
                    onChange={(event) => {
                      const next = Number(event.target.value)
                      if (!Number.isInteger(next)) return
                      applyRelativeDate(next, relativeDateFormatOf(step))
                    }}
                  />
                  <p className="hint">0 — сегодня, +5 — через пять дней, −1 — вчера. Сейчас получится {relativeDateExpectedValue(step)}.</p>
                </label>
                <label className="field">
                  <span>Формат даты</span>
                  <select
                    value={relativeDateFormatOf(step)}
                    onChange={(event) => applyRelativeDate(relativeDateOffsetDaysOf(step), event.target.value as RelativeDateFormat)}
                  >
                    <option value="DD.MM.YYYY">ДД.ММ.ГГГГ</option>
                    <option value="YYYY-MM-DD">ГГГГ-ММ-ДД</option>
                    <option value="DD.MM.YY">ДД.ММ.ГГ</option>
                  </select>
                </label>
              </>
            )}
            {step.action === 'click' && (
              <label className="field">
                <span>Состояние флажка</span>
                <select
                  value={checkboxExpected === undefined ? '' : checkboxExpected ? 'true' : 'false'}
                  onChange={(event) => {
                    const value = event.target.value
                    applyCheckboxState(value === '' ? undefined : value === 'true')
                  }}
                >
                  <option value="">Не проверять</option>
                  <option value="true">Отметить флажок</option>
                  <option value="false">Снять флажок</option>
                </select>
              </label>
            )}
            {showExpected && matchMode !== 'relativeDate' && !(screenshotLesson && step.action === 'select') && (
              <label className="field">
                <span>{expectedOptional ? 'Пример для показа (необязательно)' : 'Ожидаемый ввод'}</span>
                <input
                  value={expectedDraft}
                  onChange={(event) => applyExpected(event.target.value)}
                />
                {expectedError && <p className="field-error">{expectedError}</p>}
                {instructionLocked && (
                  <p className="hint">Инструкция изменена вручную — обновите текст сами</p>
                )}
                {unknownSelect && (
                  <p className="hint">Значение не совпадает с опциями списка</p>
                )}
                {!screenshotLesson && matchMode === 'exact' && (
                  <p className="hint">На следующих экранах урока видно значение, введённое при записи.</p>
                )}
                {expectedOptional && (
                  <p className="hint">В режиме «Покажи» ученик увидит этот пример или подпись «Любое значение» / «Любой файл».</p>
                )}
              </label>
            )}
            {screenshotLesson && step.action === 'select' && hotspot && (
              <SelectOptionsEditor
                options={hotspot.options ?? []}
                expectedValue={step.expectedValue}
                expectedText={step.expectedText}
                onChange={(options) => commitLesson(updateSelectOptions(lesson, screen!.id, hotspot.id, options))}
                onPickExpected={pickExpected}
              />
            )}
            <label className="field">
              <span>Вес шага</span>
              <input
                type="number"
                min={0}
                step="any"
                value={stepWeightOf(step)}
                onChange={(event) => {
                  const next = Number(event.target.value)
                  if (!Number.isFinite(next) || next < 0) return
                  update({ weight: next })
                }}
              />
            </label>
            <label className="field">
              <span>Инструкция</span>
              <textarea value={step.instruction} onChange={(event) => update({ instruction: event.target.value })} />
            </label>
            <label className="field">
              <span>Подсказка</span>
              <textarea value={step.hint} onChange={(event) => update({ hint: event.target.value })} />
            </label>
            <label className="field">
              <span>Распознанный текст</span>
              <textarea value={step.narration ?? ''} onChange={(event) => update({ narration: event.target.value })} />
            </label>
            {transcribe[step.id] && <p className="meta">{transcribeLabel(transcribe[step.id])}</p>}
            {pendingNarration[step.id] && onApplyNarration && (
              <button type="button" className="tertiary" onClick={() => onApplyNarration(step.id)}>Есть распознанный текст — подставить</button>
            )}
            <label className="field">
              <span>Сообщение об ошибке</span>
              <textarea value={step.errorText} onChange={(event) => update({ errorText: event.target.value })} />
            </label>
            <label className="field">
              <span>Моё задание</span>
              <textarea
                value={lesson.taskDescription ?? ''}
                placeholder={lesson.description || 'Полный текст задания для ученика'}
                onChange={(event) => {
                  const next = event.target.value
                  if (!next.trim()) {
                    const updated = { ...lesson }
                    delete updated.taskDescription
                    commitLesson(updated)
                    return
                  }
                  commitLesson({ ...lesson, taskDescription: next })
                }}
              />
              <p className="hint">Если поле пустое, плеер покажет краткое описание урока.</p>
            </label>
            <section className="attachments-block">
              <h2>Справочные файлы</h2>
              {(lesson.attachments ?? []).length === 0 ? (
                <p className="hint">К уроку не приложены файлы для панели «Моё задание».</p>
              ) : (
                <ul className="attachment-list">
                  {(lesson.attachments ?? []).map((item) => (
                    <li key={item.id}>
                      <a href={`/lessons/${lesson.id}/${item.path}`} download={item.name}>{item.name}</a>
                      <button type="button" className="tertiary" disabled={busy} onClick={() => void removeReferenceFile(item.id)}>
                        Удалить
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <label className="file-button">
                Приложить файл
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.txt,.csv,application/pdf,text/plain"
                  hidden
                  disabled={busy}
                  onChange={(event) => {
                    const file = event.target.files?.[0]
                    event.target.value = ''
                    if (file) void attachReferenceFile(file)
                  }}
                />
              </label>
            </section>
            <section className="audio-block">
              <h2>Комментарий (аудио)</h2>
              {step.audio ? (
                <>
                  <audio controls preload="metadata" src={step.audio.startsWith('data:') ? step.audio : `/lessons/${lesson.id}/${step.audio}`} />
                  <div className="audio-actions">
                    <button type="button" className="tertiary" onClick={() => onTranscribe(step.id)}>Распознать ещё раз</button>
                    <button type="button" className="tertiary" onClick={() => setConfirm('audio')}>Удалить аудио</button>
                  </div>
                </>
              ) : (
                <p className="hint">К этому шагу не приложен комментарий.</p>
              )}
            </section>
            <div className="action-bar">
              <button type="button" className="tertiary danger-text" onClick={() => setConfirm('step')}>Удалить шаг</button>
            </div>
          </div>
        </div>
      )}
      {confirm === 'step' && (
        <ConfirmDialog
          title={`Удалить шаг ${index + 1}?`}
          message="Действие нельзя отменить."
          confirmLabel="Удалить"
          tone="danger"
          onConfirm={() => void removeStep()}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm === 'audio' && (
        <ConfirmDialog
          title={`Удалить аудио шага ${index + 1}?`}
          message="Действие нельзя отменить."
          confirmLabel="Удалить"
          tone="danger"
          onConfirm={() => {
            update({ audio: undefined })
            setConfirm(null)
          }}
          onCancel={() => setConfirm(null)}
        />
      )}
    </section>
  )
}
