export function recordingElapsedMs(now: number, accumulatedMs: number, runningSince: number | null): number {
  return Math.max(0, Math.floor(accumulatedMs + (runningSince == null ? 0 : now - runningSince)))
}
