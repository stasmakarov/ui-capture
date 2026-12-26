export const MIC_KEY = 'uitrainer-mic'
export const MIC_READY = 'uitrainer-mic-ready'
export const MIC_MUTED_KEY = 'uitrainer-mic-muted'

/** Микрофон открываем только на проверке или когда запись урока уже идёт и звук не выключен. */
export function shouldActivateMic(input: { muted: boolean; recording: boolean; testing: boolean }): boolean {
  if (input.testing) return true
  return input.recording && !input.muted
}

export function readMicMuted(storage: Pick<Storage, 'getItem'> | null | undefined = globalThis.localStorage): boolean {
  try {
    return storage?.getItem(MIC_MUTED_KEY) === '1'
  } catch {
    return false
  }
}

export function writeMicMuted(muted: boolean, storage: Pick<Storage, 'setItem'> | null | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(MIC_MUTED_KEY, muted ? '1' : '0')
  } catch {
    /* private mode */
  }
}
