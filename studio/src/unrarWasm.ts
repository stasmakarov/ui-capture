import unrarWasmUrl from 'node-unrar-js/esm/js/unrar.wasm?url'

let cached: ArrayBuffer | undefined

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

async function readNodeFile(file: string): Promise<ArrayBuffer | null> {
  try {
    const { readFile } = await import('node:fs/promises')
    return toArrayBuffer(await readFile(file))
  } catch {
    return null
  }
}

async function readWasmFromUrl(url: string): Promise<ArrayBuffer> {
  if (/^https?:/i.test(url) || url.startsWith('blob:') || url.startsWith('data:')) {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Не удалось загрузить модуль распаковки rar')
    return response.arrayBuffer()
  }

  if (url.startsWith('file:')) {
    const { fileURLToPath } = await import('node:url')
    const bytes = await readNodeFile(fileURLToPath(url))
    if (bytes) return bytes
  }

  const candidates = [
    url,
    url.startsWith('/') ? `.${url}` : url,
    'node_modules/node-unrar-js/esm/js/unrar.wasm',
    'node_modules/node-unrar-js/dist/js/unrar.wasm',
  ]
  for (const file of candidates) {
    const bytes = await readNodeFile(file)
    if (bytes) return bytes
  }

  const response = await fetch(url)
  if (!response.ok) throw new Error('Не удалось загрузить модуль распаковки rar')
  return response.arrayBuffer()
}

export async function loadBrowserUnrarWasm(): Promise<ArrayBuffer> {
  if (cached) return cached
  cached = await readWasmFromUrl(unrarWasmUrl)
  return cached
}
