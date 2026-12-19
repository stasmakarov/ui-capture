import type { SelectOption } from '../../shared/lesson.ts'
import { IconDown, IconUp } from './icons.tsx'
import { moveItem } from './screenshotStudio.ts'

export function SelectOptionsEditor({
  options,
  expectedValue,
  expectedText,
  onChange,
  onPickExpected,
}: {
  options: SelectOption[]
  expectedValue: string
  expectedText?: string
  onChange: (options: SelectOption[]) => void
  onPickExpected: (option: SelectOption) => void
}) {
  function update(index: number, patch: Partial<SelectOption>) {
    onChange(options.map((option, optionIndex) => {
      if (optionIndex !== index) return option
      const next = { ...option, ...patch }
      if (patch.text !== undefined && (option.value === option.text || option.value === '')) {
        next.value = patch.text
      }
      return next
    }))
  }

  return (
    <div className="select-options">
      <p className="hint">
        Если нужно показать раскрытый список на экране, добавьте скриншот с открытым меню следующим шагом и поставьте на нужный пункт зону с действием «Клик».
      </p>
      <ol>
        {options.map((option, index) => {
          const selected = option.value === expectedValue || (!!expectedText && option.text === expectedText)
          return (
            <li key={`option-${index}`}>
              <label className="check">
                <input
                  type="radio"
                  name="expected-option"
                  checked={selected}
                  onChange={() => onPickExpected(option)}
                />
                Правильный вариант
              </label>
              <label>Текст
                <input value={option.text} onChange={(event) => update(index, { text: event.target.value })} />
              </label>
              <label>Значение
                <input value={option.value} onChange={(event) => update(index, { value: event.target.value })} />
              </label>
              <div className="row">
                <button type="button" className="icon" title="Выше" disabled={index === 0} onClick={() => onChange(moveItem(options, index, index - 1))}>
                  <IconUp />
                </button>
                <button type="button" className="icon" title="Ниже" disabled={index === options.length - 1} onClick={() => onChange(moveItem(options, index, index + 1))}>
                  <IconDown />
                </button>
                <button type="button" className="tertiary danger-text" onClick={() => onChange(options.filter((_, optionIndex) => optionIndex !== index))}>
                  Удалить
                </button>
              </div>
            </li>
          )
        })}
      </ol>
      <button
        type="button"
        className="tertiary"
        onClick={() => onChange([...options, { value: `Вариант ${options.length + 1}`, text: `Вариант ${options.length + 1}` }])}
      >
        Добавить вариант
      </button>
    </div>
  )
}
