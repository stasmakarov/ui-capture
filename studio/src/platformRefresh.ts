export const PLATFORM_DISCONNECTED_POLL_MS = 3000

export function shouldPollPlatformWhileDisconnected(connected: boolean): boolean {
  return !connected
}