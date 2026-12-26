export const PLATFORM_DISCONNECTED_POLL_MS = 3000
export const PLATFORM_CONNECTED_POLL_MS = 8000

/** Пока связи нет — чаще; после подключения всё равно сверяем файл, чтобы бейдж не отставал. */
export function platformPollIntervalMs(connected: boolean): number {
  return connected ? PLATFORM_CONNECTED_POLL_MS : PLATFORM_DISCONNECTED_POLL_MS
}

export function shouldPollPlatformWhileDisconnected(connected: boolean): boolean {
  return !connected
}