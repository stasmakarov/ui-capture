import { useEffect, useMemo, useRef, useState } from 'react'
import type { Lesson } from '../../shared/lesson.ts'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import {
  AUDIO_REMINDER,
  SHORT_VALUE_WARNING,
  appliedReplaceCount,
  collectApplyRules,
  dictionaryHeading,
  draftFromScan,
  existingFakeValues,
  formatHintKindLabel,
  highlightNeedles,
  incompleteReplaceRows,
  isShortManualValue,
  normalizeUiText,
  readApiError,
  rowId,
  ruCount,
  rulesReadyForPreview,
  scanIsEmpty,
  screensFoundLabel,
  type AnonymizerDraft,
  type CourseDictionary,
  type DataCategory,
  type DictionaryEntry,
  type FormatHintDraft,
  type OccurrencePayload,
  type PreviewScreen,
  type ReplacementRow,
  type ScanPayload,
  type SelectGroupDraft,
  type Suggestion,
} from './anonymizerUi.ts'
import { studioFetch } from './studioApi.ts'

type Tab = 'table' | 'screens' | 'preview'

const CATEGORY_OPTIONS: Array<{ id: DataCategory; label: string }> = [
  { id: 'person_fio', label: 'ФИО' },
  { id: 'person_initials', label: 'Фамилия с инициалами' },
  { id: 'org', label: 'Организация' },
  { id: 'phone', label: 'Телефон' },
  { id: 'email', label: 'Email' },
  { id: 'inn', label: 'ИНН' },
  { id: 'snils', label: 'СНИЛС' },
  { id: 'contract', label: 'Договор' },
  { id: 'date', label: 'Дата' },
  { id: 'address', label: 'Адрес' },
  { id: 'url', label: 'Адрес сайта' },
  { id: 'select_option', label: 'Вариант списка' },
  { id: 'other', label: 'Другое' },
]

