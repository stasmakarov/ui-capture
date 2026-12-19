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
  groupId: string
  groupName: string
  courseId: string
  title: string
  description: string | null
  sortOrder: number | null
  accessible: boolean
  status: CourseStatus | string
  dueDate: string | null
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
}

export type CourseDetail = CourseSummary & {
  lessons: CourseLesson[]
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
  groupId: string
  lessonId: string
  lessonVersionId: string
  lessonTitle: string
  mode: LessonMode
  passScore: number
}
