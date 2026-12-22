import { execFileSync } from 'node:child_process'

export type WindowsRegistry = {
  readValue: (key: string, name: string) => string | null
  listSubkeys: (key: string) => string[]
}

function parseRegQuery(output: string, valueName: string): string | null {
  const wanted = valueName === '' ? '(Default)' : valueName
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s+(\S+(?:\s+\S+)*?)\s+REG_(?:SZ|EXPAND_SZ)\s+(.*)$/i)
    if (!match) continue
    const name = match[1] ?? ''
    if (name.toLowerCase() !== wanted.toLowerCase() && !(valueName === '' && name === '(Default)')) continue
    return (match[2] ?? '').trim()
  }
  return null
}

function parseRegSubkeys(output: string, key: string): string[] {
  const prefix = key.replace(/\\+$/, '').toLowerCase()
  const found: string[] = []
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed.toLowerCase().startsWith(prefix + '\\')) continue
    const rest = trimmed.slice(key.length).replace(/^\\/, '')
    if (!rest || rest.includes('\\')) continue
    found.push(rest)
  }
  return found
}

export function createWindowsRegistry(
  platform: string = process.platform,
  query: (args: string[]) => string = (args) => execFileSync('reg', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 4000,
  }),
): WindowsRegistry | null {
  if (platform !== 'win32') return null
  return {
    readValue(key, name) {
      try {
        const flag = name === '' ? '/ve' : '/v'
        const args = name === '' ? ['query', key, flag] : ['query', key, flag, name]
        return parseRegQuery(query(args), name)
      } catch {
        return null
      }
    },
    listSubkeys(key) {
      try {
        return parseRegSubkeys(query(['query', key]), key)
      } catch {
        return []
      }
    },
  }
}

export function executableFromRegistryPath(raw: string | null | undefined): string {
  if (!raw) return ''
  let value = raw.trim()
  if (value.startsWith('"')) {
    const end = value.indexOf('"', 1)
    value = end > 1 ? value.slice(1, end) : value.slice(1)
  } else {
    value = value.replace(/,\d+$/, '').trim()
  }
  return value
}
