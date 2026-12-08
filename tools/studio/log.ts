import { mkdir, readdir, rename, stat, unlink, appendFile } from 'node:fs/promises'
import path from 'node:path'
import { inspect } from 'node:util'

const MAX_BYTES = 5 * 1024 * 1024
const KEEP = 3

type Level = 'info' | 'warn' | 'error'

export const NATIVE_CONSOLE = Symbol.for('uitrainer.nativeConsole')

type NativeConsole = {
  log: typeof console.log
  warn: typeof console.warn
  error: typeof console.error
}

let chain: Promise<void> = Promise.resolve()
let consoleHooked = false

export function nativeConsole(): NativeConsole {
  const g = globalThis as unknown as Record<symbol, NativeConsole | undefined>
  let orig = g[NATIVE_CONSOLE]
  if (!orig) {
    orig = {
      log: console.log.bind(console),
      warn: console.warn.bind(console),
      error: console.error.bind(console),
    }
    g[NATIVE_CONSOLE] = orig
  }
  return orig
}

export const log = {
  info(message: string, extra?: unknown) {
    void write('info', message, extra)
  },
  warn(message: string, extra?: unknown) {
    void write('warn', message, extra)
  },
  error(message: string, extra?: unknown) {
    void write('error', message, extra)
  },
}

export function jsonReplacer(_key: string, value: unknown): unknown {
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack }
  }
  return value
}

export function formatLogLine(level: Level, message: string, extra?: unknown, now = new Date()): string {
  const time = now.toISOString()
  let line = `${time} ${level.toUpperCase()} ${message}`
  if (extra instanceof Error) {
    line += ` ${extra.stack ?? extra.message}`
  } else if (extra !== undefined) {
    try {
      line += ` ${JSON.stringify(extra, jsonReplacer)}`
    } catch {
      line += ` ${String(extra)}`
    }
  }
  return `${line}\n`
}

export function formatConsoleArgs(args: unknown[]): string {
  return args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg, { depth: 6, breakLength: Infinity }))).join(' ')
}

/** Один хук на процесс: файл пишет тот же native console, что и log.ts в любом бандле. */
export function installConsoleFileHook(): void {
  if (consoleHooked) return
  consoleHooked = true
  const orig = nativeConsole()
  console.log = (...args: unknown[]) => {
    orig.log(...args)
    log.info(formatConsoleArgs(args))
  }
  console.warn = (...args: unknown[]) => {
    orig.warn(...args)
    log.warn(formatConsoleArgs(args))
  }
  console.error = (...args: unknown[]) => {
    orig.error(...args)
    log.error(formatConsoleArgs(args))
  }
}

function logDir(): string | undefined {
  const dir = process.env.UITRAINER_LOG_DIR
  return dir && dir.trim() ? dir : undefined
}

async function write(level: Level, message: string, extra?: unknown) {
  const line = formatLogLine(level, message, extra)
  const native = nativeConsole()
  if (level === 'error') native.error(message, extra ?? '')
  else if (level === 'warn') native.warn(message, extra ?? '')
  else native.log(message, extra ?? '')
  const dir = logDir()
  if (!dir) return
  chain = chain.then(() => append(dir, line)).catch(() => undefined)
}

export function flushLog(): Promise<void> {
  return chain.catch(() => undefined)
}

async function append(dir: string, line: string) {
  await mkdir(dir, { recursive: true })
  const file = path.join(dir, 'studio.log')
  await rotateIfNeeded(dir, file)
  await appendFile(file, line, 'utf8')
}

export async function rotateIfNeeded(dir: string, file = path.join(dir, 'studio.log')): Promise<void> {
  let size = 0
  try {
    size = (await stat(file)).size
  } catch {
    return
  }
  if (size < MAX_BYTES) return
  try {
    await unlink(path.join(dir, `studio.${KEEP}.log`)).catch(() => undefined)
    for (let i = KEEP - 1; i >= 1; i -= 1) {
      await rename(path.join(dir, `studio.${i}.log`), path.join(dir, `studio.${i + 1}.log`)).catch(() => undefined)
    }
    await rename(file, path.join(dir, 'studio.1.log'))
  } catch {
    /* ротация не должна ронять сервер */
  }
}

export async function listLogFiles(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).filter((name) => /^studio(\.\d+)?\.log$/.test(name)).sort()
  } catch {
    return []
  }
}
