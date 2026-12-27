export type CourseStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE'

export type LessonMode = 'show' | 'try' | 'test'

export type Me = {
  id: string
  username: string
  fullName: string
  email: string | null
  roles: string[]
}

export type CourseSummary = {
  groupId: string | null
  groupName: string
  selfEnrolled?: boolean
  courseId: string
  title: string
  code?: string | null
  description: string | null
  sortOrder: number | null
  accessible: boolean
  status: CourseStatus | string
  dueDate: string | null
  availableFrom?: string | null
  completedLessons: number
  totalLessons: number
}

export type CourseLesson = {
  lessonId: string
  title: string
  sortOrder: number | null
  publishedVersionId: string | null
  stepCount: number | null
  effectivePassScore: number
  completed: boolean
  bestScore: number | null
  attemptCount: number
  lastAttemptAt: string | null
  availableFrom?: string | null
}

export type CourseMaterialType = 'FILE' | 'LINK'

export type CourseMaterial = {
  id: string
  type: CourseMaterialType | string
  title: string
  description: string | null
  fileName: string | null
  contentType: string | null
  fileSize: number | null
  downloadUrl: string | null
  externalUrl: string | null
}

export type CourseDetail = CourseSummary & {
  lessons: CourseLesson[]
  materials?: CourseMaterial[]
  courseRevisionId?: string | null
  courseRevisionNumber?: number | null
}

export type RecentAttempt = {
  attemptId?: string
  lessonId?: string | null
  status?: string | null
  mode?: string | null
  score?: number | null
  passed?: boolean | null
}

export type ProgressSummary = {
  totalCourses: number
  completedCourses: number
  overdueCourses: number
  inProgressCourses: number
  completedLessons: number
  totalAttempts: number
  recentAttempts: RecentAttempt[]
}

export type AttemptFinishResult = {
  attemptId?: string
  status?: string
  mode?: string
  score: number | null
  passScoreApplied: number | null
  passed: boolean | null
  mistakes: number | null
  firstTryCorrect: number | null
  stepCount: number | null
  finishedAt: string | null
}

export type PlaySession = {
  courseId: string
  groupId: string | null
  lessonId: string
  lessonVersionId: string
  lessonTitle: string
  mode: LessonMode
  passScore: number
  publicAccess?: boolean
}

export type PublicCourseSummary = {
  courseId: string
  title: string
  description: string | null
  code: string
  totalLessons: number
}

export type PublicCourseLesson = {
  lessonId: string
  title: string
  sortOrder: number | null
  publishedVersionId: string | null
  stepCount: number | null
  effectivePassScore: number
}

export type PublicCourseDetail = PublicCourseSummary & {
  lessons: PublicCourseLesson[]
  materials?: CourseMaterial[]
}

export type InvitePreview = {
  code: string | null
  valid: boolean
  reason: string | null
  message: string | null
  groupName?: string
  courseCount?: number
  courseNames?: string[]
}

export type InviteJoinResult = {
  groupId: string
  groupName: string
  status: string | null
  joined: boolean
  created: boolean
  alreadyMember: boolean
  courseCount: number
  courses: { courseId: string; title: string }[]
}

export type PublicLessonPayload = PublicCourseLesson & {
  content: unknown
  manifest: unknown
  assetToken: { uid: string; exp: number; sig: string; query: string }
  assets: { path: string; url: string }[]
}
