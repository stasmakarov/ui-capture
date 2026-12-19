import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AuthClient } from './auth.ts'
import { getAuth } from './auth.ts'
import type { PortalApi } from './api.ts'
import { getApi } from './api.ts'
import { AppHeader } from './AppHeader.tsx'
import { CourseView } from './CourseView.tsx'
import { Dashboard } from './Dashboard.tsx'
import { LessonPlayView, type PlayerComponent } from './LessonPlayView.tsx'
import { LoginScreen } from './LoginScreen.tsx'
import type {
  AttemptFinishResult,
  CourseDetail,
  CourseLesson,
  CourseSummary,
  LessonMode,
  Me,
  PlaySession,
  ProgressSummary,
} from './types.ts'

export type PortalAppProps = {
  auth?: AuthClient
  api?: PortalApi
  player?: PlayerComponent
}

type Route =
  | { name: 'login' }
  | { name: 'callback' }
  | { name: 'dashboard' }
  | { name: 'course'; courseId: string; groupId: string }
  | { name: 'play' }

export function PortalApp({ auth = getAuth(), api = getApi(), player }: PortalAppProps) {
  const [route, setRoute] = useState<Route>(() => readRoute())
  const [authenticated, setAuthenticated] = useState(() => auth.isAuthenticated())
  const [loginError, setLoginError] = useState<string | null>(null)
  const [loginBusy, setLoginBusy] = useState(false)
  const [bootError, setBootError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [me, setMe] = useState<Me | null>(null)
  const [courses, setCourses] = useState<CourseSummary[]>([])
  const [progress, setProgress] = useState<ProgressSummary | null>(null)
  const [course, setCourse] = useState<CourseDetail | null>(null)
  const [session, setSession] = useState<PlaySession | null>(null)
  const [playKey, setPlayKey] = useState(0)
  const [attemptResult, setAttemptResult] = useState<AttemptFinishResult | null>(null)
  const callbackStarted = useRef(false)

  const navigate = useCallback((to: string) => {
    window.history.pushState({}, '', to)
    setRoute(readRoute())
  }, [])

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setBootError(null)
    try {
      await api.syncPendingAttempts()
      const [nextMe, nextCourses, nextProgress] = await Promise.all([
        api.me(),
        api.courses(),
        api.progress(),
      ])
      setMe(nextMe)
      setCourses(nextCourses)
      setProgress(nextProgress)
    } catch (cause) {
      setBootError(cause instanceof Error ? cause.message : 'Не удалось загрузить курсы')
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    const onPop = () => setRoute(readRoute())
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  useEffect(() => {
    if (route.name !== 'callback' || callbackStarted.current) return
    callbackStarted.current = true
    setLoginBusy(true)
    void auth.handleCallback(window.location.search)
      .then(async () => {
        setAuthenticated(true)
        setLoginError(null)
        setRoute({ name: 'dashboard' })
        await loadDashboard()
      })
      .catch((cause: unknown) => {
        setAuthenticated(false)
        setLoginError(cause instanceof Error ? cause.message : 'Не удалось войти. Попробуйте ещё раз.')
        setRoute({ name: 'login' })
      })
      .finally(() => setLoginBusy(false))
  }, [auth, loadDashboard, route.name])

  useEffect(() => {
    if (!authenticated || route.name === 'callback') return
    void loadDashboard()
  }, [authenticated, loadDashboard, route.name])

  useEffect(() => {
    if (!authenticated) return
    const onOnline = () => {
      void api.syncPendingAttempts()
    }
    window.addEventListener('online', onOnline)
    return () => window.removeEventListener('online', onOnline)
  }, [api, authenticated])

  useEffect(() => {
    if (route.name !== 'course') {
      if (route.name !== 'play') setCourse(null)
      return
    }
    let cancelled = false
    setLoading(true)
    void api.course(route.courseId, route.groupId)
      .then((detail) => {
        if (!cancelled) setCourse(detail)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setBootError(cause instanceof Error ? cause.message : 'Не удалось открыть курс')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, route])

  const nextLesson = useMemo(() => {
    if (!course || !session) return null
    const lessons = [...course.lessons].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    const index = lessons.findIndex((item) => item.lessonId === session.lessonId)
    return lessons.slice(index + 1).find((item) => item.publishedVersionId) ?? null
  }, [course, session])

  async function startLogin() {
    setLoginBusy(true)
    setLoginError(null)
    try {
      await auth.beginLogin()
    } catch (cause) {
      setLoginError(cause instanceof Error ? cause.message : 'Не удалось начать вход')
      setLoginBusy(false)
    }
  }

  function logout() {
    auth.signOut()
    setAuthenticated(false)
    setMe(null)
    setCourses([])
    setProgress(null)
    setCourse(null)
    setSession(null)
    setAttemptResult(null)
    setRoute({ name: 'login' })
  }

  function openCourse(item: CourseSummary) {
    if (!item.accessible) return
    navigate(`/courses/${item.courseId}?groupId=${encodeURIComponent(item.groupId)}`)
  }

  function playLesson(lesson: CourseLesson, mode: LessonMode) {
    if (!course || !lesson.publishedVersionId) return
    const next: PlaySession = {
      courseId: course.courseId,
      groupId: course.groupId,
      lessonId: lesson.lessonId,
      lessonVersionId: lesson.publishedVersionId,
      lessonTitle: lesson.title,
      mode,
      passScore: lesson.effectivePassScore,
    }
    setSession(next)
    setAttemptResult(null)
    setPlayKey((value) => value + 1)
    navigate(`/play?courseId=${encodeURIComponent(course.courseId)}&groupId=${encodeURIComponent(course.groupId)}&lessonId=${encodeURIComponent(lesson.lessonId)}`)
  }

  function backToCourse() {
    if (!session && route.name !== 'course') {
      navigate('/')
      return
    }
    const courseId = session?.courseId ?? (route.name === 'course' ? route.courseId : '')
    const groupId = session?.groupId ?? (route.name === 'course' ? route.groupId : '')
    setAttemptResult(null)
    setSession(null)
    if (courseId && groupId) navigate(`/courses/${courseId}?groupId=${encodeURIComponent(groupId)}`)
    else navigate('/')
  }

  if (route.name === 'callback' || (!authenticated && route.name !== 'login' && !auth.isAuthenticated())) {
    if (route.name === 'callback' || loginBusy) {
      return (
        <div className="portal login-screen">
          <p className="loading">Завершаем вход…</p>
        </div>
      )
    }
  }

  if (!authenticated) {
    return <LoginScreen error={loginError} busy={loginBusy} onLogin={() => void startLogin()} />
  }

  if (session && (route.name === 'play' || attemptResult)) {
    return (
      <LessonPlayView
        session={session}
        playKey={playKey}
        apiBaseUrl={api.apiBaseUrl}
        auth={auth}
        result={attemptResult}
        hasNext={Boolean(nextLesson)}
        player={player}
        onFinished={setAttemptResult}
        onRetry={() => {
          setAttemptResult(null)
          setPlayKey((value) => value + 1)
        }}
        onNext={() => {
          if (!nextLesson || !course) return
          playLesson(nextLesson, session.mode)
        }}
        onBack={backToCourse}
      />
    )
  }

  return (
    <div className="portal">
      <AppHeader me={me} progress={progress} onLogout={logout} />
      {bootError && <p className="error-banner page" role="alert">{bootError}</p>}
      {loading && !course && route.name === 'dashboard' && <p className="loading page">Загрузка курсов…</p>}
      {route.name === 'course' && course && (
        <CourseView course={course} onBack={() => navigate('/')} onPlay={playLesson} />
      )}
      {route.name === 'course' && !course && loading && <p className="loading page">Загрузка уроков…</p>}
      {(route.name === 'dashboard' || route.name === 'login') && (
        <Dashboard courses={courses} progress={progress} onOpenCourse={openCourse} />
      )}
    </div>
  )
}

function readRoute(): Route {
  const path = window.location.pathname
  const params = new URLSearchParams(window.location.search)
  if (path === '/callback') return { name: 'callback' }
  if (path === '/play') return { name: 'play' }
  const courseMatch = /^\/courses\/([^/]+)$/.exec(path)
  if (courseMatch) {
    return {
      name: 'course',
      courseId: decodeURIComponent(courseMatch[1] ?? ''),
      groupId: params.get('groupId') ?? '',
    }
  }
  return { name: 'dashboard' }
}
