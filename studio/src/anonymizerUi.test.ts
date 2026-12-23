import { describe, expect, it } from 'vitest'
import {
  ANONYMIZED_CONFIRMATION,
  anonymizationBadgeLabel,
  anonymizeActionLabel,
  collectApplyRules,
  prettyCandidateField,
  dictionaryHeading,
  draftFromScan,
  guardAsIsLabel,
  incompleteReplaceRows,
  isShortManualValue,
  pendingAnonymizeIds,
  rulesReadyForPreview,
  scanIsEmpty,
  screensFoundLabel,
  shouldGuardAnonymize,
  type ScanPayload,
} from './anonymizerUi.ts'

function scan(partial: Partial<ScanPayload> = {}): ScanPayload {
  return {
    status: 'pending',
    dictionaryKey: '_uncategorized',
    courseTitle: 'Без курса',
    hasAudio: false,
    hasRawCapture: false,
    candidates: [],
    selectGroups: [],
    dictionaryHits: [],
    formatHints: [],
    ...partial,
  }
}

describe('подписи статуса обезличивания', () => {
  it('даёт русские бейджи и кнопки для трёх статусов', () => {
    expect(anonymizationBadgeLabel('pending')).toBe('Не обезличен')
    expect(anonymizationBadgeLabel('done')).toBe('Обезличен')
    expect(anonymizationBadgeLabel('not_needed')).toBe('Реальных данных нет')
    expect(anonymizationBadgeLabel(undefined)).toBe('Не обезличен')
    expect(anonymizeActionLabel('pending')).toBe('Обезличить')
    expect(anonymizeActionLabel('done')).toBe('Обезличивание')
    expect(anonymizeActionLabel('not_needed')).toBe('Обезличивание')
    expect(ANONYMIZED_CONFIRMATION).toBe('Конфиденциальные данные удалены')
    expect(prettyCandidateField('Шаг 1: «ИНН»: expectedValue')).toBe('Шаг 1: «ИНН»')
  })

  it('называет словарь курса и словарь без курса', () => {
    expect(dictionaryHeading('Бухгалтерия 1С', 'buh')).toBe('Словарь курса: Бухгалтерия 1С')
    expect(dictionaryHeading('Без курса', '_uncategorized')).toBe('Словарь: Без курса')
    expect(dictionaryHeading(null, '_uncategorized')).toBe('Словарь: Без курса')
  })
})

describe('контроль перед публикацией и выгрузкой', () => {
  it('показывает диалог только для pending', () => {
    expect(shouldGuardAnonymize('pending')).toBe(true)
    expect(shouldGuardAnonymize(undefined)).toBe(true)
    expect(shouldGuardAnonymize('done')).toBe(false)
    expect(shouldGuardAnonymize('not_needed')).toBe(false)
    expect(pendingAnonymizeIds(['a', 'b', 'c'], (id) => (
      id === 'a' ? 'pending' : id === 'b' ? 'done' : 'not_needed'
    ))).toEqual(['a'])
    expect(guardAsIsLabel('publish')).toBe('Отправить как есть')
    expect(guardAsIsLabel('package')).toBe('Выгрузить как есть')
    expect(guardAsIsLabel('trainer')).toBe('Выгрузить как есть')
  })
})

describe('таблица замен', () => {
  it('собирает кандидатов, словарь и списки без дублей', () => {
    const draft = draftFromScan(scan({
      candidates: [{
        real: 'Иванов Иван',
        fake: 'Петров Пётр',
        category: 'person_fio',
        source: 'input',
        field: 'Шаг 1: «ФИО»',
        screenIds: ['s1'],
        occurrences: 1,
      }],
      dictionaryHits: [{
        real: 'Иванов Иван',
        fake: 'Петров Пётр',
        category: 'person_fio',
        screenIds: ['s1', 's2'],
        occurrences: 4,
        fields: ['title'],
      }, {
        real: 'ООО Ромашка',
        fake: 'ООО Вектор',
        category: 'org',
        screenIds: ['s2'],
        occurrences: 2,
        fields: ['screens.s2'],
      }],
      selectGroups: [{
        groupKey: 'owner',
        label: 'Ответственный',
        field: 'Список «Ответственный»: 2 значений',
        screenIds: ['s1'],
        options: [
          { value: 'ivanov', text: 'Иванов Иван', fake: 'Петров Пётр', fakeValue: 'petrov' },
          { value: 'sidorov', text: 'Сидоров', fake: '', fakeValue: '' },
        ],
      }],
    }))
    expect(draft.rows.map((row) => row.real)).toEqual(['Иванов Иван', 'ООО Ромашка'])
    expect(draft.rows[1]?.field).toContain('Из словаря курса')
    expect(draft.groups[0]?.field).toBe('Список «Ответственный»: 2 значений')
    expect(draft.rows[0]?.field).toBe('Шаг 1: «ФИО»')
  })

  it('собирает правила замены и пропускает отклонённые подсказки', () => {
    const draft = draftFromScan(scan({
      candidates: [{
        real: 'Иванов Иван',
        fake: '',
        category: 'person_fio',
        source: 'input',
        field: 'Шаг 1',
        screenIds: ['s1'],
        occurrences: 1,
      }],
      formatHints: [{
        real: '+7 495 111-22-33',
        category: 'phone',
        kind: 'phone',
        confirmed: false,
        screenIds: ['s1'],
        occurrences: 1,
        fields: ['s1'],
      }],
    }))
    draft.rows[0]!.fake = 'Петров Пётр'
    draft.hints[0]!.decision = 'rejected'
    const rules = collectApplyRules(draft)
    expect(rules).toEqual([expect.objectContaining({ real: 'Иванов Иван', fake: 'Петров Пётр', action: 'replace' })])
    expect(rulesReadyForPreview(rules)).toHaveLength(1)
    expect(incompleteReplaceRows(draft)).toEqual([])
  })

  it('предупреждает о короткой ручной строке и пустом скане', () => {
    expect(isShortManualValue('ИН')).toBe(true)
    expect(isShortManualValue('ИНН')).toBe(false)
    expect(scanIsEmpty(scan())).toBe(true)
    expect(screensFoundLabel(5, 12)).toBe('Найдено на 5 экранах (12 совпадений)')
  })
})
