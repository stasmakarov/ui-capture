export const CREATE_MODES = ['record', 'screenshots', 'video'] as const
export type CreateMode = (typeof CREATE_MODES)[number]

/** Режим создания урока с платформы. Если параметр не передан — запись в браузере. */
export function parseCreateMode(value: string | null | undefined): CreateMode {
  const mode = value?.trim() ?? ''
  if (mode === 'screenshots' || mode === 'video' || mode === 'record') return mode
  return 'record'
}
