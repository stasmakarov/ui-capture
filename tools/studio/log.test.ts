import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { flushLog, formatLogLine, installConsoleFileHook, listLogFiles, log, rotateIfNeeded } from './log.ts'

describe('log', () => {
  const previous = process.env.UITRAINER_LOG_DIR

  afterEach(() => {
    if (previous === undefined) delete process.env.UITRAINER_LOG_DIR
    else process.env.UITRAINER_LOG_DIR = previous
  })

  it('без каталога пишет только в консоль', async () => {
    delete process.env.UITRAINER_LOG_DIR
    log.info('только консоль')
    await flushLog()
    expect(process.env.UITRAINER_LOG_DIR).toBeUndefined()
  })

  it('ротация по размеру оставляет 3 архива', async () => {
    const dir = path.join(tmpdir(), `ui-log-${Date.now()}`)
    await mkdir(dir, { recursive: true })
    try {
      await writeFile(path.join(dir, 'studio.log'), Buffer.alloc(5 * 1024 * 1024 + 10, 97))
      await writeFile(path.join(dir, 'studio.1.log'), 'old1')
      await writeFile(path.join(dir, 'studio.2.log'), 'old2')
      await writeFile(path.join(dir, 'studio.3.log'), 'old3')
      await rotateIfNeeded(dir)
      const names = await listLogFiles(dir)
      expect(names).toContain('studio.1.log')
      expect(names).toContain('studio.2.log')
      expect(names).toContain('studio.3.log')
      expect(names).not.toContain('studio.log')
      const first = await readFile(path.join(dir, 'studio.1.log'))
      expect(first.length).toBeGreaterThan(5 * 1024 * 1024)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('ошибка записи не бросает', async () => {
    const file = path.join(tmpdir(), `ui-log-file-${Date.now()}`)
    await writeFile(file, 'not-a-dir')
    process.env.UITRAINER_LOG_DIR = file
    log.error('не должно упасть')
    await expect(flushLog()).resolves.toBeUndefined()
    await rm(file, { force: true })
  })

  it('сериализует Error внутри extra', () => {
    const line = formatLogLine('error', 'x', { error: new Error('boom') })
    expect(line).toContain('boom')
    expect(line).toContain('stack')
  })

  it('подмена console не дублирует строку log.info', async () => {
    const dir = path.join(tmpdir(), `ui-log-once-${Date.now()}`)
    process.env.UITRAINER_LOG_DIR = dir
    installConsoleFileHook()
    log.info('once')
    await flushLog()
    const text = await readFile(path.join(dir, 'studio.log'), 'utf8')
    expect(text.match(/INFO once/g)).toHaveLength(1)
    await rm(dir, { recursive: true, force: true })
  })

  it('пишет файл', async () => {
    const dir = path.join(tmpdir(), `ui-log-ok-${Date.now()}`)
    process.env.UITRAINER_LOG_DIR = dir
    log.warn('старт')
    await flushLog()
    const text = await readFile(path.join(dir, 'studio.log'), 'utf8')
    expect(text).toMatch(/WARN старт/)
    await rm(dir, { recursive: true, force: true })
  })
})
