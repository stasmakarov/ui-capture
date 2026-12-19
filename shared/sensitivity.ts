/** Курс: `null`/`undefined` — признак ещё не задан (старые курсы). */
export type CourseSensitivity = {
  containsSensitiveData?: boolean | null
}

export type LessonSensitivity = {
  meta: { containsSensitiveData?: boolean }
}

export type ExternalAiGateway = {
  kind: 'cloud' | 'corporate'
  allowedForSensitive: boolean
}

/**
 * Эффективный признак конфиденциальности урока.
 * Явный флаг урока важнее курса. Если ни урок, ни курс не задали значение —
 * считаем данные конфиденциальными.
 */
export function resolveEffectiveSensitivity(
  lesson: LessonSensitivity,
  course?: CourseSensitivity | null,
): boolean {
  if (typeof lesson.meta.containsSensitiveData === 'boolean') {
    return lesson.meta.containsSensitiveData
  }
  if (course && typeof course.containsSensitiveData === 'boolean') {
    return course.containsSensitiveData
  }
  return true
}

/** Облачный ИИ запрещён для конфиденциальных уроков. Корпоративный — только при явном allowedForSensitive. */
export function canUseExternalAi(sensitive: boolean, gateway: ExternalAiGateway): boolean {
  return !sensitive || (gateway.kind === 'corporate' && gateway.allowedForSensitive === true)
}
