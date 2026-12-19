import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

let cached: ArrayBuffer | undefined

function toArrayBuffer(bytes: Buffer): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

function candidatePaths(): string[] {
  const paths: string[] = []
  try {
    const require = createRequire(import.meta.url)
    paths.push(require.resolve('node-unrar-js/esm/js/unrar.wasm'))
    paths.push(require.resolve('node-unrar-js/dist/js/unrar.wasm'))
  } catch {
    // Пакет может быть недоступен через resolve после бандлинга desktop.
  }
  try {
    const here = path.dirname(fileURLToPath(import.meta.url))
    paths.push(path.join(here, 'unrar.wasm'))
    paths.push(path.join(here, '..', 'unrar.wasm'))
  } catch {
    // import.meta.url может отсутствовать в CJS-сборке.
  }
  if (typeof __dirname === 'string') {
    paths.push(path.join(__dirname, 'unrar.wasm'))
  }
  paths.push(path.join(process.cwd(), 'node_modules', 'node-unrar-js', 'esm', 'js', 'unrar.wasm'))
  paths.push(path.join(process.cwd(), 'node_modules', 'node-unrar-js', 'dist', 'js', 'unrar.wasm'))
  return paths
}

export function loadNodeUnrarWasm(): ArrayBuffer {
  if (cached) return cached
  for (const file of candidatePaths()) {
    if (!file || !existsSync(file)) continue
    cached = toArrayBuffer(readFileSync(file))
    return cached
  }
  throw new Error('Не найден модуль распаковки rar')
}
