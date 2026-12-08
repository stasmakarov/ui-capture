export const MIN_CLIP_SECONDS = 0.8
export const SILENCE_RMS = 0.01
export const VOICE_FRAME_MS = 30
export const MIN_VOICED_SECONDS = 0.3

export function hasSpeech(samples: Float32Array, sampleRate: number): boolean {
  if (sampleRate <= 0) return false
  const duration = samples.length / sampleRate
  if (duration < MIN_CLIP_SECONDS) return false
  const frame = Math.max(1, Math.round(sampleRate * (VOICE_FRAME_MS / 1000)))
  let voicedSamples = 0
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let sum = 0
    for (let j = 0; j < frame; j += 1) {
      const value = samples[i + j] ?? 0
      sum += value * value
    }
    if (Math.sqrt(sum / frame) >= SILENCE_RMS) voicedSamples += frame
  }
  return voicedSamples / sampleRate >= MIN_VOICED_SECONDS
}
