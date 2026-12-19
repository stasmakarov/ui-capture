/**
 * Контракты ИИ-помощника v2. В v1 нет реализации и сетевых вызовов:
 * только типы для последующего подключения провайдеров.
 */

export type Rect = {
  x: number
  y: number
  width: number
  height: number
}

export type AiAssistKind = 'cloud' | 'corporate'

export interface TranscriptSegment {
  startMs: number
  endMs: number
  text: string
}

export interface StepSuggestion {
  screenIndex: number
  action: 'click' | 'input' | 'select'
  box: Rect
  value?: string
  instruction: string
  hint?: string
  confidence: number
}

export interface OpenAiCompatibleConfig {
  baseUrl: string
  apiKey: string
  model: string
  kind: AiAssistKind
  allowedForSensitive: boolean
}

export interface AiAssistProvider {
  id: string
  kind: AiAssistKind
  suggestSteps(input: {
    frames: { png: Uint8Array; tMs: number }[]
    transcript?: TranscriptSegment[]
    locale: 'ru'
  }): Promise<StepSuggestion[]>
  transcribe?(audio: Uint8Array, opts: { vad: boolean }): Promise<TranscriptSegment[]>
}
