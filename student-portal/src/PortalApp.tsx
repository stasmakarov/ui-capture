import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AuthClient } from './auth.ts'
import { getAuth } from './auth.ts'
import type { PortalApi } from './api.ts'
import { getApi } from './api.ts'
import { AppHeader } from './AppHeader.tsx'
import { CourseView } from './CourseView.tsx'
import { Dashboard } from './Dashboard.tsx'
import { FreeCatalog } from './FreeCatalog.tsx'
import { FreeCourseView } from './FreeCourseView.tsx'
import { JoinInviteView } from './JoinInviteView.tsx'
import { clearPendingInvite, readPendingInvite, rememberPendingInvite } from './inviteCode.ts'
import { LessonPlayView, type PlayerComponent } from './LessonPlayView.tsx'
import { PreviewPlayView } from './PreviewPlayView.tsx'
import { LoginScreen } from './LoginScreen.tsx'
import { RegisterForm, type RegisterPayload } from './RegisterForm.tsx'
import { PublicLessonSource } from './publicLessonSource.ts'
import { isUpcoming } from './format.ts'
import type {
  AttemptFinishResult,
  CourseDetail,
  CourseLesson,
  CourseMaterial,
  CourseSummary,
  InvitePreview,
  LessonMode,
  Me,
  PlaySession,
  ProgressSummary,
  PublicCourseDetail,
  PublicCourseLesson,
  PublicCourseSummary,
} from './types.ts'

export type PortalAppProps = {
  auth?: AuthClient
  api?: PortalApi
  player?: PlayerComponent
  previewFetch?: typeof fetch
}

type Route =
  | { name: 'login' }
  | { name: 'register'; courseId?: string; inviteCode?: string }
  | { name: 'join'; code: string }
  | { name: 'callback' }
  | { name: 'dashboard' }
  | { name: 'course'; courseId: string; groupId: string }
  | { name: 'play' }
  | { name: 'free' }
  | { name: 'free-course'; courseId: string }
  | { name: 'free-lesson'; lessonId: string; mode: LessonMode }
  | { name: 'preview'; token: string }

