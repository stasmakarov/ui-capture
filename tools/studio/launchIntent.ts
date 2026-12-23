import { parseCreateMode, type CreateMode } from './launchUrl.ts'

let pendingMode: CreateMode | null = null

export function rememberCreateMode(value: string | null | undefined): CreateMode {
  pendingMode = parseCreateMode(value)
  return pendingMode
}

export function peekCreateMode(): CreateMode | null {
  return pendingMode
}

export function consumeCreateMode(): CreateMode | null {
  const mode = pendingMode
  pendingMode = null
  return mode
}

export function resetCreateMode(): void {
  pendingMode = null
}
