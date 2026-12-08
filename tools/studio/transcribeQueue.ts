import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { parseLesson } from '../../shared/lesson.ts'
import { hasSpeech } from '../../shared/speech.ts'
import { decodeWav, resampleLinear } from '../../shared/wav.ts'
import { lessonFile, withLessonLock, writeLessonAtomic } from './lessonLock.ts'
import { log } from './log.ts'
import { transcribeSamples, transcribeWav, whisperHint, whisperRunnable } from './transcribe.ts'

export type TranscribeStatus = 'queued' | 'running' | 'done' | 'skipped' | 'error'

export type StepTranscribeState = {
  status: TranscribeStatus
  error?: string
  updatedAt: number
}

export type TranscribeEvent = {
  lessonId: string
  stepId: string
  status: TranscribeStatus
  error?: string
  narration?: string
  hint?: string
}

type Job = {
  lessonId: string
  stepId: string
  wavPath: string
  force: boolean
  narrationAtEnqueue: string
}

type Deps = {
  transcribeWav: (wavPath: string) => Promise<string>
  transcribeSamples: (samples: Float32Array) => Promise<string>
  whisperReady: () => boolean
  whisperHint: () => string
}

const defaultDeps: Deps = {
  transcribeWav,
  transcribeSamples,
  whisperReady: whisperRunnable,
  whisperHint,
}

