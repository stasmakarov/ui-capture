import { mkdir, readdir, rename, stat, unlink, appendFile } from 'node:fs/promises'
import path from 'node:path'

const MAX_BYTES = 5 * 1024 * 1024
const KEEP = 3

type Level = 'info' | 'warn' | 'error'

let chain: Promise<void> = Promise.resolve()
const native = {
  log: console.log.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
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

export function formatLogLine(level: Level, message: string, extra?: unknown, now = new Date()): string {
  const time = now.toISOString()
  let line = `${time} ${level.toUpperCase()} ${message}`
  if (extra instanceof Error) {
    line += ` ${extra.stack ?? extra.message}`
  } else if (extra !== undefined) {
    try {
      line += ` ${JSON.stringify(extra)}`
    } catch {
      line += ` ${String(extra)}`
    }
  }
  return `${line}\n`
}

function logDir(): string | undefined {
  const dir = process.env.UITRAINER_LOG_DIR
  return dir && dir.trim() ? dir : undefined
}

async function write(level: Level, message: string, extra?: unknown) {
  const line = formatLogLine(level, message, extra)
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
