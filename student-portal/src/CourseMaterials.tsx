import { materialBadge, materialMeta } from './format.ts'
import type { CourseMaterial } from './types.ts'

type CourseMaterialsProps = {
  materials?: CourseMaterial[] | null
  onDownload?: (material: CourseMaterial) => void
}

export function CourseMaterials({ materials, onDownload }: CourseMaterialsProps) {
  const items = materials ?? []
  if (items.length === 0) return null

  return (
    <section className="course-materials" aria-labelledby="course-materials-title">
      <h2 id="course-materials-title">Материалы курса</h2>
      <div className="material-list">
        {items.map((material) => {
          const badge = materialBadge(material)
          const link = material.type === 'LINK'
          const href = link ? material.externalUrl ?? undefined : material.downloadUrl ?? undefined
          const openable = Boolean(href)
          return (
            <article key={material.id} className="material-row">
              <div className={`material-badge material-badge-${badge.tone}`}>{badge.label}</div>
              <div>
                <h3>{material.title}</h3>
                {material.description && <p className="lesson-meta">{material.description}</p>}
                <p className="lesson-meta">{materialMeta(material)}</p>
              </div>
              {link ? (
                <a
                  className="material-action"
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Открыть
                </a>
              ) : (
                <button
                  type="button"
                  className="secondary"
                  disabled={!openable}
                  onClick={() => onDownload?.(material)}
                >
                  {badge.open ? 'Открыть' : 'Скачать'}
                </button>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
