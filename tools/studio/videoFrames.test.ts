import { describe, expect, it } from 'vitest'
import {
  ANALYSIS_FRAME_INTERVAL_MS,
  VideoFramesError,
  buildAnalysisFiltergraph,
  buildCropMaskFiltergraph,
  detectStableFrames,
  parseMasks,
  resolveMinStableMs,
  selectActiveMasks,
  translateMaskToCrop,
  type GrayFrame,
  type VideoMask,
} from './videoFrames.ts'

function solidFrame(value: number, tMs: number, width = 16, height = 12): GrayFrame {
  return {
    tMs,
    width,
    height,
    pixels: Uint8Array.from({ length: width * height }, () => value),
  }
}

function sequence(values: number[], startMs = 0): GrayFrame[] {
  return values.map((value, index) => solidFrame(value, startMs + Math.round(index * ANALYSIS_FRAME_INTERVAL_MS)))
}

describe('плато-детекция стабильных кадров', () => {
  it('находит кадры на переходах между устойчивыми экранами', () => {
    const frames = sequence([
      ...Array.from({ length: 10 }, () => 20),
      ...Array.from({ length: 10 }, () => 90),
      ...Array.from({ length: 10 }, () => 180),
    ])
    const detected = detectStableFrames(frames, { minStableMs: 700 })
    expect(detected).toHaveLength(3)
    expect(detected.map((frame) => frame.tMs)).toEqual([800, 2800, 4800])
  })

  it('игнорирует всплывашку около 300 мс и склеивает одинаковые экраны', () => {
    const frames = sequence([
      ...Array.from({ length: 8 }, () => 30),
      240,
      240,
      ...Array.from({ length: 8 }, () => 30),
    ])
    const detected = detectStableFrames(frames, { minStableMs: 700 })
    expect(detected).toHaveLength(1)
    expect(detected[0]?.tMs).toBeGreaterThanOrEqual(0)
  })

  it('отбрасывает непрерывную анимацию', () => {
    const frames = sequence(Array.from({ length: 20 }, (_, index) => (index * 17) % 256))
    expect(detectStableFrames(frames, { minStableMs: 700 })).toEqual([])
  })

  it('объединяет соседние почти одинаковые плато и ограничивает число кадров', () => {
    const frames = sequence([
      ...Array.from({ length: 8 }, () => 40),
      41,
      ...Array.from({ length: 8 }, () => 40),
    ])
    expect(detectStableFrames(frames, { minStableMs: 700 })).toHaveLength(1)

    const many = sequence(Array.from({ length: 240 }, (_, index) => (Math.floor(index / 8) % 2 === 0 ? 10 : 200)))
    const capped = detectStableFrames(many, { minStableMs: 700, maxFrames: 5 })
    expect(capped.length).toBeLessThanOrEqual(5)
    expect(capped[0]?.index).toBe(0)
  })

  it('переводит ползунок чувствительности в minStableMs', () => {
    expect(resolveMinStableMs({})).toBe(700)
    expect(resolveMinStableMs({ minStableMs: 900 })).toBe(900)
    expect(resolveMinStableMs({ sensitivity: 0 })).toBe(2000)
    expect(resolveMinStableMs({ sensitivity: 100 })).toBe(300)
    expect(resolveMinStableMs({ sensitivity: 700 })).toBe(700)
  })
})

describe('маски по интервалу и filtergraph', () => {
  const size = { width: 320, height: 240 }
  const masks: VideoMask[] = [
    { x: 10, y: 20, width: 40, height: 16, mode: 'fill' },
    { x: 80, y: 30, width: 50, height: 20, mode: 'blur', startMs: 1000, endMs: 2500 },
  ]

  it('выбирает маски только внутри [startMs, endMs]', () => {
    expect(selectActiveMasks(masks, 500).map((mask) => mask.mode)).toEqual(['fill'])
    expect(selectActiveMasks(masks, 1000).map((mask) => mask.mode)).toEqual(['fill', 'blur'])
    expect(selectActiveMasks(masks, 2500).map((mask) => mask.mode)).toEqual(['fill', 'blur'])
    expect(selectActiveMasks(masks, 2501).map((mask) => mask.mode)).toEqual(['fill'])
  })

  it('переносит маску в пространство после crop и проверяет границы', () => {
    expect(translateMaskToCrop({ x: 30, y: 40, width: 20, height: 10 }, { x: 20, y: 30, width: 100, height: 80 })).toEqual({
      x: 10,
      y: 10,
      width: 20,
      height: 10,
    })
    expect(() => parseMasks([{ x: 300, y: 10, width: 40, height: 10, mode: 'fill' }], size)).toThrow(VideoFramesError)
    expect(() => parseMasks([{ x: 1, y: 1, width: 10, height: 10, mode: 'blur', startMs: 100 }], size)).toThrow(/startMs и endMs/)
  })

  it('строит crop, fill и blur в одном filtergraph', () => {
    const graph = buildCropMaskFiltergraph({
      sourceSize: size,
      crop: { x: 20, y: 10, width: 200, height: 120 },
      masks,
      tMs: 1500,
    })
    expect(graph.graph).toContain('crop=200:120:20:10')
    expect(graph.graph).toContain('drawbox=')
    expect(graph.graph).toContain('boxblur=')
    expect(graph.graph).toContain('overlay=')
    expect(graph.outputSize).toEqual({ width: 200, height: 120 })

    const outside = buildCropMaskFiltergraph({
      sourceSize: size,
      crop: { x: 20, y: 10, width: 200, height: 120 },
      masks,
      tMs: 200,
    })
    expect(outside.graph).toContain('drawbox=')
    expect(outside.graph).not.toContain('boxblur=')
  })

  it('включает enable у интервальной маски в графе анализа', () => {
    const graph = buildAnalysisFiltergraph({
      sourceSize: size,
      range: { startMs: 0, endMs: 4000 },
      masks,
    })
    expect(graph.graph).toContain('fps=5')
    expect(graph.graph).toContain('scale=320:-1')
    expect(graph.graph).toContain('format=gray')
    expect(graph.graph).toContain("enable='between(t,1.000,2.500)'")
  })
})