export function PortalApp({ auth = getAuth(), api = getApi(), player, previewFetch }: PortalAppProps) {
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
  const [publicCourses, setPublicCourses] = useState<PublicCourseSummary[]>([])
  const [publicCourse, setPublicCourse] = useState<PublicCourseDetail | null>(null)
  const [publicError, setPublicError] = useState<string | null>(null)
  const [enrollBusyId, setEnrollBusyId] = useState<string | null>(null)
  const [registerBusy, setRegisterBusy] = useState(false)
  const [registerError, setRegisterError] = useState<string | null>(null)
  const [registerSuccess, setRegisterSuccess] = useState<string | null>(null)
  const [invitePreview, setInvitePreview] = useState<InvitePreview | null>(null)
  const [inviteError, setInviteError] = useState<string | null>(null)
  const [inviteLoading, setInviteLoading] = useState(false)
  const [joinBusy, setJoinBusy] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [joinSuccess, setJoinSuccess] = useState<string | null>(null)
  const callbackStarted = useRef(false)
  const pendingJoinStarted = useRef(false)
  const autoJoinAfterAuth = useRef(false)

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
        const pending = readPendingInvite()
        if (pending) {
          autoJoinAfterAuth.current = true
          window.history.replaceState({}, '', `/join/${encodeURIComponent(pending)}`)
          setRoute({ name: 'join', code: pending })
        } else {
          setRoute({ name: 'dashboard' })
        }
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
    if (!authenticated || route.name === 'callback' || route.name === 'preview' || isFreeRoute(route) || route.name === 'register') return
    void loadDashboard()
  }, [authenticated, loadDashboard, route])

  useEffect(() => {
    if (route.name !== 'join') {
      setInvitePreview(null)
      setInviteError(null)
      return
    }
    rememberPendingInvite(route.code)
    let cancelled = false
    setInviteLoading(true)
    setInviteError(null)
    void api.publicInvite(route.code)
      .then((preview) => {
        if (!cancelled) setInvitePreview(preview)
      })
      .catch((cause: unknown) => {
        if (!cancelled) setInviteError(cause instanceof Error ? cause.message : 'Не удалось проверить приглашение')
      })
      .finally(() => {
        if (!cancelled) setInviteLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [api, route])

  useEffect(() => {
    if (!authenticated || route.name !== 'join' || pendingJoinStarted.current || !autoJoinAfterAuth.current) return
    if (!invitePreview?.valid) return
    pendingJoinStarted.current = true
    autoJoinAfterAuth.current = false
    void redeemInvite(route.code, true)
  }, [authenticated, invitePreview, route])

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

  useEffect(() => {
    if (route.name !== 'free' && route.name !== 'free-course' && route.name !== 'free-lesson') {
      return
    }
    let cancelled = false
    setPublicError(null)
    setLoading(true)
    const load = async () => {
      if (route.name === 'free') {
        const list = await api.publicCourses()
        if (!cancelled) setPublicCourses(list)
        return
      }
      if (route.name === 'free-course') {
        const detail = await api.publicCourse(route.courseId)
        if (!cancelled) setPublicCourse(detail)
        return
      }
      const lesson = await api.publicLesson(route.lessonId)
      if (cancelled) return
      const next: PlaySession = {
        courseId: '',
        groupId: '',
        lessonId: lesson.lessonId,
        lessonVersionId: lesson.publishedVersionId ?? lesson.lessonId,
        lessonTitle: lesson.title,
        mode: route.mode,
        passScore: lesson.effectivePassScore,
        publicAccess: true,
      }
      setSession(next)
      setAttemptResult(null)
    }
    void load()
      .catch((cause: unknown) => {
        if (!cancelled) setPublicError(cause instanceof Error ? cause.message : 'Не удалось открыть открытый курс')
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

  const publicSource = useMemo(() => {
    if (!session?.publicAccess) return undefined
    return new PublicLessonSource(api, session.lessonId)
  }, [api, session])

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

  function coursePath(courseId: string, groupId?: string | null) {
    if (groupId) return `/courses/${courseId}?groupId=${encodeURIComponent(groupId)}`
    return `/courses/${courseId}`
  }

  function openCourse(item: CourseSummary) {
    if (!item.accessible) return
    navigate(coursePath(item.courseId, item.groupId))
  }

  async function enrollOnCourse(courseId: string) {
    if (!authenticated) {
      setRegisterError(null)
      setRegisterSuccess(null)
      navigate(courseId ? `/register?courseId=${encodeURIComponent(courseId)}` : '/register')
      return
    }
    setEnrollBusyId(courseId)
    setPublicError(null)
    setBootError(null)
    try {
      await api.selfEnroll(courseId)
      navigate(coursePath(courseId, null))
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Не удалось записаться на курс'
      if (isFreeRoute(route)) setPublicError(message)
      else setBootError(message)
    } finally {
      setEnrollBusyId(null)
    }
  }

  async function submitRegister(payload: RegisterPayload) {
    setRegisterBusy(true)
    setRegisterError(null)
    try {
      await api.register(payload)
      if (payload.inviteCode) rememberPendingInvite(payload.inviteCode)
      setRegisterSuccess(payload.inviteCode
        ? 'Регистрация прошла успешно. Войдите в аккаунт — вы уже вступили в группу.'
        : payload.courseId
          ? 'Регистрация прошла успешно. Войдите в аккаунт — запись на курс уже сохранена.'
          : 'Регистрация прошла успешно. Войдите в аккаунт, чтобы начать обучение.')
    } catch (cause) {
      setRegisterError(cause instanceof Error ? cause.message : 'Не удалось зарегистрироваться')
    } finally {
      setRegisterBusy(false)
    }
  }

  function playLesson(lesson: CourseLesson, mode: LessonMode) {
    if (!course || !lesson.publishedVersionId || isUpcoming(course.availableFrom)) return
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
    const groupQuery = course.groupId ? `&groupId=${encodeURIComponent(course.groupId)}` : ''
    navigate(`/play?courseId=${encodeURIComponent(course.courseId)}${groupQuery}&lessonId=${encodeURIComponent(lesson.lessonId)}`)
  }

  function playPublicLesson(lesson: PublicCourseLesson, mode: LessonMode) {
    if (!publicCourse || !lesson.publishedVersionId) return
    navigate(`/free/lessons/${encodeURIComponent(lesson.lessonId)}?mode=${mode}&courseId=${encodeURIComponent(publicCourse.courseId)}`)
  }

  async function redeemInvite(code: string, silent: boolean) {
    setJoinBusy(true)
    setJoinError(null)
    setJoinSuccess(null)
    setBootError(null)
    try {
      const joined = await api.joinInvite(code)
      clearPendingInvite()
      pendingJoinStarted.current = false
      await loadDashboard()
      setJoinSuccess(joined.alreadyMember
        ? `Вы уже состоите в группе «${joined.groupName}».`
        : `Вы вступили в группу «${joined.groupName}».`)
      navigate('/')
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Не удалось вступить в группу'
      setJoinError(message)
      if (!silent) setBootError(message)
    } finally {
      setJoinBusy(false)
    }
  }

  async function downloadMaterial(material: CourseMaterial, authenticatedDownload: boolean) {
    if (material.type === 'LINK' && material.externalUrl) {
      window.open(material.externalUrl, '_blank', 'noopener,noreferrer')
      return
    }
    if (!material.downloadUrl) return
    try {
      const blob = await api.downloadMaterial(material.downloadUrl, authenticatedDownload)
      const objectUrl = URL.createObjectURL(blob)
      const mime = (material.contentType || blob.type || '').toLowerCase()
      const openInline = mime.includes('pdf') || mime.includes('image/png') || mime.includes('image/jpeg') || mime.includes('image/webp')
      if (openInline) {
        window.open(objectUrl, '_blank', 'noopener,noreferrer')
      } else {
        const link = document.createElement('a')
        link.href = objectUrl
        link.download = material.fileName || material.title || 'material'
        document.body.append(link)
        link.click()
        link.remove()
      }
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000)
    } catch (cause) {
      setBootError(cause instanceof Error ? cause.message : 'Не удалось скачать материал')
    }
  }

  function backToCourse() {
    if (session?.publicAccess) {
      const params = new URLSearchParams(window.location.search)
      const courseId = params.get('courseId') || publicCourse?.courseId
      setAttemptResult(null)
      setSession(null)
      if (courseId) navigate(`/free/courses/${encodeURIComponent(courseId)}`)
      else navigate('/free')
      return
    }
    if (!session && route.name !== 'course') {
      navigate('/')
      return
    }
    const courseId = session?.courseId ?? (route.name === 'course' ? route.courseId : '')
    const groupId = session?.groupId ?? (route.name === 'course' ? route.groupId : '')
    setAttemptResult(null)
    setSession(null)
    if (courseId) navigate(coursePath(courseId, groupId))
    else navigate('/')
  }

  if (route.name === 'preview') {
    return <PreviewPlayView token={route.token} apiBaseUrl={api.apiBaseUrl} player={player} fetchImpl={previewFetch} />
  }

  if (isFreeRoute(route)) {
    if (session?.publicAccess && (route.name === 'free-lesson' || attemptResult)) {
      return (
        <LessonPlayView
          session={session}
          playKey={playKey}
          apiBaseUrl={api.apiBaseUrl}
          auth={auth}
          result={attemptResult}
          hasNext={false}
          player={player}
          source={publicSource}
          recordAttempt={false}
          onFinished={setAttemptResult}
          onRetry={() => {
            setAttemptResult(null)
            setPlayKey((value) => value + 1)
          }}
          onNext={() => undefined}
          onBack={backToCourse}
        />
      )
    }
    if (route.name === 'free-course' && publicCourse) {
      return (
        <FreeCourseView
          course={publicCourse}
          enrollBusy={enrollBusyId === publicCourse.courseId}
          me={authenticated ? me : null}
          onBack={() => navigate('/free')}
          onPlay={playPublicLesson}
          onEnroll={() => void enrollOnCourse(publicCourse.courseId)}
          onLogin={() => {
            if (authenticated) navigate('/')
            else navigate('/')
          }}
          onLogout={authenticated ? logout : undefined}
          onOpenCourses={() => navigate(authenticated ? '/' : '/')}
          onDownloadMaterial={(material) => void downloadMaterial(material, false)}
        />
      )
    }
    if (route.name === 'free') {
      return (
        <FreeCatalog
          courses={publicCourses}
          loading={loading}
          error={publicError}
          enrollBusyId={enrollBusyId}
          me={authenticated ? me : null}
          onOpenCourse={(item) => navigate(`/free/courses/${encodeURIComponent(item.courseId)}`)}
          onEnroll={(item) => void enrollOnCourse(item.courseId)}
          onLogin={() => {
            if (authenticated) navigate('/')
            else navigate('/')
          }}
          onLogout={authenticated ? logout : undefined}
          onOpenCourses={() => navigate('/')}
        />
      )
    }
    return (
      <div className="portal login-screen">
        {publicError && <p className="error-banner" role="alert">{publicError}</p>}
        {loading && <p className="loading">Загрузка…</p>}
      </div>
    )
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

  if (route.name === 'register' && !authenticated) {
    const courseId = route.courseId
    const inviteCode = route.inviteCode
    const title = publicCourse && publicCourse.courseId === courseId ? publicCourse.title : undefined
    return (
      <RegisterForm
        courseId={courseId}
        courseTitle={title}
        inviteCode={inviteCode}
        groupName={invitePreview?.groupName}
        busy={registerBusy}
        error={registerError}
        success={registerSuccess}
        onSubmit={(payload) => void submitRegister(payload)}
        onLogin={() => {
          if (inviteCode) rememberPendingInvite(inviteCode)
          void startLogin()
        }}
        onCancel={() => navigate(inviteCode
          ? `/join/${encodeURIComponent(inviteCode)}`
          : courseId ? `/free/courses/${encodeURIComponent(courseId)}` : '/')}
        onOpenFree={() => navigate('/free')}
      />
    )
  }

  if (route.name === 'join') {
    return (
      <JoinInviteView
        code={route.code}
        preview={invitePreview}
        loading={inviteLoading}
        error={inviteError || joinError}
        authenticated={authenticated}
        joinBusy={joinBusy}
        onJoin={() => void redeemInvite(route.code, false)}
        onLogin={() => {
          rememberPendingInvite(route.code)
          void startLogin()
        }}
        onRegister={() => {
          rememberPendingInvite(route.code)
          setRegisterError(null)
          setRegisterSuccess(null)
          navigate(`/register?inviteCode=${encodeURIComponent(route.code)}`)
        }}
        onOpenCourses={() => navigate('/')}
      />
    )
  }

  if (!authenticated) {
    return (
      <LoginScreen
        error={loginError}
        busy={loginBusy}
        onLogin={() => void startLogin()}
        onOpenFree={() => navigate('/free')}
        onRegister={() => {
          setRegisterError(null)
          setRegisterSuccess(null)
          navigate('/register')
        }}
      />
    )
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
      <AppHeader
        me={me}
        section="courses"
        onLogout={logout}
        onOpenCourses={() => navigate('/')}
        onOpenFree={() => navigate('/free')}
      />
      {bootError && <p className="error-banner page" role="alert">{bootError}</p>}
      {loading && !course && route.name === 'dashboard' && <p className="loading page">Загрузка курсов…</p>}
      {route.name === 'course' && course && (
        <CourseView
          course={course}
          onBack={() => navigate('/')}
          onPlay={playLesson}
          onDownloadMaterial={(material) => void downloadMaterial(material, true)}
        />
      )}
      {route.name === 'course' && !course && loading && <p className="loading page">Загрузка уроков…</p>}
      {(route.name === 'dashboard' || route.name === 'login') && (
        <Dashboard
          courses={courses}
          progress={progress}
          onOpenCourse={openCourse}
          joinBusy={joinBusy}
          joinError={joinError}
          joinSuccess={joinSuccess}
          onJoinByCode={(code) => void redeemInvite(code, false)}
        />
      )}
    </div>
  )
}

function isFreeRoute(route: Route): boolean {
  return route.name === 'free' || route.name === 'free-course' || route.name === 'free-lesson'
}

function readRoute(): Route {
  const path = window.location.pathname
  const params = new URLSearchParams(window.location.search)
  if (path === '/callback') return { name: 'callback' }
  const previewMatch = /^\/preview\/([^/]+)$/.exec(path)
  if (previewMatch) {
    return { name: 'preview', token: decodeURIComponent(previewMatch[1] ?? '') }
  }
  if (path === '/play') return { name: 'play' }
  if (path === '/register' || path === '/register/') {
    const courseId = params.get('courseId') ?? undefined
    const inviteCode = params.get('inviteCode') ?? undefined
    if (courseId || inviteCode) return { name: 'register', courseId, inviteCode }
    return { name: 'register' }
  }
  const joinMatch = /^\/join\/([^/]+)$/.exec(path)
  if (joinMatch) {
    return { name: 'join', code: decodeURIComponent(joinMatch[1] ?? '') }
  }
  if (path === '/free' || path === '/free/') return { name: 'free' }
  const freeCourse = /^\/free\/courses\/([^/]+)$/.exec(path)
  if (freeCourse) {
    return { name: 'free-course', courseId: decodeURIComponent(freeCourse[1] ?? '') }
  }
  const freeLesson = /^\/free\/lessons\/([^/]+)$/.exec(path)
  if (freeLesson) {
    const mode = params.get('mode')
    return {
      name: 'free-lesson',
      lessonId: decodeURIComponent(freeLesson[1] ?? ''),
      mode: mode === 'show' || mode === 'try' || mode === 'test' ? mode : 'try',
    }
  }
  const courseMatch = /^\/courses\/([^/]+)$/.exec(path) ?? /^\/course\/([^/]+)$/.exec(path)
  if (courseMatch) {
    return {
      name: 'course',
      courseId: decodeURIComponent(courseMatch[1] ?? ''),
      groupId: params.get('groupId') ?? '',
    }
  }
  return { name: 'dashboard' }
}
