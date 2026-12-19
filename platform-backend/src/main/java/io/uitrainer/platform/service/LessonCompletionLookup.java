package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Зачёт урока для текущей версии: строка {@code LessonCompletion} или устаревшее
 * {@code LessonAttempt} засчитываются только если версия совпадает с закреплённой в ревизии группы.
 */
@Service
public class LessonCompletionLookup {

    private final DataManager dataManager;

    public LessonCompletionLookup(DataManager dataManager) {
        this.dataManager = dataManager;
    }

    public boolean isCompletedForVersion(UUID studentId, UUID lessonId, @Nullable UUID versionId) {
        if (studentId == null || lessonId == null || versionId == null) {
            return false;
        }
        LessonCompletion completion = findCompletion(studentId, lessonId);
        if (matchesVersion(completion, versionId)) {
            return true;
        }
        LessonAttempt legacy = findLegacy(studentId, lessonId);
        return legacy != null && legacy.getCompletedAt() != null
                && legacy.getLessonVersion() != null
                && versionId.equals(legacy.getLessonVersion().getId());
    }

    @Nullable
    public LessonCompletion findCompletion(UUID studentId, UUID lessonId) {
        return dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id = :s and c.lesson.id = :l")
                .parameter("s", studentId)
                .parameter("l", lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lessonVersion", FetchPlan.INSTANCE_NAME)
                        .add("creditedFromVersion", FetchPlan.INSTANCE_NAME)
                        .add("attempt", FetchPlan.INSTANCE_NAME)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("lesson", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
    }

    public Map<String, LessonCompletion> completions(Collection<UUID> studentIds, Collection<UUID> lessonIds) {
        Map<String, LessonCompletion> result = new HashMap<>();
        if (studentIds == null || studentIds.isEmpty() || lessonIds == null || lessonIds.isEmpty()) {
            return result;
        }
        List<LessonCompletion> rows = dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id in :s and c.lesson.id in :l")
                .parameter("s", studentIds)
                .parameter("l", lessonIds)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("lesson", FetchPlan.INSTANCE_NAME)
                        .add("lessonVersion", FetchPlan.INSTANCE_NAME)
                        .add("creditedFromVersion", FetchPlan.INSTANCE_NAME))
                .list();
        for (LessonCompletion row : rows) {
            result.put(key(row.getStudent().getId(), row.getLesson().getId()), row);
        }
        return result;
    }

    public Map<String, LessonAttempt> legacyAttempts(Collection<UUID> studentIds, Collection<UUID> lessonIds) {
        Map<String, LessonAttempt> result = new HashMap<>();
        if (studentIds == null || studentIds.isEmpty() || lessonIds == null || lessonIds.isEmpty()) {
            return result;
        }
        List<LessonAttempt> rows = dataManager.unconstrained().load(LessonAttempt.class)
                .query("select a from uic_LessonAttempt a where a.student.id in :s and a.lesson.id in :l")
                .parameter("s", studentIds)
                .parameter("l", lessonIds)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("lesson", FetchPlan.INSTANCE_NAME)
                        .add("lessonVersion", FetchPlan.INSTANCE_NAME))
                .list();
        for (LessonAttempt row : rows) {
            result.put(key(row.getStudent().getId(), row.getLesson().getId()), row);
        }
        return result;
    }

    public boolean completed(@Nullable LessonCompletion completion, @Nullable LessonAttempt legacy,
                             @Nullable UUID versionId) {
        if (versionId == null) {
            return false;
        }
        if (matchesVersion(completion, versionId)) {
            return true;
        }
        return legacy != null && legacy.getCompletedAt() != null
                && legacy.getLessonVersion() != null
                && versionId.equals(legacy.getLessonVersion().getId());
    }

    public boolean started(@Nullable LessonCompletion completion, @Nullable LessonAttempt legacy,
                           boolean hasAttempts) {
        return completion != null || legacy != null || hasAttempts;
    }

    public static boolean matchesVersion(@Nullable LessonCompletion completion, UUID versionId) {
        return completion != null
                && completion.getLessonVersion() != null
                && versionId.equals(completion.getLessonVersion().getId());
    }

    public static String key(UUID studentId, UUID lessonId) {
        return studentId + ":" + lessonId;
    }

    @Nullable
    private LessonAttempt findLegacy(UUID studentId, UUID lessonId) {
        return dataManager.unconstrained().load(LessonAttempt.class)
                .query("select a from uic_LessonAttempt a where a.student.id = :s and a.lesson.id = :l")
                .parameter("s", studentId)
                .parameter("l", lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("lessonVersion", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
    }
}
