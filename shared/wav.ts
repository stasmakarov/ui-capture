export function clipBounds(index: number, marks: number[], duration: number): { start: number; end: number } {
  const start = index === 0 ? 0 : Math.max(0, marks[index - 1] ?? 0)
  const boundary = index === marks.length - 1 ? Math.max(duration, (marks[index] ?? 0) + 0.4) : (marks[index + 1] ?? duration)
  return { start, end: Math.max(boundary, start + 0.3) }
}

export function sliceChannel(samples: Float32Array, sampleRate: number, startSec: number, endSec: number): Float32Array {
  const start = Math.max(0, Math.floor(startSec * sampleRate))
  const end = Math.min(samples.length, Math.ceil(endSec * sampleRate))
  if (end <= start) return new Float32Array(0)
  return samples.slice(start, end)
}

export function encodeWavMono(samples: Float32Array, sampleRate: number): Uint8Array {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const write = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) bytes[offset + i] = text.charCodeAt(i)
  }
  write(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  write(8, 'WAVE')
  write(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  write(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  let offset = 44
  for (let i = 0; i < samples.length; i += 1) {
    const sample = Math.max(-1, Math.min(1, samples[i] ?? 0))
    view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true)
    offset += 2
  }
  return bytes
}

export function decodeWav(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  if (bytes.length < 12) throw new Error('Повреждённый WAV: файл слишком короткий')
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WAVE') {
    throw new Error('Повреждённый WAV: нет заголовка RIFF/WAVE')
  }
  let offset = 12
  let sampleRate = 0
  let channels = 0
  let bitsPerSample = 0
  let audioFormat = 0
  let dataOffset = -1
  let dataSize = 0
  while (offset + 8 <= bytes.length) {
    const id = fourCC(bytes, offset)
    const size = view.getUint32(offset + 4, true)
    const start = offset + 8
    if (start + size > bytes.length) throw new Error(`Повреждённый WAV: обрезан чанк ${id}`)
    if (id === 'fmt ') {
      if (size < 16) throw new Error('Повреждённый WAV: короткий fmt')
      audioFormat = view.getUint16(start, true)
      channels = view.getUint16(start + 2, true)
      sampleRate = view.getUint32(start + 4, true)
      bitsPerSample = view.getUint16(start + 14, true)
    } else if (id === 'data') {
      dataOffset = start
      dataSize = size
    }
    offset = start + size + (size % 2)
  }
  if (!sampleRate || !channels || dataOffset < 0) throw new Error('Повреждённый WAV: нет fmt или data')
  const pcm = bytes.subarray(dataOffset, dataOffset + dataSize)
  const samples = decodePcm(pcm, view, dataOffset, audioFormat, channels, bitsPerSample)
  return { samples, sampleRate }
}

function decodePcm(
  pcm: Uint8Array,
  fileView: DataView,
  dataOffset: number,
  audioFormat: number,
  channels: number,
  bitsPerSample: number,
): Float32Array {
  if (channels < 1) throw new Error('Повреждённый WAV: нет каналов')
  if (audioFormat === 3 && bitsPerSample === 32) {
    const frames = Math.floor(pcm.length / (4 * channels))
    const samples = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let ch = 0; ch < channels; ch += 1) {
        sum += fileView.getFloat32(dataOffset + (i * channels + ch) * 4, true)
      }
      samples[i] = sum / channels
    }
    return samples
  }
  if (audioFormat !== 1) throw new Error(`WAV: неподдерживаемый формат ${audioFormat}`)
  if (bitsPerSample === 8) {
    const frames = Math.floor(pcm.length / channels)
    const samples = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let ch = 0; ch < channels; ch += 1) {
        sum += ((pcm[i * channels + ch] ?? 128) - 128) / 128
      }
      samples[i] = sum / channels
    }
    return samples
  }
  if (bitsPerSample === 16) {
    const frames = Math.floor(pcm.length / (2 * channels))
    const samples = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let ch = 0; ch < channels; ch += 1) {
        sum += fileView.getInt16(dataOffset + (i * channels + ch) * 2, true) / 0x8000
      }
      samples[i] = sum / channels
    }
    return samples
  }
  if (bitsPerSample === 24) {
    const frames = Math.floor(pcm.length / (3 * channels))
    const samples = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let ch = 0; ch < channels; ch += 1) {
        const o = (i * channels + ch) * 3
        const b0 = pcm[o] ?? 0
        const b1 = pcm[o + 1] ?? 0
        const b2 = pcm[o + 2] ?? 0
        let value = b0 | (b1 << 8) | (b2 << 16)
        if (value & 0x800000) value -= 0x1000000
        sum += value / 0x800000
      }
      samples[i] = sum / channels
    }
    return samples
  }
  if (bitsPerSample === 32) {
    const frames = Math.floor(pcm.length / (4 * channels))
    const samples = new Float32Array(frames)
    for (let i = 0; i < frames; i += 1) {
      let sum = 0
      for (let ch = 0; ch < channels; ch += 1) {
        sum += fileView.getInt32(dataOffset + (i * channels + ch) * 4, true) / 0x80000000
      }
      samples[i] = sum / channels
    }
    return samples
  }
  throw new Error(`WAV: неподдерживаемая разрядность ${bitsPerSample}`)
}

function fourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(bytes[offset] ?? 0, bytes[offset + 1] ?? 0, bytes[offset + 2] ?? 0, bytes[offset + 3] ?? 0)
}

export function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate <= 0 || toRate <= 0) throw new Error('Некорректная частота дискретизации')
  if (fromRate === toRate) return samples
  const ratio = fromRate / toRate
  const outLen = Math.max(0, Math.round(samples.length / ratio))
  const out = new Float32Array(outLen)
  if (toRate < fromRate) {
    for (let i = 0; i < outLen; i += 1) {
      const start = Math.floor(i * ratio)
      const end = Math.min(samples.length, Math.max(start + 1, Math.floor((i + 1) * ratio)))
      let sum = 0
      for (let j = start; j < end; j += 1) sum += samples[j] ?? 0
      out[i] = sum / Math.max(1, end - start)
    }
    return out
  }
  for (let i = 0; i < outLen; i += 1) {
    const src = i * ratio
    const i0 = Math.min(samples.length - 1, Math.floor(src))
    const i1 = Math.min(samples.length - 1, i0 + 1)
    const t = src - i0
    out[i] = (samples[i0] ?? 0) * (1 - t) + (samples[i1] ?? 0) * t
  }
  return out
}
