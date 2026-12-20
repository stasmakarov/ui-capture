import { useMemo, type ComponentType } from 'react'
import { LessonPlayer, type LessonPlayerProps } from '../../player/src/LessonPlayer.tsx'
import { AttemptReporter } from '../../player/src/attemptReporter.ts'
import { HttpSource, type LessonSource } from '../../player/src/lessonSource.ts'
import type { AuthClient } from './auth.ts'
import { modeLabel } from './format.ts'
import type { AttemptFinishResult, PlaySession } from './types.ts'
import { AttemptSummary } from './AttemptSummary.tsx'

export type PlayerComponent = ComponentType<LessonPlayerProps>

type LessonPlayViewProps = {
  session: PlaySession
  playKey: number
  apiBaseUrl: string
  auth: AuthClient
  result: AttemptFinishResult | null
  hasNext: boolean
  player?: PlayerComponent
  source?: LessonSource
  recordAttempt?: boolean
  onFinished: (result: AttemptFinishResult) => void
  onRetry: () => void
  onNext: () => void
  onBack: () => void
}

export function LessonPlayView({
  session,
  playKey,
  apiBaseUrl,
  auth,
  result,
  hasNext,
  player: Player = LessonPlayer,
  source,
  recordAttempt = true,
  onFinished,
  onRetry,
  onNext,
  onBack,
}: LessonPlayViewProps) {
  const playback = useMemo(() => {
    const getAccessToken = () => auth.getAccessToken()
    return {
      nonce: `${session.lessonVersionId}:${session.mode}:${playKey}`,
      source: source ?? new HttpSource({
        apiBaseUrl,
        lessonVersionId: session.lessonVersionId,
        getAccessToken,
      }),
      reporter: recordAttempt
        ? new AttemptReporter({
          apiBaseUrl,
          getAccessToken,
        })
        : undefined,
    }
  }, [apiBaseUrl, auth, playKey, recordAttempt, session.lessonVersionId, session.mode, source])

  return (
    <div className="portal player-shell">
      <div className="player-topbar">
        <button type="button" className="ghost" onClick={onBack}>← К списку уроков</button>
        <strong>{session.lessonTitle}</strong>
        <span className="player-mode">Режим: {modeLabel(session.mode)}</span>
      </div>
      <div className="player-stage">
        <Player
          key={playback.nonce}
          source={playback.source}
          attemptReporter={playback.reporter}
          lessonVersionId={recordAttempt ? session.lessonVersionId : undefined}
          groupId={recordAttempt ? session.groupId ?? undefined : undefined}
          initialMode={session.mode}
          passScore={session.passScore}
          exitLabel="К списку уроков"
          onAttemptFinished={onFinished}
          onExit={onBack}
        />
      </div>
      {result && (
        <AttemptSummary
          result={result}
          mode={session.mode}
          hasNext={hasNext}
          onNext={onNext}
          onRetry={onRetry}
          onBack={onBack}
        />
      )}
    </div>
  )
}