export function AnonymizerView({
  lessonId,
  onBack,
  onApplied,
  onMarkedClean,
}: {
  lessonId: string
  onBack: () => void
  onApplied: (lesson: Lesson) => void
  onMarkedClean: (lesson: Lesson) => void
}) {
  const [tab, setTab] = useState<Tab>('table')
  const [scan, setScan] = useState<ScanPayload | null>(null)
  const [lesson, setLesson] = useState<Lesson | null>(null)
  const [draft, setDraft] = useState<AnonymizerDraft>({ rows: [], groups: [], hints: [] })
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [dictionaryOpen, setDictionaryOpen] = useState(false)
  const [manualOpen, setManualOpen] = useState(false)
  const [manualValue, setManualValue] = useState('')
  const [cleanConfirm, setCleanConfirm] = useState(false)
  const [applyConfirm, setApplyConfirm] = useState(false)
  const [deleteRawCapture, setDeleteRawCapture] = useState(true)
  const [rerenderScreenshots, setRerenderScreenshots] = useState(true)
  const [preview, setPreview] = useState<PreviewScreen[] | null>(null)
  const [screenId, setScreenId] = useState<string>('')
  const [occurrence, setOccurrence] = useState<OccurrencePayload | null>(null)
  const [selectionText, setSelectionText] = useState('')

  const heading = dictionaryHeading(scan?.courseTitle, scan?.dictionaryKey)
  const needles = useMemo(() => highlightNeedles(draft), [draft])
  const rules = useMemo(() => collectApplyRules(draft), [draft])
  const replaceCount = appliedReplaceCount(rules)
  const missing = incompleteReplaceRows(draft)

  async function load() {
    setBusy('scan')
    setError(null)
    try {
      const [scanResponse, lessonResponse] = await Promise.all([
        fetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/scan`),
        fetch(`/api/lessons/${encodeURIComponent(lessonId)}`),
      ])
      if (!scanResponse.ok) {
        setError(await readApiError(scanResponse, 'Не удалось просканировать урок'))
        return
      }
      if (!lessonResponse.ok) {
        setError(await readApiError(lessonResponse, 'Не удалось открыть урок'))
        return
      }
      const payload = await scanResponse.json() as ScanPayload
      const nextLesson = await lessonResponse.json() as Lesson
      setScan(payload)
      setLesson(nextLesson)
      setDraft(draftFromScan(payload))
      setDeleteRawCapture(payload.hasRawCapture)
      setScreenId(nextLesson.screens[0]?.id ?? '')
      setPreview(null)
    } finally {
      setBusy(null)
    }
  }

  useEffect(() => {
    void load()
  }, [lessonId])

  function updateRow(id: string, patch: Partial<ReplacementRow>) {
    setDraft((current) => ({
      ...current,
      rows: current.rows.map((row) => row.id === id ? { ...row, ...patch } : row),
    }))
  }

  function updateGroup(groupKey: string, patch: Partial<SelectGroupDraft> | ((group: SelectGroupDraft) => SelectGroupDraft)) {
    setDraft((current) => ({
      ...current,
      groups: current.groups.map((group) => {
        if (group.groupKey !== groupKey) return group
        return typeof patch === 'function' ? patch(group) : { ...group, ...patch }
      }),
    }))
  }

  function updateHint(real: string, patch: Partial<FormatHintDraft>) {
    setDraft((current) => ({
      ...current,
      hints: current.hints.map((hint) => hint.real === real ? { ...hint, ...patch } : hint),
    }))
  }

  async function suggest(items: Array<{ real: string; category?: DataCategory; groupKey?: string }>) {
    if (items.length === 0) return [] as Suggestion[]
    const response = await studioFetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items, existingFakes: existingFakeValues(draft) }),
    })
    if (!response.ok) throw new Error(await readApiError(response, 'Не удалось предложить замены'))
    const payload = await response.json() as { suggestions: Suggestion[] }
    return payload.suggestions
  }

  async function suggestAll() {
    setBusy('suggest')
    setError(null)
    try {
      const items: Array<{ real: string; category?: DataCategory; groupKey?: string }> = []
      for (const row of draft.rows) {
        if (!row.keep && !row.fake.trim()) items.push({ real: row.real, category: row.category })
      }
      for (const group of draft.groups) {
        if (group.keepAll) continue
        for (const option of group.options) {
          if (!option.keep && !option.fake.trim()) {
            items.push({ real: option.text || option.value, category: 'select_option', groupKey: group.groupKey })
          }
        }
      }
      for (const hint of draft.hints) {
        if (hint.decision === 'accepted' && !hint.keep && !hint.fake.trim()) {
          items.push({ real: hint.real, category: hint.category })
        }
      }
      const suggestions = await suggest(items)
      const byReal = new Map(suggestions.map((item) => [normalizeUiText(item.real), item]))
      setDraft((current) => ({
        rows: current.rows.map((row) => {
          const hit = byReal.get(normalizeUiText(row.real))
          return hit && !row.keep ? { ...row, fake: hit.fake, category: hit.category } : row
        }),
        groups: current.groups.map((group) => ({
          ...group,
          options: group.options.map((option) => {
            const hit = byReal.get(normalizeUiText(option.text || option.value))
            if (!hit || group.keepAll || option.keep) return option
            return { ...option, fake: hit.fake, fakeValue: option.fakeValue || hit.fake }
          }),
        })),
        hints: current.hints.map((hint) => {
          const hit = byReal.get(normalizeUiText(hint.real))
          return hit && hint.decision === 'accepted' && !hint.keep ? { ...hint, fake: hit.fake } : hint
        }),
      }))
      setNotice(suggestions.length ? `Предложены замены: ${suggestions.length}` : 'Все строки уже заполнены или оставлены без замены')
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось предложить замены')
    } finally {
      setBusy(null)
    }
  }

  async function regenerateRow(row: ReplacementRow) {
    setBusy(row.id)
    setError(null)
    try {
      const [suggestion] = await suggest([{ real: row.real, category: row.category }])
      if (suggestion) updateRow(row.id, { fake: suggestion.fake, category: suggestion.category, keep: false })
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось перегенерировать строку')
    } finally {
      setBusy(null)
    }
  }

  async function generateGroup(group: SelectGroupDraft) {
    setBusy(group.groupKey)
    setError(null)
    try {
      const items = group.options
        .filter((option) => !option.keep)
        .map((option) => ({ real: option.text || option.value, category: 'select_option' as const, groupKey: group.groupKey }))
      const suggestions = await suggest(items)
      const byReal = new Map(suggestions.map((item) => [normalizeUiText(item.real), item.fake]))
      updateGroup(group.groupKey, (current) => ({
        ...current,
        keepAll: false,
        options: current.options.map((option) => {
          const fake = byReal.get(normalizeUiText(option.text || option.value))
          return fake ? { ...option, fake, fakeValue: fake, keep: false } : option
        }),
      }))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Не удалось сгенерировать список')
    } finally {
      setBusy(null)
    }
  }

  async function addManualRow(
    raw: string,
    source: ReplacementRow['source'],
    field: string,
    screenIds: string[],
    occurrences: number,
    switchToTable = true,
  ) {
    const real = normalizeUiText(raw)
    if (!real) return
    if (draft.rows.some((row) => normalizeUiText(row.real) === real)) {
      setNotice(`«${real}» уже есть в таблице замен`)
      return
    }
    setDraft((current) => ({
      ...current,
      rows: [...current.rows, {
        id: rowId(source, real),
        real,
        fake: '',
        category: 'other',
        source,
        field,
        screenIds,
        occurrences,
        keep: false,
      }],
    }))
    if (switchToTable) setTab('table')
  }

  async function addManual() {
    const real = normalizeUiText(manualValue)
    if (!real) return
    setBusy('manual')
    setError(null)
    try {
      const response = await studioFetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/occurrences`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: real }),
      })
      if (!response.ok) {
        setError(await readApiError(response, 'Не удалось проверить вхождения'))
        return
      }
      const found = await response.json() as OccurrencePayload
      await addManualRow(real, 'manual', `Добавлено вручную (${screensFoundLabel(found.screenCount)})`, found.screens, found.totalMatches)
      setOccurrence(found)
      setManualValue('')
      setManualOpen(false)
    } finally {
      setBusy(null)
    }
  }

  async function markClean() {
    setBusy('clean')
    setError(null)
    try {
      const response = await studioFetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/mark-clean`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
      if (!response.ok) {
        setError(await readApiError(response, 'Не удалось отметить урок'))
        return
      }
      const payload = await response.json() as { lesson: Lesson }
      onMarkedClean(payload.lesson)
    } finally {
      setBusy(null)
      setCleanConfirm(false)
    }
  }

  async function loadPreview() {
    setBusy('preview')
    setError(null)
    try {
      const response = await studioFetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rules: rulesReadyForPreview(rules) }),
      })
      if (!response.ok) {
        setError(await readApiError(response, 'Не удалось построить предпросмотр'))
        return
      }
      const payload = await response.json() as { screens: PreviewScreen[] }
      setPreview(payload.screens)
    } finally {
      setBusy(null)
    }
  }

  async function apply() {
    setBusy('apply')
    setError(null)
    try {
      const response = await studioFetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rules: rulesReadyForPreview(rules),
          deleteRawCapture,
          rerenderScreenshots,
          saveToDictionary: true,
        }),
      })
      if (!response.ok) {
        setError(await readApiError(response, 'Не удалось применить обезличивание'))
        return
      }
      const payload = await response.json() as { lesson: Lesson; warnings?: string[]; appliedCount: number }
      if (payload.warnings?.length) setNotice(payload.warnings.join(' '))
      onApplied(payload.lesson)
    } finally {
      setBusy(null)
      setApplyConfirm(false)
    }
  }

  useEffect(() => {
    if (tab === 'preview') void loadPreview()
  }, [tab])

  const emptyScan = scan ? scanIsEmpty(scan) && draft.rows.length === 0 : false
  const currentScreen = lesson?.screens.find((screen) => screen.id === screenId) ?? lesson?.screens[0]

  return (
    <section className="anonymizer" data-testid="anonymizer-view">
      <div className="toolbar">
        <h1>Обезличивание{lesson ? `: ${lesson.title}` : ''}</h1>
        <button type="button" className="tertiary" onClick={onBack}>Назад</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {notice && <p className="installed" role="status">{notice}</p>}
      {scan?.hasAudio && <p className="whisper anon-audio" role="status">{AUDIO_REMINDER}</p>}
      <div className="anon-header panel">
        <div>
          <strong data-testid="anonymizer-dictionary-title">{heading}</strong>
          <p className="meta">Словарь хранится только на этом компьютере и не попадает в пакет урока.</p>
        </div>
        <div className="row">
          <button type="button" className="primary" disabled={busy !== null} onClick={() => void suggestAll()}>
            {busy === 'suggest' ? 'Подбираю замены…' : 'Предложить замены автоматически'}
          </button>
          <button type="button" className="tertiary" onClick={() => setManualOpen((value) => !value)}>+ Добавить строку</button>
          <button type="button" className="tertiary" onClick={() => setCleanConfirm(true)}>В уроке нет реальных данных</button>
          <button type="button" className="tertiary" onClick={() => setDictionaryOpen((value) => !value)}>
            {dictionaryOpen ? 'Скрыть словарь' : 'Открыть словарь'}
          </button>
        </div>
        {manualOpen && (
          <div className="anon-manual">
            <label className="field">
              <span>Реальное значение</span>
              <input value={manualValue} onChange={(event) => setManualValue(event.target.value)} />
            </label>
            {isShortManualValue(manualValue) && <p className="field-error" role="status">{SHORT_VALUE_WARNING}</p>}
            <button type="button" className="primary" disabled={!normalizeUiText(manualValue) || busy !== null} onClick={() => void addManual()}>
              Добавить в таблицу
            </button>
          </div>
        )}
      </div>
      {dictionaryOpen && scan && (
        <DictionaryPanel
          dictionaryKey={scan.dictionaryKey}
          heading={heading}
          onError={setError}
        />
      )}
      {emptyScan && (
        <p className="whisper" role="status">
          Автоматически реальных данных не найдено. Можно подтвердить, что в уроке нет реальных данных, или добавить строки вручную.
        </p>
      )}
      <div className="anon-tabs" role="tablist">
        <button type="button" role="tab" className={tab === 'table' ? 'primary' : 'tertiary'} aria-selected={tab === 'table'} onClick={() => setTab('table')}>
          Таблица замен
        </button>
        <button type="button" role="tab" className={tab === 'screens' ? 'primary' : 'tertiary'} aria-selected={tab === 'screens'} onClick={() => setTab('screens')}>
          Проверка на экранах
        </button>
        <button type="button" role="tab" className={tab === 'preview' ? 'primary' : 'tertiary'} aria-selected={tab === 'preview'} onClick={() => setTab('preview')}>
          Предпросмотр и применение
        </button>
      </div>
      {busy === 'scan' && <p className="muted">Сканирую урок…</p>}
      {tab === 'table' && (
        <div className="anon-table-wrap">
          <table className="anon-table">
            <thead>
              <tr>
                <th>Поле / источник</th>
                <th>Реальное значение</th>
                <th>Фиктивное значение</th>
              </tr>
            </thead>
            <tbody>
              {draft.rows.map((row) => (
                <tr key={row.id}>
                  <td>
                    <div>{row.field}</div>
                    <div className="meta">{screensFoundLabel(row.screenIds.length)}</div>
                    {isShortManualValue(row.real) && <div className="field-error">{SHORT_VALUE_WARNING}</div>}
                  </td>
                  <td className="anon-real">{row.real}</td>
                  <td>
                    <input
                      value={row.fake}
                      disabled={row.keep}
                      onChange={(event) => updateRow(row.id, { fake: event.target.value })}
                    />
                    <label className="check">
                      <input type="checkbox" checked={row.keep} onChange={(event) => updateRow(row.id, { keep: event.target.checked })} />
                      Оставить без замены
                    </label>
                    <button type="button" className="tertiary" disabled={busy !== null || row.keep} onClick={() => void regenerateRow(row)}>
                      {busy === row.id ? 'Генерирую…' : 'Сгенерировать'}
                    </button>
                  </td>
                </tr>
              ))}
              {draft.rows.length === 0 && (
                <tr><td colSpan={3} className="muted">Введённых значений пока нет. Добавьте строку или выделите текст на экране.</td></tr>
              )}
            </tbody>
          </table>
          {draft.groups.map((group) => (
            <article key={group.groupKey} className="anon-group panel">
              <div className="row">
                <button type="button" className="tertiary" onClick={() => updateGroup(group.groupKey, { expanded: !group.expanded })}>
                  {group.expanded ? 'Свернуть' : 'Раскрыть'}
                </button>
                <strong>{group.field || `Список «${group.label}»: ${group.options.length} значений`}</strong>
                <button type="button" className="tertiary" disabled={busy !== null} onClick={() => void generateGroup(group)}>
                  {busy === group.groupKey ? 'Генерирую…' : 'Сгенерировать весь список'}
                </button>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={group.keepAll}
                    onChange={(event) => updateGroup(group.groupKey, { keepAll: event.target.checked })}
                  />
                  Оставить весь список без замены
                </label>
              </div>
              {group.expanded && (
                <table className="anon-table">
                  <thead>
                    <tr><th>Вариант</th><th>Фиктивное значение</th></tr>
                  </thead>
                  <tbody>
                    {group.options.map((option, index) => (
                      <tr key={`${group.groupKey}-${index}`}>
                        <td>{option.text || option.value}</td>
                        <td>
                          <input
                            value={option.fake}
                            disabled={group.keepAll || option.keep}
                            onChange={(event) => updateGroup(group.groupKey, (current) => ({
                              ...current,
                              options: current.options.map((item, itemIndex) => itemIndex === index
                                ? { ...item, fake: event.target.value, fakeValue: event.target.value }
                                : item),
                            }))}
                          />
                          <label className="check">
                            <input
                              type="checkbox"
                              checked={group.keepAll || option.keep}
                              disabled={group.keepAll}
                              onChange={(event) => updateGroup(group.groupKey, (current) => ({
                                ...current,
                                options: current.options.map((item, itemIndex) => itemIndex === index ? { ...item, keep: event.target.checked } : item),
                              }))}
                            />
                            Оставить без замены
                          </label>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </article>
          ))}
          {draft.hints.length > 0 && (
            <section className="panel">
              <h2>Подсказки по формату</h2>
              <p className="meta">Телефоны, email, ИНН, СНИЛС, договоры, организации и ФИО с инициалами. Подтвердите или отклоните каждую строку.</p>
              <table className="anon-table">
                <thead>
                  <tr><th>Источник</th><th>Реальное значение</th><th>Фиктивное значение</th></tr>
                </thead>
                <tbody>
                  {draft.hints.map((hint) => (
                    <tr key={hint.real} className={hint.decision === 'rejected' ? 'anon-rejected' : undefined}>
                      <td>Подсказка: {formatHintKindLabel(hint.kind)} ({screensFoundLabel(hint.screenIds.length)})</td>
                      <td className="anon-real">{hint.real}</td>
                      <td>
                        {hint.decision === 'accepted' ? (
                          <>
                            <input value={hint.fake} disabled={hint.keep} onChange={(event) => updateHint(hint.real, { fake: event.target.value })} />
                            <label className="check">
                              <input type="checkbox" checked={hint.keep} onChange={(event) => updateHint(hint.real, { keep: event.target.checked })} />
                              Оставить без замены
                            </label>
                          </>
                        ) : (
                          <div className="row">
                            <button type="button" className="primary" onClick={() => updateHint(hint.real, { decision: 'accepted' })}>Принять</button>
                            <button type="button" className="tertiary" onClick={() => updateHint(hint.real, { decision: 'rejected' })}>Отклонить</button>
                            {hint.decision === 'rejected' && <span className="meta">Отклонено</span>}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </div>
      )}
      {tab === 'screens' && lesson && currentScreen && (
        <ScreenInspect
          lesson={lesson}
          screenId={currentScreen.id}
          needles={needles}
          occurrence={occurrence}
          selectionText={selectionText}
          onScreen={setScreenId}
          onSelection={setSelectionText}
          onReplace={async (text) => {
            const real = normalizeUiText(text)
            if (!real) return
            setBusy('occurrences')
            setError(null)
            try {
              const response = await studioFetch(`/api/lessons/${encodeURIComponent(lessonId)}/anonymize/occurrences`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: real }),
              })
              if (!response.ok) {
                setError(await readApiError(response, 'Не удалось проверить вхождения'))
                return
              }
              const found = await response.json() as OccurrencePayload
              setOccurrence(found)
              setSelectionText('')
              await addManualRow(
                real,
                'screen_selection',
                `Выделение на экране (${screensFoundLabel(found.screenCount)})`,
                found.screens,
                found.totalMatches,
                false,
              )
            } finally {
              setBusy(null)
            }
          }}
        />
      )}
      {tab === 'preview' && (
        <div className="anon-preview">
          {busy === 'preview' && <p className="muted">Строю предпросмотр…</p>}
          {missing.length > 0 && (
            <p className="whisper" role="status">
              Не заполнены фиктивные значения: {missing.slice(0, 6).join(', ')}{missing.length > 6 ? '…' : ''}. Эти строки не попадут в замену, пока вы не укажете значение или не оставите их без замены.
            </p>
          )}
          <div className="anon-preview-strip">
            {(preview ?? []).map((screen) => (
              <article key={screen.screenId} className="panel">
                <h2>{screen.title || screen.screenId}</h2>
                <p className="meta">{ruCount(screen.replacementsCount, 'замена', 'замены', 'замен')}</p>
                {screen.previewHtml
                  ? (
                    <PreviewFrame
                      title={`Предпросмотр ${screen.screenId}`}
                      html={screen.previewHtml}
                      rules={rulesReadyForPreview(rules)}
                    />
                  )
                  : lesson && (
                    <img
                      className="anon-shot"
                      alt={screen.title}
                      src={`/lessons/${lesson.id}/${lesson.screens.find((item) => item.id === screen.screenId)?.screenshot || `original/${screen.screenId}.png`}`}
                    />
                  )}
              </article>
            ))}
          </div>
          <div className="panel">
            <p>Будет применено замен: <strong>{replaceCount}</strong>. Действие необратимо: реальные значения исчезнут из урока.</p>
            {lesson?.meta.fidelity?.some((item) => item.chosenSimilarity < 85) && (
              <p className="whisper">У части экранов исходное сходство HTML ниже 85%. После перерисовки скриншот может отличаться от исходного интерфейса — проверьте ленту.</p>
            )}
            <p className="hint">Проверьте ленту на логотипы, аватары и текст внутри картинок: текстовая замена их не меняет.</p>
            {scan?.hasRawCapture && (
              <label className="check">
                <input type="checkbox" checked={deleteRawCapture} onChange={(event) => setDeleteRawCapture(event.target.checked)} />
                Удалить сырую запись captures/{lessonId}/ после применения
              </label>
            )}
            <label className="check">
              <input type="checkbox" checked={rerenderScreenshots} onChange={(event) => setRerenderScreenshots(event.target.checked)} />
              Перерисовать original/sN.png из обезличенного HTML
            </label>
            {busy === 'apply' && <p className="whisper" role="status">Применяю замены и перерисовываю скриншоты…</p>}
            <div className="action-bar">
              <button type="button" className="tertiary" disabled={busy !== null} onClick={() => void loadPreview()}>Обновить предпросмотр</button>
              <button
                type="button"
                className="primary"
                data-testid="anonymize-apply"
                disabled={busy !== null}
                onClick={() => setApplyConfirm(true)}
              >
                Применить обезличивание
              </button>
            </div>
          </div>
        </div>
      )}
      {cleanConfirm && (
        <ConfirmDialog
          title="В уроке нет реальных данных?"
          message="Урок получит статус «Реальных данных нет». Замены применяться не будут."
          confirmLabel="Подтвердить"
          onCancel={() => setCleanConfirm(false)}
          onConfirm={() => void markClean()}
        />
      )}
      {applyConfirm && (
        <ConfirmDialog
          title="Применить обезличивание?"
          message="Реальные значения будут удалены из урока. Откатить замены нельзя."
          confirmLabel="Применить"
          tone="danger"
          locked={busy === 'apply'}
          onCancel={() => { if (busy !== 'apply') setApplyConfirm(false) }}
          onConfirm={() => void apply()}
        />
      )}
    </section>
  )
}

function ScreenInspect({
  lesson,
  screenId,
  needles,
  occurrence,
  selectionText,
  onScreen,
  onSelection,
  onReplace,
}: {
  lesson: Lesson
  screenId: string
  needles: string[]
  occurrence: OccurrencePayload | null
  selectionText: string
  onScreen: (id: string) => void
  onSelection: (text: string) => void
  onReplace: (text: string) => Promise<void>
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const [floatPos, setFloatPos] = useState<{ top: number; left: number } | null>(null)
  const screen = lesson.screens.find((item) => item.id === screenId) ?? lesson.screens[0]
  const htmlPath = screen?.html?.trim()

  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe || !htmlPath) return
    let detach: (() => void) | undefined
    const bind = () => {
      detach?.()
      const doc = iframe.contentDocument
      if (!doc) return
      highlightDocument(doc, needles)
      const onMouseUp = () => {
        const selected = normalizeUiText(doc.getSelection()?.toString() ?? '')
        onSelection(selected)
        if (!selected) {
          setFloatPos(null)
          return
        }
        const range = doc.getSelection()?.rangeCount ? doc.getSelection()?.getRangeAt(0) : null
        const rect = range?.getBoundingClientRect()
        const frame = iframe.getBoundingClientRect()
        if (!rect) {
          setFloatPos(null)
          return
        }
        setFloatPos({ top: frame.top + rect.bottom + 8, left: frame.left + rect.left })
      }
      doc.addEventListener('mouseup', onMouseUp)
      detach = () => doc.removeEventListener('mouseup', onMouseUp)
    }
    iframe.addEventListener('load', bind)
    if (iframe.contentDocument?.readyState === 'complete') bind()
    return () => {
      iframe.removeEventListener('load', bind)
      detach?.()
    }
  }, [htmlPath, needles, onSelection, screenId])

  if (!screen) return <p className="muted">В уроке нет экранов.</p>

  return (
    <div className="anon-screens">
      <div className="row">
        {lesson.screens.map((item) => (
          <button
            key={item.id}
            type="button"
            className={item.id === screen.id ? 'primary' : 'tertiary'}
            onClick={() => { onScreen(item.id); onSelection(''); setFloatPos(null) }}
          >
            {item.id}
          </button>
        ))}
      </div>
      <p className="meta">{screen.title}</p>
      {occurrence && (
        <p className="installed" role="status">{screensFoundLabel(occurrence.screenCount, occurrence.totalMatches)}</p>
      )}
      {selectionText && (
        <div className="row">
          <span className="anon-real">{selectionText}</span>
          {isShortManualValue(selectionText) && <span className="field-error">{SHORT_VALUE_WARNING}</span>}
          <button type="button" className="primary" onClick={() => void onReplace(selectionText)}>Заменить</button>
        </div>
      )}
      {htmlPath ? (
        <iframe
          key={screen.id}
          ref={iframeRef}
          className="anon-frame"
          title={`Экран ${screen.id}`}
          sandbox="allow-same-origin"
          src={`/lessons/${lesson.id}/${htmlPath}`}
        />
      ) : (
        <div>
          <p className="hint">У этого экрана нет HTML: выделение текста доступно на уроках, записанных в браузере. Проверьте скриншот визуально.</p>
          <img className="anon-shot" alt={screen.title} src={`/lessons/${lesson.id}/${screen.screenshot || `original/${screen.id}.png`}`} />
        </div>
      )}
      {floatPos && selectionText && (
        <button
          type="button"
          className="primary anon-float"
          style={{ top: floatPos.top, left: floatPos.left }}
          onClick={() => void onReplace(selectionText)}
        >
          Заменить
        </button>
      )}
    </div>
  )
}

function DictionaryPanel({
  dictionaryKey,
  heading,
  onError,
}: {
  dictionaryKey: string
  heading: string
  onError: (message: string) => void
}) {
  const [dictionary, setDictionary] = useState<CourseDictionary | null>(null)
  const [busy, setBusy] = useState(false)

  async function reload() {
    const response = await fetch(`/api/anonymizer/dictionary?key=${encodeURIComponent(dictionaryKey)}`)
    if (!response.ok) {
      onError(await readApiError(response, 'Не удалось открыть словарь'))
      return
    }
    setDictionary(await response.json() as CourseDictionary)
  }

  useEffect(() => {
    void reload()
  }, [dictionaryKey])

  async function save(entries: DictionaryEntry[]) {
    setBusy(true)
    try {
      const response = await studioFetch('/api/anonymizer/dictionary', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: dictionaryKey, entries }),
      })
      if (!response.ok) {
        onError(await readApiError(response, 'Не удалось сохранить словарь'))
        return
      }
      setDictionary(await response.json() as CourseDictionary)
    } finally {
      setBusy(false)
    }
  }

  if (!dictionary) return <p className="muted">Загружаю словарь…</p>

  return (
    <section className="panel" data-testid="anonymizer-dictionary">
      <h2>{heading}</h2>
      <p className="meta">Записей: {dictionary.entries.length}. Словарь не входит в урок и не отправляется на сервер.</p>
      <table className="anon-table">
        <thead>
          <tr><th>Реальное значение</th><th>Фиктивное значение</th><th>Категория</th><th /></tr>
        </thead>
        <tbody>
          {dictionary.entries.map((entry, index) => (
            <tr key={`${entry.real}-${index}`}>
              <td className="anon-real">{entry.real}</td>
              <td>
                <input
                  value={entry.fake}
                  onChange={(event) => setDictionary({
                    ...dictionary,
                    entries: dictionary.entries.map((item, itemIndex) => itemIndex === index ? { ...item, fake: event.target.value } : item),
                  })}
                />
              </td>
              <td>
                <select
                  value={entry.category}
                  onChange={(event) => setDictionary({
                    ...dictionary,
                    entries: dictionary.entries.map((item, itemIndex) => itemIndex === index
                      ? { ...item, category: event.target.value as DataCategory }
                      : item),
                  })}
                >
                  {CATEGORY_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </select>
              </td>
              <td>
                <button
                  type="button"
                  className="tertiary danger-text"
                  onClick={() => setDictionary({
                    ...dictionary,
                    entries: dictionary.entries.filter((_, itemIndex) => itemIndex !== index),
                  })}
                >
                  Удалить
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="action-bar">
        <button type="button" className="primary" disabled={busy} onClick={() => void save(dictionary.entries)}>
          {busy ? 'Сохраняю…' : 'Сохранить словарь'}
        </button>
      </div>
    </section>
  )
}

function PreviewFrame({
  title,
  html,
  rules,
}: {
  title: string
  html: string
  rules: ReturnType<typeof rulesReadyForPreview>
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return
    const bind = () => {
      const doc = iframe.contentDocument
      if (!doc) return
      const titles = new Map(rules
        .filter((rule) => rule.action !== 'keep' && rule.fake)
        .map((rule) => [rule.fake, `${rule.real} → ${rule.fake}`]))
      highlightDocument(doc, [...titles.keys()], titles)
    }
    iframe.addEventListener('load', bind)
    if (iframe.contentDocument?.readyState === 'complete') bind()
    return () => iframe.removeEventListener('load', bind)
  }, [html, rules])
  return (
    <iframe
      ref={iframeRef}
      className="anon-frame"
      title={title}
      sandbox="allow-same-origin"
      srcDoc={html}
    />
  )
}

function highlightDocument(doc: Document, needles: string[], titles?: Map<string, string>) {
  const marks = [...doc.querySelectorAll('mark[data-anon-hit]')]
  for (const mark of marks) {
    const parent = mark.parentNode
    if (!parent) continue
    parent.replaceChild(doc.createTextNode(mark.textContent ?? ''), mark)
    parent.normalize()
  }
  if (!doc.body || needles.length === 0) return
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  while (walker.nextNode()) nodes.push(walker.currentNode as Text)
  for (const node of nodes) {
    const parent = node.parentElement
    if (!parent || parent.closest('script,style,noscript,mark')) continue
    const text = node.nodeValue ?? ''
    const hits = findNeedles(text, needles)
    if (hits.length === 0) continue
    const fragment = doc.createDocumentFragment()
    let cursor = 0
    for (const hit of hits) {
      if (hit.start > cursor) fragment.append(text.slice(cursor, hit.start))
      const mark = doc.createElement('mark')
      mark.dataset.anonHit = '1'
      const value = text.slice(hit.start, hit.end)
      mark.textContent = value
      const title = titles?.get(value) ?? [...(titles?.entries() ?? [])].find(([fake]) => fake.toLocaleLowerCase('ru') === value.toLocaleLowerCase('ru'))?.[1]
      if (title) mark.title = title
      fragment.append(mark)
      cursor = hit.end
    }
    if (cursor < text.length) fragment.append(text.slice(cursor))
    parent.replaceChild(fragment, node)
  }
}

function findNeedles(text: string, needles: string[]): Array<{ start: number; end: number }> {
  const lower = text.toLocaleLowerCase('ru')
  const hits: Array<{ start: number; end: number }> = []
  for (const needle of needles) {
    if (!needle) continue
    const haystack = needle.length < 3 ? text : lower
    const probe = needle.length < 3 ? needle : needle.toLocaleLowerCase('ru')
    let from = 0
    while (from < haystack.length) {
      const index = haystack.indexOf(probe, from)
      if (index < 0) break
      hits.push({ start: index, end: index + needle.length })
      from = index + Math.max(needle.length, 1)
    }
  }
  hits.sort((a, b) => a.start - b.start || b.end - a.end)
  const chosen: Array<{ start: number; end: number }> = []
  for (const hit of hits) {
    if (chosen.some((item) => hit.start < item.end && hit.end > item.start)) continue
    chosen.push(hit)
  }
  return chosen.sort((a, b) => a.start - b.start)
}
