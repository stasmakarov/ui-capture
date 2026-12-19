import { describe, expect, it } from 'vitest'
import { buildInstruction, type Lesson } from '../../shared/lesson.ts'
import { applyReplacementsToLesson, prepareRules, replaceInHtml, replaceInText, replaceInUrl } from './replace.ts'

function baseLesson(customInstruction = false): Lesson {
  const instruction = customInstruction
    ? 'Попросите Иванова Ивана Ивановича подтвердить карточку'
    : buildInstruction({
      screenTitle: 'Карточка Иванова',
      action: 'input',
      label: 'ФИО',
      value: 'Иванов Иван Иванович',
      nextTitle: null,
      confirm: 'enter',
    })
  return {
    schemaVersion: 1,
    id: 'anon-replace',
    title: 'Урок Иванова',
    description: 'Клиент Иванов Иван Иванович',
    sourceSite: 'https://ivanov.example.test',
    viewport: { width: 1280, height: 800 },
    screens: [{
      id: 's1',
      title: 'Карточка Иванова',
      url: 'https://crm.example.test/card?client=%D0%98%D0%B2%D0%B0%D0%BD%D0%BE%D0%B2%20%D0%98%D0%B2%D0%B0%D0%BD%20%D0%98%D0%B2%D0%B0%D0%BD%D0%BE%D0%B2%D0%B8%D1%87&q=keep',
      html: 'screens/s1.html',
      screenshot: 'original/s1.png',
      hotspots: [{
        id: 'h-name',
        kind: 'input',
        label: 'Иванов Иван Иванович',
        selector: 'input[aria-label="Иванов Иван Иванович"]',
        placeholder: 'Иванов Иван Иванович',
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
      instruction,
      hint: 'Как у Иванова',
      errorText: 'Не Иванов',
      narration: 'Введите данные Иванова',
    }],
    meta: {
      generatedAt: '2026-12-19',
      generator: 'test',
      stepCount: 1,
      manuallyEditedSteps: customInstruction ? 1 : 0,
      autoStepRatio: customInstruction ? 0 : 1,
      fidelity: [],
      warnings: [],
      defaultRenderMode: 'dom',
    },
  }
}

describe('движок замены', () => {
  it('применяет longest-first и не зацикливает перекрёстные замены', () => {
    const rules = prepareRules([
      { real: 'Иванов', fake: 'Петров' },
      { real: 'Иванов Иван Иванович', fake: 'Соколов Пётр Сергеевич' },
      { real: 'Петров', fake: 'Сидоров' },
    ])
    expect(rules[0]?.real).toBe('Иванов Иван Иванович')
    expect(replaceInText('Иванов Иван Иванович и Петров', rules)).toBe('Соколов Пётр Сергеевич и Сидоров')
    expect(replaceInText('Иванов', [
      { real: 'Иванов', fake: 'Петров' },
      { real: 'Петров', fake: 'Сидоров' },
    ])).toBe('Петров')
  })

  it('сохраняет регистр и учитывает кириллические границы слов', () => {
    expect(replaceInText('ИВАНОВ и иванов', [{ real: 'Иванов', fake: 'Соколов' }])).toBe('СОКОЛОВ и соколов')
    expect(replaceInText('Иванова отчёт', [{ real: 'Иванов', fake: 'Соколов' }])).toBe('Иванова отчёт')
    expect(replaceInText('код AB внутри CABD', [{ real: 'AB', fake: 'XY' }])).toBe('код XY внутри CABD')
    expect(replaceInText('ab', [{ real: 'AB', fake: 'XY' }])).toBe('ab')
  })

  it('заменяет поля lesson.json, включая URL-encoded query и инструкции', () => {
    const html = '<!DOCTYPE html><html><body><input aria-label="Иванов Иван Иванович" value="Иванов Иван Иванович"></body></html>'
    const auto = applyReplacementsToLesson(baseLesson(false), { s1: html }, [
      { real: 'Иванов Иван Иванович', fake: 'Соколов Пётр Сергеевич' },
      { real: 'Иванова', fake: 'Соколова' },
      { real: 'Иванов', fake: 'Соколов' },
    ])
    expect(auto.lesson.title).toBe('Урок Соколова')
    expect(auto.lesson.description).toContain('Соколов Пётр Сергеевич')
    expect(auto.lesson.screens[0]?.title).toBe('Карточка Соколова')
    expect(auto.lesson.screens[0]?.url).toContain('q=keep')
    expect(new URL(auto.lesson.screens[0]!.url).searchParams.get('client')).toBe('Соколов Пётр Сергеевич')
    expect(auto.lesson.screens[0]?.url).not.toContain('Иванов')
    expect(decodeURIComponent(auto.lesson.screens[0]!.url)).not.toContain('Иванов')
    expect(auto.lesson.screens[0]?.hotspots[0]?.label).toBe('Соколов Пётр Сергеевич')
    expect(auto.lesson.screens[0]?.hotspots[0]?.placeholder).toBe('Соколов Пётр Сергеевич')
    expect(auto.lesson.screens[0]?.hotspots[0]?.selector).toContain('Соколов Пётр Сергеевич')
    expect(auto.lesson.steps[0]?.expectedValue).toBe('Соколов Пётр Сергеевич')
    expect(auto.lesson.steps[0]?.hint).toBe('Как у Соколова')
    expect(auto.lesson.steps[0]?.errorText).toBe('Не Соколов')
    expect(auto.lesson.steps[0]?.narration).toContain('Соколова')
    expect(auto.lesson.steps[0]?.instruction).toContain('Соколов Пётр Сергеевич')
    expect(auto.lesson.steps[0]?.instruction).toContain('Карточка Соколова')
    expect(auto.lesson.steps[0]?.instruction).not.toContain('Иванов')

    const custom = applyReplacementsToLesson(baseLesson(true), { s1: html }, [
      { real: 'Иванова Ивана Ивановича', fake: 'Соколова Петра Сергеевича' },
      { real: 'Иванов Иван Иванович', fake: 'Соколов Пётр Сергеевич' },
      { real: 'Иванова', fake: 'Соколова' },
      { real: 'Иванов', fake: 'Соколов' },
    ])
    expect(custom.lesson.steps[0]?.instruction).toBe('Попросите Соколова Петра Сергеевича подтвердить карточку')
  })

  it('заменяет HTML: текст, value, textarea, option, Shadow DOM; script и style не трогает', () => {
    const html = `<!DOCTYPE html><html><head>
      <style>.Иванов { color: red }</style>
      <script>window.client = "Иванов Иван Иванович"</script>
    </head><body>
      <p>Клиент Иванов Иван Иванович</p>
      <input value="Иванов Иван Иванович" placeholder="Иванов">
      <textarea>Иванов Иван Иванович</textarea>
      <select>
        <option value="ivanov">Иванов Иван Иванович</option>
      </select>
      <my-card>
        <template shadowrootmode="open">
          <span>Иванов Иван Иванович</span>
          <input value="Иванов">
        </template>
      </my-card>
    </body></html>`
    const replaced = replaceInHtml(html, [
      { real: 'Иванов Иван Иванович', fake: 'Соколов Пётр Сергеевич' },
      { real: 'Иванов', fake: 'Соколов' },
    ])
    expect(replaced).toContain('Клиент Соколов Пётр Сергеевич')
    expect(replaced).toContain('value="Соколов Пётр Сергеевич"')
    expect(replaced).toContain('<textarea>Соколов Пётр Сергеевич</textarea>')
    expect(replaced).toContain('Соколов Пётр Сергеевич</option>')
    expect(replaced).toContain('shadowrootmode="open"')
    expect(replaced).toMatch(/<template[^>]*>[\s\S]*Соколов[\s\S]*<\/template>/)
    expect(replaced).toContain('.Иванов { color: red }')
    expect(replaced).toContain('window.client = "Иванов Иван Иванович"')
    expect(replaced).not.toMatch(/<p>Клиент Иванов/)
  })

  it('заменяет URL-encoded query через replaceInUrl', () => {
    const url = 'https://crm.example.test/card?client=%D0%98%D0%B2%D0%B0%D0%BD%D0%BE%D0%B2'
    const next = replaceInUrl(url, [{ real: 'Иванов', fake: 'Соколов' }])
    expect(decodeURIComponent(next)).toContain('Соколов')
    expect(decodeURIComponent(next)).not.toContain('Иванов')
  })
})
