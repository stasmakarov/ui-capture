import { modeLabel } from './format.ts'
import type { AttemptFinishResult, LessonMode } from './types.ts'

type AttemptSummaryProps = {
  result: AttemptFinishResult
  mode: LessonMode
  hasNext: boolean
  onNext: () => void
  onRetry: () => void
  onBack: () => void
}

export function AttemptSummary({ result, mode, hasNext, onNext, onRetry, onBack }: AttemptSummaryProps) {
  const verdict = verdictFor(result, mode)
  return (
    <div className="summary-overlay" role="dialog" aria-modal="true" aria-labelledby="attempt-verdict">
      <section className="summary-card-modal">
        <h2 id="attempt-verdict">{verdict}</h2>
        <p className="lead">Режим: {modeLabel(mode)}</p>
        <div className="summary-stats">
          <div><span>Оценка</span><strong>{formatPercent(result.score)}</strong></div>
          <div><span>Порог</span><strong>{formatPercent(result.passScoreApplied)}</strong></div>
          <div><span>Ошибки</span><strong>{result.mistakes ?? '—'}</strong></div>
          <div><span>С первой попытки</span><strong>{result.firstTryCorrect ?? '—'}</strong></div>
        </div>
        <div className="summary-actions">
          {hasNext && <button type="button" className="primary" onClick={onNext}>Следующий урок</button>}
          <button type="button" className="secondary" onClick={onRetry}>Попробовать ещё раз</button>
          <button type="button" className="ghost" onClick={onBack}>К списку уроков</button>
        </div>
      </section>
    </div>
  )
}

function verdictFor(result: AttemptFinishResult, mode: LessonMode): string {
  if (mode !== 'test') return 'Тренировка завершена'
  if (result.passed) return 'Урок зачтён!'
  return 'Порог не достигнут'
}

function formatPercent(value: number | null): string {
  return typeof value === 'number' ? `${value}%` : '—'
}
