import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))

describe('server-setup-lib', () => {
  it('парсит app.env и решает, открывать ли UFW 8090', () => {
    const out = execFileSync('bash', [path.join(here, 'server-setup-lib.test.sh')], {
      encoding: 'utf8',
    })
    expect(out.trim()).toBe('server-setup-lib: ok')
  })
})