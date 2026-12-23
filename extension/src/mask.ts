export function isPasswordField(described: { inputType?: string; autocomplete?: string } | undefined): boolean {
  if (!described) return false
  if (described.inputType?.toLowerCase() === 'password') return true
  const autocomplete = described.autocomplete?.toLowerCase() ?? ''
  return autocomplete.includes('current-password') || autocomplete.includes('new-password')
}

export function maskPasswordValue(
  described: { inputType?: string; autocomplete?: string } | undefined,
  value: string,
): string {
  return isPasswordField(described) ? '' : value
}

export function maskRecordedEvent<T extends {
  described?: { inputType?: string; autocomplete?: string }
  value?: string
  changedInputs?: Array<{ described?: { inputType?: string; autocomplete?: string }; value?: string }>
}>(event: T): T {
  const changedInputs = (event.changedInputs ?? [])
    .filter((item) => !isPasswordField(item.described))
    .map((item) => ({ ...item, value: maskPasswordValue(item.described, item.value ?? '') }))
  return {
    ...event,
    value: maskPasswordValue(event.described, event.value ?? ''),
    changedInputs,
  }
}