export function createTranscribeQueue(lessonsDir: string, deps: Deps = defaultDeps) {
  const queue: Job[] = []
  const states = new Map<string, Map<string, StepTranscribeState>>()
  const wavStamps = new Map<string, { mtimeMs: number; size: number }>()
  const listeners = new Set<(event: TranscribeEvent) => void>()
  let running = false
  const skipNotice = new Set<string>()

  function wavStamp(wavPath: string): { mtimeMs: number; size: number } {
    try {
      const info = statSync(wavPath)
      return { mtimeMs: info.mtimeMs, size: info.size }
    } catch {
      return { mtimeMs: 0, size: 0 }
    }
  }

  function hasQueuedJob(lessonId: string, stepId: string): boolean {
    return queue.some((job) => job.lessonId === lessonId && job.stepId === stepId)
  }

  function dropStepState(lessonId: string, stepId: string) {
    const map = states.get(lessonId)
    if (!map) return
    map.delete(stepId)
    if (map.size === 0) states.delete(lessonId)
  }

  function completeOrKeepQueued(job: Job, patch: StepTranscribeState, event: TranscribeEvent | null) {
    if (hasQueuedJob(job.lessonId, job.stepId)) {
      setState(job.lessonId, job.stepId, { status: 'queued', updatedAt: Date.now() })
      emit({ lessonId: job.lessonId, stepId: job.stepId, status: 'queued' })
      return
    }
    if (!event) return
    setState(job.lessonId, job.stepId, patch)
    emit(event)
  }

  function lessonStates(lessonId: string): Map<string, StepTranscribeState> {
    let map = states.get(lessonId)
    if (!map) {
      map = new Map()
      states.set(lessonId, map)
    }
    return map
  }

  function setState(lessonId: string, stepId: string, patch: StepTranscribeState) {
    lessonStates(lessonId).set(stepId, patch)
  }

  function emit(event: TranscribeEvent) {
    for (const listener of listeners) listener(event)
  }

  function snapshot(lessonId: string) {
    const steps: Record<string, StepTranscribeState> = {}
    for (const [stepId, state] of lessonStates(lessonId)) steps[stepId] = state
    const pending = Object.values(steps).filter((item) => item.status === 'queued' || item.status === 'running').length
    return { steps, pending }
  }

  function pendingCount(lessonId?: string): number {
    if (lessonId) return snapshot(lessonId).pending
    let total = 0
    for (const id of states.keys()) total += snapshot(id).pending
    return total
  }

  function onEvent(listener: (event: TranscribeEvent) => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  async function enqueue(input: {
    lessonId: string
    stepId: string
    wavPath: string
    force?: boolean
    front?: boolean
  }): Promise<void> {
    const now = Date.now()
    if (!deps.whisperReady()) {
      const error = skipNotice.has(input.lessonId) ? undefined : deps.whisperHint()
      skipNotice.add(input.lessonId)
      setState(input.lessonId, input.stepId, { status: 'skipped', error: error ?? 'Распознавание речи не установлено', updatedAt: now })
      emit({ lessonId: input.lessonId, stepId: input.stepId, status: 'skipped', error: error ?? 'Распознавание речи не установлено' })
      return
    }
    let narrationAtEnqueue = ''
    try {
      const lesson = parseLesson(JSON.parse(await readFile(lessonFile(lessonsDir, input.lessonId), 'utf8')))
      const step = lesson.steps.find((item) => item.id === input.stepId)
      if (!step) return
      narrationAtEnqueue = step.narration ?? ''
    } catch {
      return
    }
    const current = lessonStates(input.lessonId).get(input.stepId)
    const stamp = wavStamp(input.wavPath)
    const stampKey = `${input.lessonId}:${input.stepId}`
    if (current?.status === 'running') {
      const prev = wavStamps.get(stampKey)
      if (!input.force && prev && prev.mtimeMs === stamp.mtimeMs && prev.size === stamp.size) return
      queue.splice(0, queue.length, ...queue.filter((job) => !(job.lessonId === input.lessonId && job.stepId === input.stepId)))
      const follow: Job = {
        lessonId: input.lessonId,
        stepId: input.stepId,
        wavPath: input.wavPath,
        force: Boolean(input.force),
        narrationAtEnqueue,
      }
      if (input.front) queue.unshift(follow)
      else queue.push(follow)
      wavStamps.set(stampKey, stamp)
      log.info('Распознавание поставлено в очередь', { lessonId: input.lessonId, stepId: input.stepId, force: follow.force, afterRunning: true })
      void pump()
      return
    }
    queue.splice(0, queue.length, ...queue.filter((job) => !(job.lessonId === input.lessonId && job.stepId === input.stepId)))
    const job: Job = {
      lessonId: input.lessonId,
      stepId: input.stepId,
      wavPath: input.wavPath,
      force: Boolean(input.force),
      narrationAtEnqueue,
    }
    if (input.front) queue.unshift(job)
    else queue.push(job)
    wavStamps.set(stampKey, stamp)
    setState(input.lessonId, input.stepId, { status: 'queued', updatedAt: now })
    emit({ lessonId: input.lessonId, stepId: input.stepId, status: 'queued' })
    log.info('Распознавание поставлено в очередь', { lessonId: input.lessonId, stepId: input.stepId, force: job.force })
    void pump()
  }

  async function enqueueMissing(lessonId: string): Promise<number> {
    const file = lessonFile(lessonsDir, lessonId)
    if (!existsSync(file)) return 0
    const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
    let count = 0
    for (const step of lesson.steps) {
      if (!step.audio || (step.narration ?? '').trim()) continue
      await enqueue({
        lessonId,
        stepId: step.id,
        wavPath: path.join(lessonsDir, lessonId, step.audio),
      })
      count += 1
    }
    return count
  }

  async function pump() {
    if (running) return
    running = true
    while (queue.length) {
      const job = queue.shift()
      if (!job) break
      await runJob(job)
      await new Promise<void>((resolve) => setImmediate(resolve))
    }
    running = false
  }

  async function runJob(job: Job) {
    const started = Date.now()
    setState(job.lessonId, job.stepId, { status: 'running', updatedAt: started })
    emit({ lessonId: job.lessonId, stepId: job.stepId, status: 'running' })
    log.info('Распознавание шага начато', { lessonId: job.lessonId, stepId: job.stepId })
    try {
      const file = lessonFile(lessonsDir, job.lessonId)
      if (!existsSync(file)) {
        if (!hasQueuedJob(job.lessonId, job.stepId)) dropStepState(job.lessonId, job.stepId)
        else completeOrKeepQueued(job, { status: 'queued', updatedAt: Date.now() }, null)
        return
      }
      if (!existsSync(job.wavPath)) {
        const error = 'Нет файла звука'
        completeOrKeepQueued(job, { status: 'error', error, updatedAt: Date.now() }, {
          lessonId: job.lessonId, stepId: job.stepId, status: 'error', error,
        })
        return
      }
      const bytes = new Uint8Array(await readFile(job.wavPath))
      const decoded = decodeWav(bytes)
      if (!hasSpeech(decoded.samples, decoded.sampleRate)) {
        const error = job.force ? 'Речи не найдено' : undefined
        completeOrKeepQueued(job, { status: 'skipped', error, updatedAt: Date.now() }, {
          lessonId: job.lessonId, stepId: job.stepId, status: 'skipped', error,
        })
        log.info('Распознавание пропущено', { lessonId: job.lessonId, stepId: job.stepId, ms: Date.now() - started, skipped: true })
        return
      }
      const samples = resampleLinear(decoded.samples, decoded.sampleRate, 16000)
      const text = (await deps.transcribeSamples(samples)).trim()
      const saved = await withLessonLock(job.lessonId, async () => {
        if (!existsSync(file)) return { applied: 'missing' as const, hint: undefined as string | undefined, narration: undefined as string | undefined }
        const lesson = parseLesson(JSON.parse(await readFile(file, 'utf8')))
        const step = lesson.steps.find((item) => item.id === job.stepId)
        if (!step) return { applied: 'gone' as const, hint: undefined, narration: undefined }
        if (job.force) {
          step.narration = text
          step.hint = text
        } else if ((step.narration ?? '') === job.narrationAtEnqueue) {
          if (text) {
            step.narration = text
            if (!step.hint.trim()) step.hint = text
          }
        }
        await writeLessonAtomic(file, lesson)
        return { applied: 'saved' as const, hint: step.hint, narration: step.narration }
      })
      if (saved.applied === 'missing' || saved.applied === 'gone') {
        if (hasQueuedJob(job.lessonId, job.stepId)) {
          completeOrKeepQueued(job, { status: 'queued', updatedAt: Date.now() }, null)
        } else {
          dropStepState(job.lessonId, job.stepId)
        }
        return
      }
      completeOrKeepQueued(job, { status: 'done', updatedAt: Date.now() }, {
        lessonId: job.lessonId, stepId: job.stepId, status: 'done', narration: saved.narration ?? text, hint: saved.hint,
      })
      log.info('Распознавание шага готово', { lessonId: job.lessonId, stepId: job.stepId, ms: Date.now() - started })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      completeOrKeepQueued(job, { status: 'error', error: message, updatedAt: Date.now() }, {
        lessonId: job.lessonId, stepId: job.stepId, status: 'error', error: message,
      })
      log.error('Распознавание шага ошибка', error)
    }
  }

  return { enqueue, enqueueMissing, snapshot, pendingCount, onEvent }
}

let singleton: ReturnType<typeof createTranscribeQueue> | null = null

export function configureTranscribeQueue(lessonsDir: string, deps?: Deps) {
  singleton = createTranscribeQueue(lessonsDir, deps)
  return singleton
}

export function transcribeQueue() {
  if (!singleton) throw new Error('Очередь распознавания не настроена')
  return singleton
}
