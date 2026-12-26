package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FetchPlanBuilder;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.jmix.data.exception.UniqueConstraintViolationException;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.AttemptStatus;
import io.uitrainer.platform.entity.CompletionSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.RenderMode;
import io.uitrainer.platform.entity.StepResult;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import jakarta.persistence.PersistenceException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.SQLException;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class AttemptService {

    public static final int SYSTEM_DEFAULT_PASS_SCORE = 85;

    private static final String CLIENT_UNIQUE = "UQ_UIC_ATTEMPT_STUDENT_CLIENT";
    private static final String STEP_UNIQUE = "UQ_UIC_STEP_RESULT_ATTEMPT_STEP";

    private final DataManager dataManager;
    private final TimeSource timeSource;
    private final CurrentUserAccess access;
    private final GroupProgressService groupProgress;
    private final LessonProgressService lessonProgress;
    private final CourseRevisionService courseRevisions;
    private final SelfEnrollmentService selfEnrollments;

    public AttemptService(DataManager dataManager, TimeSource timeSource, CurrentUserAccess access,
                          GroupProgressService groupProgress, LessonProgressService lessonProgress,
                          CourseRevisionService courseRevisions, SelfEnrollmentService selfEnrollments) {
        this.dataManager = dataManager;
        this.timeSource = timeSource;
        this.access = access;
        this.groupProgress = groupProgress;
        this.lessonProgress = lessonProgress;
        this.courseRevisions = courseRevisions;
        this.selfEnrollments = selfEnrollments;
    }

    @Transactional
    public Attempt startAttempt(User student, UUID lessonVersionId, @Nullable UUID groupId,
                                AttemptMode mode, RenderMode renderMode, UUID clientId) {
        User owner = requireStudent(student);
        if (lessonVersionId == null || mode == null || renderMode == null || clientId == null) {
            throw new ValidationException("Не заданы версия урока, режим или clientId");
        }
        Attempt existing = findByClientId(owner, clientId);
        if (existing != null) {
            return existing;
        }
        LessonVersion version = loadVersion(lessonVersionId);
        Lesson lesson = version.getLesson();
        assertCanStart(owner, lesson, version, groupId);
        StudyGroup group = groupId == null ? null : loadGroup(groupId);

        Attempt attempt = dataManager.unconstrained().create(Attempt.class);
        attempt.setStudent(owner);
        attempt.setLesson(lesson);
        attempt.setLessonVersion(version);
        attempt.setGroup(group);
        attempt.setMode(mode);
        attempt.setRenderMode(renderMode);
        attempt.setStatus(AttemptStatus.IN_PROGRESS);
        attempt.setStartedAt(now());
        attempt.setPassed(false);
        attempt.setClientId(clientId);
        Attempt saved;
        try {
            saved = dataManager.unconstrained().save(attempt);
        } catch (DataIntegrityViolationException | PersistenceException | UniqueConstraintViolationException ex) {
            if (!isUniqueViolation(ex, CLIENT_UNIQUE)) {
                throw ex;
            }
            Attempt raced = findByClientId(owner, clientId);
            if (raced != null) {
                return raced;
            }
            throw ex;
        }
        ensureLegacyStart(owner, lesson);
        return reload(saved.getId());
    }

    @Transactional
    public List<StepResult> recordStepResults(User student, UUID attemptId, List<StepResultPayload> items) {
        User owner = requireStudent(student);
        Attempt attempt = loadOwnedAttempt(owner, attemptId);
        if (attempt.getStatus() != AttemptStatus.IN_PROGRESS) {
            throw new ConflictException("Попытка уже завершена");
        }
        if (items == null || items.isEmpty()) {
            return loadSteps(attempt.getId());
        }
        Map<String, StepResult> existing = new HashMap<>();
        for (StepResult row : loadSteps(attempt.getId())) {
            existing.put(row.getStepId(), row);
        }
        SaveContext save = new SaveContext();
        for (StepResultPayload item : items) {
            validatePayload(item);
            StepResult row = existing.get(item.stepId());
            if (row == null) {
                row = dataManager.unconstrained().create(StepResult.class);
                row.setAttempt(attempt);
                row.setStepId(item.stepId());
                existing.put(item.stepId(), row);
            }
            applyPayload(row, item);
            save.saving(row);
        }
        try {
            dataManager.unconstrained().save(save);
        } catch (DataIntegrityViolationException | PersistenceException | UniqueConstraintViolationException ex) {
            if (!isUniqueViolation(ex, STEP_UNIQUE)) {
                throw ex;
            }
            retryUpsert(attempt, items);
        }
        return loadSteps(attempt.getId());
    }

    @Transactional
    public Attempt finishAttempt(User student, UUID attemptId, @Nullable Long durationMs) {
        User owner = requireStudent(student);
        Attempt attempt = loadOwnedAttempt(owner, attemptId);
        if (attempt.getStatus() == AttemptStatus.FINISHED) {
            return attempt;
        }
        if (attempt.getStatus() != AttemptStatus.IN_PROGRESS) {
            throw new ConflictException("Попытка недоступна для завершения");
        }
        if (durationMs != null && durationMs < 0) {
            throw new ValidationException("Длительность не может быть отрицательной");
        }
        List<StepResult> steps = loadSteps(attempt.getId());
        int firstTryCorrect = 0;
        int mistakes = 0;
        for (StepResult step : steps) {
            if (Boolean.TRUE.equals(step.getFirstTry())) {
                firstTryCorrect++;
            }
            mistakes += nvl(step.getWrongCount());
        }
        int versionSteps = attempt.getLessonVersion().getStepCount() == null
                ? 0 : attempt.getLessonVersion().getStepCount();
        int stepCount = versionSteps > 0 ? versionSteps : steps.size();
        int score = weightedScore(steps, stepCount, firstTryCorrect);
        int passScore = resolvePassScore(attempt);
        boolean passed = attempt.getMode() == AttemptMode.TEST && score >= passScore;

        OffsetDateTime finishedAt = now();
        attempt.setFinishedAt(finishedAt);
        attempt.setDurationMs(durationMs != null ? durationMs : durationBetween(attempt.getStartedAt(), finishedAt));
        attempt.setFirstTryCorrect(firstTryCorrect);
        attempt.setMistakes(mistakes);
        attempt.setStepCount(stepCount);
        attempt.setScore(score);
        attempt.setPassScoreApplied(passScore);
        attempt.setPassed(passed);
        attempt.setStatus(AttemptStatus.FINISHED);
        Attempt saved = dataManager.unconstrained().save(attempt);
        if (passed) {
            completeLesson(owner, saved);
        }
        return reload(saved.getId());
    }

    public Attempt findByClientId(User student, UUID clientId) {
        return dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id = :s and a.clientId = :c")
                .parameter("s", student.getId())
                .parameter("c", clientId)
                .fetchPlan(this::attemptPlan)
                .optional()
                .orElse(null);
    }

    private void completeLesson(User student, Attempt attempt) {
        Lesson lesson = attempt.getLesson();
        LessonCompletion completion = dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id = :s and c.lesson.id = :l")
                .parameter("s", student.getId())
                .parameter("l", lesson.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("attempt", FetchPlan.INSTANCE_NAME)
                        .add("lessonVersion", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
        if (completion == null) {
            completion = dataManager.unconstrained().create(LessonCompletion.class);
            completion.setStudent(student);
            completion.setLesson(lesson);
            completion.setLessonVersion(attempt.getLessonVersion());
            completion.setAttempt(attempt);
            completion.setSource(CompletionSource.ATTEMPT);
            completion.setScore(attempt.getScore());
            completion.setCompletedAt(attempt.getFinishedAt());
            dataManager.unconstrained().save(completion);
        } else if (completion.getLessonVersion() == null
                || !attempt.getLessonVersion().getId().equals(completion.getLessonVersion().getId())) {
            completion.setLessonVersion(attempt.getLessonVersion());
            completion.setAttempt(attempt);
            completion.setSource(CompletionSource.ATTEMPT);
            completion.setScore(attempt.getScore());
            completion.setCompletedAt(attempt.getFinishedAt());
            completion.setCreditedFromVersion(null);
            dataManager.unconstrained().save(completion);
        } else if (betterScore(attempt.getScore(), completion.getScore())) {
            completion.setScore(attempt.getScore());
            completion.setAttempt(attempt);
            completion.setLessonVersion(attempt.getLessonVersion());
            dataManager.unconstrained().save(completion);
        }
        LessonAttempt legacy = lessonProgress.findAttempt(student, lesson);
        if (legacy == null) {
            ensureLegacyStart(student, lesson);
            legacy = lessonProgress.findAttempt(student, lesson);
        }
        if (legacy != null && legacy.getCompletedAt() == null) {
            legacy.setCompletedAt(attempt.getFinishedAt());
            dataManager.unconstrained().save(legacy);
        }
        Course course = lesson.getCourse();
        if (course != null) {
            groupProgress.recalculateForStudentAndCourse(student, course);
        }
    }

    private void ensureLegacyStart(User student, Lesson lesson) {
        if (lessonProgress.findAttempt(student, lesson) != null) {
            return;
        }
        LessonVersion published = lesson.getPublishedVersion();
        if (published == null) {
            Lesson loaded = dataManager.unconstrained().load(Lesson.class)
                    .id(lesson.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                    .one();
            published = loaded.getPublishedVersion();
            lesson = loaded;
        }
        if (published == null) {
            return;
        }
        LessonAttempt legacy = dataManager.unconstrained().create(LessonAttempt.class);
        legacy.setStudent(student);
        legacy.setLesson(lesson);
        legacy.setLessonVersion(published);
        legacy.setStartedAt(now());
        try {
            dataManager.unconstrained().save(legacy);
        } catch (DataIntegrityViolationException | PersistenceException | UniqueConstraintViolationException ex) {
            if (lessonProgress.findAttempt(student, lesson) == null) {
                throw ex;
            }
        }
        if (lesson.getCourse() != null) {
            groupProgress.recalculateForStudentAndCourse(student, lesson.getCourse());
        }
    }

    private void retryUpsert(Attempt attempt, List<StepResultPayload> items) {
        Map<String, StepResult> existing = new HashMap<>();
        for (StepResult row : loadSteps(attempt.getId())) {
            existing.put(row.getStepId(), row);
        }
        SaveContext save = new SaveContext();
        for (StepResultPayload item : items) {
            StepResult row = existing.get(item.stepId());
            if (row == null) {
                row = dataManager.unconstrained().create(StepResult.class);
                row.setAttempt(attempt);
                row.setStepId(item.stepId());
            }
            applyPayload(row, item);
            save.saving(row);
        }
        dataManager.unconstrained().save(save);
    }

    private void applyPayload(StepResult row, StepResultPayload item) {
        row.setStepIndex(item.stepIndex());
        row.setCorrect(item.correct());
        row.setFirstTry(item.firstTry());
        row.setWrongCount(nvl(item.wrongCount()));
        row.setWrongTargetCount(nvl(item.wrongTargetCount()));
        row.setWrongValueCount(nvl(item.wrongValueCount()));
        row.setHintShown(Boolean.TRUE.equals(item.hintShown()));
        row.setTimeMs(item.timeMs() == null ? 0L : item.timeMs());
        row.setCompletedAt(item.completedAt() == null ? now() : item.completedAt());
        row.setWeight(item.weight());
    }

    private void validatePayload(StepResultPayload item) {
        if (item == null || item.stepId() == null || item.stepId().isBlank()) {
            throw new ValidationException("Не задан идентификатор шага");
        }
        if (item.stepId().length() > 128) {
            throw new ValidationException("Идентификатор шага слишком длинный");
        }
        requireNonNegative(item.stepIndex(), "Индекс шага");
        requireNonNegative(item.wrongCount(), "Число ошибок");
        requireNonNegative(item.wrongTargetCount(), "Число ошибок цели");
        requireNonNegative(item.wrongValueCount(), "Число ошибок значения");
        if (item.timeMs() != null && item.timeMs() < 0) {
            throw new ValidationException("Время шага не может быть отрицательным");
        }
        if (item.weight() != null && item.weight() < 0) {
            throw new ValidationException("Вес шага не может быть отрицательным");
        }
    }

    /**
     * Если ни у одного шага нет веса, сохраняется прежняя формула
     * {@code round(100 * firstTryCorrect / stepCount)}. Иначе
     * {@code round(100 * sum(passedWeight) / sum(totalWeight))}, пустой вес = 1.
     */
    static int weightedScore(List<StepResult> steps, int stepCount, int firstTryCorrect) {
        boolean weighted = false;
        for (StepResult step : steps) {
            if (step.getWeight() != null) {
                weighted = true;
                break;
            }
        }
        if (!weighted) {
            return stepCount == 0 ? 100 : (int) Math.round(100.0 * firstTryCorrect / stepCount);
        }
        double passedWeight = 0;
        double totalWeight = 0;
        for (StepResult step : steps) {
            double weight = step.getWeight() == null ? 1.0 : step.getWeight();
            totalWeight += weight;
            if (Boolean.TRUE.equals(step.getFirstTry())) {
                passedWeight += weight;
            }
        }
        int missing = Math.max(0, stepCount - steps.size());
        totalWeight += missing;
        if (totalWeight <= 0) {
            return 100;
        }
        return (int) Math.round(100.0 * passedWeight / totalWeight);
    }

    private void requireNonNegative(@Nullable Integer value, String label) {
        if (value != null && value < 0) {
            throw new ValidationException(label + " не может быть отрицательным");
        }
    }

    private int resolvePassScore(Attempt attempt) {
        if (attempt.getGroup() != null && attempt.getLesson().getCourse() != null) {
            GroupCourse line = dataManager.unconstrained().load(GroupCourse.class)
                    .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                    .parameter("g", attempt.getGroup().getId())
                    .parameter("c", attempt.getLesson().getCourse().getId())
                    .optional()
                    .orElse(null);
            if (line != null && line.getPassScoreOverride() != null) {
                return line.getPassScoreOverride();
            }
            if (line != null) {
                CourseRevisionService.EffectiveLesson effective =
                        courseRevisions.findEffectiveLesson(line, attempt.getLesson().getId());
                if (effective != null) {
                    return courseRevisions.effectivePassScore(line, effective);
                }
            }
        }
        Integer lessonDefault = attempt.getLessonVersion().getDefaultPassScore();
        if (lessonDefault != null) {
            return lessonDefault;
        }
        return SYSTEM_DEFAULT_PASS_SCORE;
    }

    private void assertCanStart(User student, Lesson lesson, LessonVersion version, @Nullable UUID groupId) {
        boolean pinned = courseRevisions.isVersionReadableForStudent(student.getId(), version);
        if (!pinned && lesson.getStatus() == LessonStatus.PUBLISHED) {
            LessonVersion published = lesson.getPublishedVersion();
            pinned = published != null && published.getId().equals(version.getId());
        }
        if (!pinned) {
            LessonAttempt legacy = lessonProgress.findAttempt(student, lesson);
            pinned = legacy != null && legacy.getLessonVersion() != null
                    && version.getId().equals(legacy.getLessonVersion().getId());
        }
        if (!pinned) {
            throw new ConflictException("Версия урока недоступна");
        }
        if (!groupProgress.canStudentOpenLesson(student, lesson)) {
            throw new AccessException("Курс пока закрыт");
        }
        if (groupId != null) {
            assertGroupAccess(student, lesson, groupId);
        } else if (lesson.getCourse() != null && selfEnrollments.canAccessOpenCourse(student, lesson.getCourse())) {
            return;
        } else {
            assertAvailableFrom(student, lesson, null);
        }
    }

    private void assertAvailableFrom(User student, Lesson lesson, @Nullable UUID groupId) {
        if (lesson.getCourse() == null) {
            return;
        }
        OffsetDateTime now = now();
        if (groupId != null) {
            GroupCourse line = dataManager.unconstrained().load(GroupCourse.class)
                    .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                    .parameter("g", groupId)
                    .parameter("c", lesson.getCourse().getId())
                    .optional()
                    .orElse(null);
            if (CourseAvailability.isUpcoming(line, now)) {
                throw new AccessException(CourseAvailability.opensMessage(line.getAvailableFrom()));
            }
            return;
        }
        List<GroupCourse> lines = dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc, uic_GroupMember m "
                        + "where gc.group = m.group and m.student.id = :s and gc.course.id = :c")
                .parameter("s", student.getId())
                .parameter("c", lesson.getCourse().getId())
                .list();
        OffsetDateTime soonest = null;
        boolean anyOpen = false;
        for (GroupCourse line : lines) {
            if (!CourseAvailability.isUpcoming(line, now)) {
                anyOpen = true;
                break;
            }
            if (soonest == null || line.getAvailableFrom().isBefore(soonest)) {
                soonest = line.getAvailableFrom();
            }
        }
        if (!anyOpen && soonest != null) {
            throw new AccessException(CourseAvailability.opensMessage(soonest));
        }
    }

    private void assertGroupAccess(User student, Lesson lesson, UUID groupId) {
        StudyGroup group = loadGroup(groupId);
        if (group.getStatus() != GroupStatus.ACTIVE) {
            throw new AccessException("Группа недоступна");
        }
        Long member = dataManager.unconstrained().loadValue(
                        "select count(m) from uic_GroupMember m where m.group.id = :g and m.student.id = :s",
                        Long.class)
                .parameter("g", groupId)
                .parameter("s", student.getId())
                .one();
        if (member == null || member == 0) {
            throw new AccessException("Студент не состоит в группе");
        }
        if (lesson.getCourse() == null || !groupProgress.isCourseAccessible(group, student, lesson.getCourse())) {
            throw new AccessException("Курс пока закрыт");
        }
        assertAvailableFrom(student, lesson, groupId);
    }

    private User requireStudent(User student) {
        if (student == null || student.getId() == null) {
            throw new ValidationException("Не задан студент");
        }
        User loaded = dataManager.unconstrained().load(User.class).id(student.getId()).one();
        if (!access.isAdmin() && !loaded.getUsername().equals(access.username())) {
            throw new AccessException("Можно работать только со своими попытками");
        }
        if (!access.isStudent() && !access.isAdmin()) {
            throw new AccessException("Пройти урок может только ученик");
        }
        return loaded;
    }

    private Attempt loadOwnedAttempt(User student, UUID attemptId) {
        if (attemptId == null) {
            throw new ValidationException("Не задана попытка");
        }
        Attempt attempt = dataManager.unconstrained().load(Attempt.class)
                .id(attemptId)
                .fetchPlan(this::attemptPlan)
                .optional()
                .orElseThrow(() -> new AccessException("Попытка не найдена"));
        if (!attempt.getStudent().getId().equals(student.getId())) {
            throw new AccessException("Можно работать только со своими попытками");
        }
        return attempt;
    }

    private Attempt reload(UUID id) {
        return dataManager.unconstrained().load(Attempt.class)
                .id(id)
                .fetchPlan(this::attemptPlan)
                .one();
    }

    private LessonVersion loadVersion(UUID lessonVersionId) {
        return dataManager.unconstrained().load(LessonVersion.class)
                .id(lessonVersionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE)
                                .add("course", FetchPlan.BASE)
                                .add("publishedVersion", FetchPlan.BASE)))
                .optional()
                .orElseThrow(() -> new ConflictException("Версия урока не найдена"));
    }

    private StudyGroup loadGroup(UUID groupId) {
        return dataManager.unconstrained().load(StudyGroup.class)
                .id(groupId)
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElseThrow(() -> new AccessException("Группа не найдена"));
    }

    private List<StepResult> loadSteps(UUID attemptId) {
        return dataManager.unconstrained().load(StepResult.class)
                .query("select r from uic_StepResult r where r.attempt.id = :a order by r.stepIndex, r.stepId")
                .parameter("a", attemptId)
                .fetchPlan(FetchPlan.BASE)
                .list();
    }

    private void attemptPlan(FetchPlanBuilder fp) {
        fp.addFetchPlan(FetchPlan.BASE)
                .add("student", FetchPlan.INSTANCE_NAME)
                .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE))
                .add("lessonVersion", FetchPlan.BASE)
                .add("group", FetchPlan.INSTANCE_NAME);
    }

    private boolean betterScore(@Nullable Integer next, @Nullable Integer current) {
        if (next == null) {
            return false;
        }
        return current == null || next > current;
    }

    private int nvl(@Nullable Integer value) {
        return value == null ? 0 : value;
    }

    private long durationBetween(OffsetDateTime startedAt, OffsetDateTime finishedAt) {
        if (startedAt == null || finishedAt == null) {
            return 0L;
        }
        return Math.max(0L, Duration.between(startedAt, finishedAt).toMillis());
    }

    private OffsetDateTime now() {
        return timeSource.now().toOffsetDateTime();
    }

    private boolean isUniqueViolation(Throwable ex, String constraint) {
        while (ex != null) {
            if (ex instanceof SQLException sql && "23505".equals(sql.getSQLState())) {
                return true;
            }
            String message = ex.getMessage();
            if (message != null && message.toUpperCase().contains(constraint)) {
                return true;
            }
            ex = ex.getCause();
        }
        return false;
    }
}
