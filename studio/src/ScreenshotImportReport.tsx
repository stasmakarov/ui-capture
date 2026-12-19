import type { ScreenshotImportReport } from './screenshotStudio.ts'
import { reportLines } from './screenshotStudio.ts'

export function ScreenshotImportReportView({ report }: { report: ScreenshotImportReport | null }) {
  if (!report) return null
  const lines = reportLines(report)
  const hasNotes = report.skipped.length > 0 || report.warnings.length > 0
  return (
    <div className={hasNotes ? 'import-report warn' : 'import-report'} role="status">
      <p>Принято скриншотов: {report.imported}</p>
      {report.skipped.length > 0 && (
        <ul>
          {report.skipped.map((item) => (
            <li key={`skip-${item.path}`}>Пропущен {item.path}: {item.reason}</li>
          ))}
        </ul>
      )}
      {report.warnings.length > 0 && (
        <ul>
          {report.warnings.map((item) => (
            <li key={`${item.kind}-${item.path}`}>
              {item.kind === 'unlisted'
                ? `Нет в index.txt, добавлен в конец: ${item.path}`
                : `В index.txt нет картинки: ${item.path}`}
            </li>
          ))}
        </ul>
      )}
      {!hasNotes && lines.length === 1 && <p className="hint">Все выбранные изображения приняты.</p>}
    </div>
  )
}
