import path from 'node:path'

/**
 * Файл или каталог лежит внутри root.
 * Сравнение через path.relative и префикс root + sep: сосед с тем же началом имени
 * (`/data/lessons-secret` при корне `/data/lessons`) не считается внутренним.
 */
export function isInsideRoot(root: string, candidate: string): boolean {
  const base = path.resolve(root)
  const target = path.resolve(candidate)
  if (target === base) return true
  const relative = path.relative(base, target)
  const escapes = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
  if (escapes) return false
  return target.startsWith(base + path.sep)
}

/** В пути от root есть сегмент, начинающийся с точки (`.studio-platform.json`, `.git`, …). */
export function hasDotSegment(root: string, candidate: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  if (relative === '') return false
  return relative.split(path.sep).some((part) => part.startsWith('.'))
}
