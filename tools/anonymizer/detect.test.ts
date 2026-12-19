import { describe, expect, it } from 'vitest'
import type { Lesson } from '../../shared/lesson.ts'
import { emptyDictionary } from './dictionary.ts'
import { extractInputCandidates, extractSelectGroups, findFormatHints, scanLesson, collectTextChunks } from './detect.ts'
import { isValidInn, isValidSnils } from './checksum.ts'

function lessonFixture(extra: Partial<Lesson> = {}): Lesson {
  return {
    schemaVersion: 1,
    id: 'anon-detect',
    title: 'Урок',
    description: '',
    sourceSite: 'https://example.test',
    viewport: { width: 1280, height: 800 },
    screens: [{
      id: 's1',
      title: 'Карточка',
      url: 'https://example.test/card',
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      hotspots: [{
        id: 'h-name',
        kind: 'input',
        label: 'ФИО',
        selector: '#name',
        box: { x: 0, y: 0, width: 10, height: 10 },
      }, {
        id: 'h-owner',
        kind: 'select',
        label: 'Ответственный',
        selector: '#owner',
        box: { x: 0, y: 0, width: 10, height: 10 },
      }],
      viewport: { width: 1280, height: 800 },
    }],
    steps: [{
      id: 'step-1',
      index: 0,
      screenId: 's1',
      action: 'input',
      hotspotId: 'h-name',
      expectedValue: 'Иванов Иван Иванович',
      confirm: 'enter',
      nextScreenId: null,
      instruction: 'Введите',
      hint: '',
      errorText: '',
    }, {
      id: 'step-2',
      index: 1,
      screenId: 's1',
      action: 'select',
      hotspotId: 'h-owner',
      expectedValue: 'ivanov',
      expectedText: 'Иванов И. И.',
      confirm: null,
      nextScreenId: null,
      instruction: 'Выберите',
      hint: '',
      errorText: '',
    }, {
      id: 'step-3',
      index: 2,
      screenId: 's1',
      action: 'key',
      hotspotId: 'h-name',
      expectedValue: 'Enter',
      confirm: null,
      nextScreenId: null,
      instruction: 'Клавиша',
      hint: '',
      errorText: '',
    }],
    meta: {
      generatedAt: '2026-12-19',
      generator: 'test',
      stepCount: 3,
      manuallyEditedSteps: 0,
      autoStepRatio: 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
    ...extra,
  }
}

describe('детекторы обезличивателя', () => {
  it('извлекает expectedValue, expectedText, input value и textarea', () => {
    const html = `<!DOCTYPE html><html><body>
      <label for="name">ФИО</label>
      <input id="name" value="Иванов Иван Иванович">
      <textarea id="note">Клиент Петров</textarea>
      <input type="password" value="SecretPass1">
      <input type="hidden" value="hidden-token">
      <input type="checkbox" value="on">
    </body></html>`
    const candidates = extractInputCandidates(lessonFixture(), { s1: html })
    const reals = candidates.map((item) => item.real)
    expect(reals).toContain('Иванов Иван Иванович')
    expect(reals).toContain('Иванов И. И.')
    expect(reals).toContain('ivanov')
    expect(reals).toContain('Клиент Петров')
    expect(reals).not.toContain('Enter')
    expect(reals).not.toContain('SecretPass1')
    expect(reals).not.toContain('hidden-token')
  })

  it('извлекает select/option, в том числе внутри Declarative Shadow DOM', () => {
    const html = `<!DOCTYPE html><html><body>
      <label for="owner">Ответственный</label>
      <select id="owner">
        <option value="ivanov">Иванов И. И.</option>
        <option value="petrov">Петров П. П.</option>
      </select>
      <my-select>
        <template shadowrootmode="open">
          <select id="shadow-owner" aria-label="Согласующий">
            <option value="sidorov">Сидоров С. С.</option>
          </select>
        </template>
      </my-select>
    </body></html>`
    const groups = extractSelectGroups(lessonFixture(), { s1: html })
    const texts = groups.flatMap((group) => group.options.map((option) => option.text))
    expect(texts).toContain('Иванов И. И.')
    expect(texts).toContain('Петров П. П.')
    expect(texts).toContain('Сидоров С. С.')
    expect(groups.some((group) => group.field.includes('Ответственный') || group.label === 'Ответственный')).toBe(true)
  })

  it('извлекает раскрытые ARIA listbox', () => {
    const html = `<!DOCTYPE html><html><body>
      <div role="listbox" aria-label="Ответственный">
        <div role="option">Иванов Иван</div>
        <div role="option">Петров Пётр</div>
      </div>
    </body></html>`
    const groups = extractSelectGroups(lessonFixture(), { s1: html })
    const list = groups.find((group) => group.label === 'Ответственный' && group.options.length === 2)
    expect(list?.options.map((option) => option.text)).toEqual(['Иванов Иван', 'Петров Пётр'])
  })

  it('находит совпадения со словарём курса в lesson.json и HTML', () => {
    const dictionary = emptyDictionary('course-1', 'Курс')
    dictionary.entries.push({
      real: 'ООО Ромашка',
      fake: 'ООО Вектор',
      category: 'org',
      source: 'input',
      updatedAt: '2026-12-19T00:00:00.000Z',
      usedInLessons: [],
    })
    const lesson = lessonFixture({ title: 'Карточка ООО Ромашка' })
    const html = '<!DOCTYPE html><html><body><p>Контрагент ООО Ромашка</p></body></html>'
    const scan = scanLesson(lesson, { s1: html }, dictionary)
    expect(scan.dictionaryHits).toHaveLength(1)
    expect(scan.dictionaryHits[0]?.real).toBe('ООО Ромашка')
    expect(scan.dictionaryHits[0]?.fake).toBe('ООО Вектор')
    expect(scan.dictionaryHits[0]?.occurrences).toBeGreaterThanOrEqual(2)
    expect(scan.dictionaryHits[0]?.screenIds).toContain('s1')
  })

  it('детектирует телефоны, email, валидные ИНН/СНИЛС, договоры, ОПФ и фамилии с инициалами', () => {
    expect(isValidInn('7707083893')).toBe(true)
    expect(isValidInn('7707083894')).toBe(false)
    expect(isValidSnils('112-233-445 95')).toBe(true)
    expect(isValidSnils('112-233-445 96')).toBe(false)
    const html = `<!DOCTYPE html><html><body>
      <p>Телефон +7 (495) 123-45-67, почта ivan.petrov@company.ru</p>
      <p>ИНН 7707083893 и невалидный 1234567890</p>
      <p>СНИЛС 112-233-445 95 и битый 112-233-445 00</p>
      <p>Договор № 2026/04-118 от 01.02.2026</p>
      <p>ООО «Ромашка» и ИП Петров А. В.</p>
      <p>Подписал Иванов И. И. и А. С. Пушкин</p>
    </body></html>`
    const hints = findFormatHints(collectTextChunks(lessonFixture({ title: 'Без форматов', steps: lessonFixture().steps.map((step) => ({ ...step, expectedValue: '', expectedText: undefined })) }), { s1: html }))
    const kinds = hints.map((hint) => hint.kind)
    expect(kinds).toContain('phone')
    expect(kinds).toContain('email')
    expect(hints.some((hint) => hint.kind === 'inn' && hint.real === '7707083893')).toBe(true)
    expect(hints.some((hint) => hint.kind === 'inn' && hint.real === '1234567890')).toBe(false)
    expect(hints.some((hint) => hint.kind === 'snils' && hint.real.includes('112-233-445'))).toBe(true)
    expect(hints.some((hint) => hint.kind === 'snils' && hint.real.includes('445 00'))).toBe(false)
    expect(kinds).toContain('contract')
    expect(hints.some((hint) => hint.kind === 'org' && hint.real.includes('Ромашка'))).toBe(true)
    expect(hints.some((hint) => hint.kind === 'org' && hint.real.includes('ИП'))).toBe(true)
    expect(hints.some((hint) => hint.kind === 'person_initials' && hint.real.includes('Иванов'))).toBe(true)
    expect(hints.every((hint) => hint.confirmed === false)).toBe(true)
  })

  it('не даёт ложных срабатываний на паролях', () => {
    const html = `<!DOCTYPE html><html><body>
      <input id="pw" type="password" value="P@ssw0rd!7707083893">
      <input id="np" type="text" autocomplete="new-password" value="MySecret+7(999)111-22-33">
      <p>Обычный текст без персональных данных</p>
    </body></html>`
    const lesson = lessonFixture({
      steps: lessonFixture().steps.map((step) => ({ ...step, expectedValue: step.action === 'key' ? 'Enter' : '', expectedText: undefined })),
    })
    const scan = scanLesson(lesson, { s1: html }, emptyDictionary(null))
    const blob = JSON.stringify(scan)
    expect(blob).not.toContain('P@ssw0rd')
    expect(blob).not.toContain('MySecret')
    expect(scan.candidates.every((item) => !/password|secret/i.test(item.real))).toBe(true)
    expect(scan.formatHints.some((hint) => hint.real.includes('7707083893'))).toBe(false)
    expect(scan.formatHints.some((hint) => hint.kind === 'phone')).toBe(false)
  })
})
