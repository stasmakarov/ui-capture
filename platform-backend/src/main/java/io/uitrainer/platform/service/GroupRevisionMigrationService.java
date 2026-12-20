package io.uitrainer.platform.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.SaveContext;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.AttemptStatus;
import io.uitrainer.platform.entity.CompletionSource;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionStatus;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupRevisionMigration;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonChangeType;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.MigrationDecision;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Сравнение ревизий курса для группы и перевод закрепления с зачётом или пересдачей обновлённых уроков.
 */
@Service
public class GroupRevisionMigrationService {

    public static final MigrationDecision DEFAULT_DECISION = MigrationDecision.CREDIT;

    private final DataManager dataManager;
    private final TimeSource timeSource;
    private final CurrentUserAccess access;
    private final CourseRevisionService courseRevisions;
    private final GroupProgressService groupProgress;
    private final LessonCompletionLookup completions;
    private final ObjectMapper objectMapper;

    public GroupRevisionMigrationService(DataManager dataManager, TimeSource timeSource,
                                         CurrentUserAccess access, CourseRevisionService courseRevisions,
                                         GroupProgressService groupProgress, LessonCompletionLookup completions,
                                         ObjectMapper objectMapper) {
        this.dataManager = dataManager;
        this.timeSource = timeSource;
        this.access = access;
        this.courseRevisions = courseRevisions;
        this.groupProgress = groupProgress;
        this.completions = completions;
        this.objectMapper = objectMapper;
    }

    public RevisionDiff diffRevisions(GroupCourse groupCourse, CourseRevision targetRevision) {
        GroupCourse line = requireReadable(groupCourse);
        CourseRevision target = requireTarget(line, targetRevision, false);
        return buildDiff(line, target);
    }

    public MigrationPreview previewMigration(GroupCourse groupCourse, CourseRevision targetRevision,
                                             @Nullable Map<UUID, MigrationDecision> perLessonDefaults,
                                             @Nullable Map<StudentLessonKey, MigrationDecision> perStudentOverrides) {
        GroupCourse line = requireReadable(groupCourse);
        CourseRevision target = requireTarget(line, targetRevision, false);
        RevisionDiff diff = buildDiff(line, target);
        return buildPreview(line, diff, perLessonDefaults, perStudentOverrides);
    }

    @Transactional
    public GroupRevisionMigration migrateGroupCourse(GroupCourse groupCourse, CourseRevision targetRevision,
                                                     @Nullable Map<UUID, MigrationDecision> perLessonDefaults,
                                                     @Nullable Map<StudentLessonKey, MigrationDecision> perStudentOverrides,
                                                     String actorUsername) {
        requireWriter();
        GroupCourse line = requireWritable(groupCourse);
        CourseRevision target = requireTarget(line, targetRevision, true);
        if (actorUsername == null || actorUsername.isBlank()) {
            throw new ValidationException("Не задан пользователь миграции");
        }
        RevisionDiff diff = buildDiff(line, target);
        MigrationPreview preview = buildPreview(line, diff, perLessonDefaults, perStudentOverrides);

        CourseRevision fromRevision = line.getCourseRevision();
        line.setCourseRevision(target);
        dataManager.save(line);

        SaveContext save = new SaveContext();
        int credited = 0;
        for (LessonDiff lesson : diff.lessons()) {
            if (lesson.changeType() != LessonChangeType.UPDATED) {
                continue;
            }
            for (StudentPass student : lesson.completedStudents()) {
                MigrationDecision decision = effectiveDecision(lesson.lessonId(), student.studentId(),
                        perLessonDefaults, perStudentOverrides);
                if (decision != MigrationDecision.CREDIT) {
                    continue;
                }
                if (creditStudent(line, lesson, student, save)) {
                    credited++;
                }
            }
        }
        if (!save.getEntitiesToSave().isEmpty()) {
            dataManager.unconstrained().save(save);
        }

        GroupRevisionMigration audit = dataManager.create(GroupRevisionMigration.class);
        audit.setGroupCourse(line);
        audit.setFromRevision(fromRevision);
        audit.setToRevision(target);
        audit.setMigratedBy(actorUsername.trim());
        audit.setMigratedAt(timeSource.now().toOffsetDateTime());
        audit.setSummaryJson(writeSummary(diff, preview, perLessonDefaults, perStudentOverrides, credited));
        GroupRevisionMigration saved = dataManager.save(audit);

        StudyGroup group = line.getGroup();
        Course course = line.getCourse();
        for (User student : members(group.getId())) {
            groupProgress.recalculateAfterRevisionChange(group, student, course);
        }
        return reloadAudit(saved.getId());
    }

    public List<GroupRevisionMigration> historyOf(UUID groupCourseId) {
        if (groupCourseId == null) {
            return List.of();
        }
        GroupCourse line = dataManager.load(GroupCourse.class)
                .id(groupCourseId)
                .fetchPlan(this::groupCoursePlan)
                .optional()
                .orElseThrow(() -> new AccessException("Курс группы не найден"));
        requireReadable(line);
        return dataManager.load(GroupRevisionMigration.class)
                .query("select m from uic_GroupRevisionMigration m where m.groupCourse.id = :g order by m.migratedAt desc")
                .parameter("g", groupCourseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("fromRevision", FetchPlan.BASE)
                        .add("toRevision", FetchPlan.BASE)
                        .add("groupCourse", FetchPlan.INSTANCE_NAME))
                .list();
    }

    public List<CourseRevision> publishedTargets(GroupCourse groupCourse) {
        GroupCourse line = requireReadable(groupCourse);
        UUID currentId = line.getCourseRevision() == null ? null : line.getCourseRevision().getId();
        List<CourseRevision> published = courseRevisions.publishedRevisionsOf(line.getCourse().getId());
        if (currentId == null) {
            return published;
        }
        return published.stream().filter(revision -> !currentId.equals(revision.getId())).toList();
    }

    public boolean hasNewerPublishedRevision(GroupCourse groupCourse) {
        GroupCourse line = reloadLine(groupCourse);
        if (line.getCourse() == null || line.getCourse().getId() == null) {
            return false;
        }
        CourseRevision latest = courseRevisions.latestPublished(line.getCourse().getId());
        if (latest == null) {
            return false;
        }
        CourseRevision pinned = line.getCourseRevision();
        if (pinned == null || pinned.getRevisionNumber() == null || latest.getRevisionNumber() == null) {
            return pinned == null || !latest.getId().equals(pinned.getId());
        }
        return latest.getRevisionNumber() > pinned.getRevisionNumber();
    }

    private RevisionDiff buildDiff(GroupCourse line, CourseRevision target) {
        List<CourseRevisionService.EffectiveLesson> current = courseRevisions.resolveEffectiveLessons(line);
        List<CourseRevisionService.EffectiveLesson> next = lessonsOfRevision(target.getId());
        Map<UUID, CourseRevisionService.EffectiveLesson> currentByLesson = indexByLesson(current);
        Map<UUID, CourseRevisionService.EffectiveLesson> targetByLesson = indexByLesson(next);
        List<User> students = members(line.getGroup().getId());
        List<UUID> studentIds = students.stream().map(User::getId).toList();
        List<UUID> currentLessonIds = current.stream().map(item -> item.lesson().getId()).toList();
        Map<String, LessonCompletion> completionRows = completions.completions(studentIds, currentLessonIds);
        Map<String, LessonAttempt> legacyRows = completions.legacyAttempts(studentIds, currentLessonIds);

        List<LessonDiff> rows = new ArrayList<>();
        for (CourseRevisionService.EffectiveLesson item : next) {
            CourseRevisionService.EffectiveLesson previous = currentByLesson.get(item.lesson().getId());
            if (previous == null) {
                rows.add(new LessonDiff(
                        item.lesson().getId(),
                        titleOf(item),
                        item.sortOrder(),
                        LessonChangeType.ADDED,
                        null,
                        versionId(item),
                        versionNo(item),
                        versionNo(item),
                        0,
                        List.of()));
                continue;
            }
            UUID oldVersionId = versionId(previous);
            UUID newVersionId = versionId(item);
            boolean sameVersion = oldVersionId != null && oldVersionId.equals(newVersionId);
            List<StudentPass> passed = sameVersion
                    ? List.of()
                    : passedStudents(students, previous, completionRows, legacyRows);
            rows.add(new LessonDiff(
                    item.lesson().getId(),
                    titleOf(item),
                    item.sortOrder(),
                    sameVersion ? LessonChangeType.UNCHANGED : LessonChangeType.UPDATED,
                    oldVersionId,
                    newVersionId,
                    versionNo(previous),
                    versionNo(item),
                    passed.size(),
                    passed));
        }
        for (CourseRevisionService.EffectiveLesson item : current) {
            if (targetByLesson.containsKey(item.lesson().getId())) {
                continue;
            }
            List<StudentPass> passed = passedStudents(students, item, completionRows, legacyRows);
            rows.add(new LessonDiff(
                    item.lesson().getId(),
                    titleOf(item),
                    item.sortOrder(),
                    LessonChangeType.REMOVED,
                    versionId(item),
                    null,
                    versionNo(item),
                    null,
                    passed.size(),
                    passed));
        }
        rows.sort(Comparator
                .comparingInt((LessonDiff row) -> row.changeType() == LessonChangeType.REMOVED ? 1 : 0)
                .thenComparingInt(LessonDiff::sortOrder)
                .thenComparing(LessonDiff::title, Comparator.nullsLast(String::compareTo)));
        CourseRevision from = line.getCourseRevision();
        return new RevisionDiff(
                line.getId(),
                from == null ? null : from.getId(),
                from == null ? null : from.getRevisionNumber(),
                target.getId(),
                target.getRevisionNumber(),
                rows);
    }

    private MigrationPreview buildPreview(GroupCourse line, RevisionDiff diff,
                                          @Nullable Map<UUID, MigrationDecision> perLessonDefaults,
                                          @Nullable Map<StudentLessonKey, MigrationDecision> perStudentOverrides) {
        int credited = 0;
        int retake = 0;
        List<LessonPreview> lessons = new ArrayList<>();
        List<String> added = new ArrayList<>();
        List<String> removed = new ArrayList<>();
        for (LessonDiff lesson : diff.lessons()) {
            if (lesson.changeType() == LessonChangeType.ADDED) {
                added.add(lesson.title());
                lessons.add(new LessonPreview(lesson.lessonId(), lesson.title(), lesson.changeType(),
                        0, 0, 0, DEFAULT_DECISION));
                continue;
            }
            if (lesson.changeType() == LessonChangeType.REMOVED) {
                removed.add(lesson.title());
                lessons.add(new LessonPreview(lesson.lessonId(), lesson.title(), lesson.changeType(),
                        lesson.completedCount(), 0, 0, DEFAULT_DECISION));
                continue;
            }
            if (lesson.changeType() == LessonChangeType.UNCHANGED) {
                lessons.add(new LessonPreview(lesson.lessonId(), lesson.title(), lesson.changeType(),
                        0, 0, 0, DEFAULT_DECISION));
                continue;
            }
            MigrationDecision lessonDefault = lessonDefault(lesson.lessonId(), perLessonDefaults);
            int lessonCredit = 0;
            int lessonRetake = 0;
            for (StudentPass student : lesson.completedStudents()) {
                MigrationDecision decision = effectiveDecision(lesson.lessonId(), student.studentId(),
                        perLessonDefaults, perStudentOverrides);
                if (decision == MigrationDecision.CREDIT) {
                    lessonCredit++;
                } else {
                    lessonRetake++;
                }
            }
            credited += lessonCredit;
            retake += lessonRetake;
            lessons.add(new LessonPreview(lesson.lessonId(), lesson.title(), lesson.changeType(),
                    lesson.completedCount(), lessonCredit, lessonRetake, lessonDefault));
        }
        return new MigrationPreview(diff, lessons, credited, retake, added, removed, members(line.getGroup().getId()).size());
    }

    private boolean creditStudent(GroupCourse line, LessonDiff lesson, StudentPass student, SaveContext save) {
        LessonCompletion existing = completions.findCompletion(student.studentId(), lesson.lessonId());
        if (existing != null && existing.getLessonVersion() != null
                && lesson.newVersionId() != null
                && lesson.newVersionId().equals(existing.getLessonVersion().getId())) {
            return false;
        }
        User pupil = dataManager.unconstrained().load(User.class).id(student.studentId()).one();
        Lesson lessonEntity = dataManager.unconstrained().load(Lesson.class).id(lesson.lessonId()).one();
        LessonVersion newVersion = dataManager.unconstrained().load(LessonVersion.class).id(lesson.newVersionId()).one();
        LessonVersion oldVersion = lesson.oldVersionId() == null ? null
                : dataManager.unconstrained().load(LessonVersion.class).id(lesson.oldVersionId()).one();
        LessonCompletion completion = existing == null
                ? dataManager.unconstrained().create(LessonCompletion.class)
                : existing;
        if (existing == null) {
            completion.setStudent(pupil);
            completion.setLesson(lessonEntity);
        }
        completion.setLessonVersion(newVersion);
        completion.setCreditedFromVersion(oldVersion);
        completion.setSource(CompletionSource.MIGRATION_CREDIT);
        completion.setScore(student.score());
        completion.setCompletedAt(student.completedAt() == null
                ? timeSource.now().toOffsetDateTime()
                : student.completedAt());
        if (existing != null && existing.getAttempt() != null) {
            completion.setAttempt(existing.getAttempt());
        }
        save.saving(completion);

        LessonAttempt legacy = dataManager.unconstrained().load(LessonAttempt.class)
                .query("select a from uic_LessonAttempt a where a.student.id = :s and a.lesson.id = :l")
                .parameter("s", student.studentId())
                .parameter("l", lesson.lessonId())
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElse(null);
        if (legacy != null) {
            legacy.setLessonVersion(newVersion);
            if (legacy.getCompletedAt() == null) {
                legacy.setCompletedAt(completion.getCompletedAt());
            }
            save.saving(legacy);
        }
        return true;
    }

    private List<StudentPass> passedStudents(List<User> students, CourseRevisionService.EffectiveLesson lesson,
                                             Map<String, LessonCompletion> completionRows,
                                             Map<String, LessonAttempt> legacyRows) {
        UUID versionId = versionId(lesson);
        List<StudentPass> passed = new ArrayList<>();
        for (User student : students) {
            String key = LessonCompletionLookup.key(student.getId(), lesson.lesson().getId());
            LessonCompletion completion = completionRows.get(key);
            LessonAttempt legacy = legacyRows.get(key);
            if (!completions.completed(completion, legacy, versionId)) {
                continue;
            }
            Integer score = completion == null ? bestAttemptScore(student.getId(), lesson.lesson().getId(), versionId)
                    : completion.getScore();
            OffsetDateTime completedAt = completion != null ? completion.getCompletedAt()
                    : (legacy == null ? null : legacy.getCompletedAt());
            passed.add(new StudentPass(student.getId(), displayName(student), student.getUsername(), score, completedAt));
        }
        return passed;
    }

    @Nullable
    private Integer bestAttemptScore(UUID studentId, UUID lessonId, @Nullable UUID versionId) {
        if (versionId == null) {
            return null;
        }
        Integer best = null;
        List<Attempt> attempts = dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id = :s and a.lesson.id = :l "
                        + "and a.lessonVersion.id = :v and a.mode = :m and a.status = :st")
                .parameter("s", studentId)
                .parameter("l", lessonId)
                .parameter("v", versionId)
                .parameter("m", AttemptMode.TEST.getId())
                .parameter("st", AttemptStatus.FINISHED.getId())
                .list();
        for (Attempt attempt : attempts) {
            if (attempt.getScore() != null && (best == null || attempt.getScore() > best)) {
                best = attempt.getScore();
            }
        }
        return best;
    }

    private MigrationDecision effectiveDecision(UUID lessonId, UUID studentId,
                                                @Nullable Map<UUID, MigrationDecision> perLessonDefaults,
                                                @Nullable Map<StudentLessonKey, MigrationDecision> perStudentOverrides) {
        if (perStudentOverrides != null) {
            MigrationDecision override = perStudentOverrides.get(new StudentLessonKey(studentId, lessonId));
            if (override != null) {
                return override;
            }
        }
        return lessonDefault(lessonId, perLessonDefaults);
    }

    private MigrationDecision lessonDefault(UUID lessonId, @Nullable Map<UUID, MigrationDecision> perLessonDefaults) {
        if (perLessonDefaults != null && perLessonDefaults.get(lessonId) != null) {
            return perLessonDefaults.get(lessonId);
        }
        return DEFAULT_DECISION;
    }

    private CourseRevision requireTarget(GroupCourse line, CourseRevision targetRevision, boolean forWrite) {
        if (targetRevision == null || targetRevision.getId() == null) {
            throw new ValidationException("Не задана целевая редакция");
        }
        CourseRevision target = dataManager.unconstrained().load(CourseRevision.class)
                .id(targetRevision.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new ValidationException("Редакция не найдена"));
        if (target.getCourse() == null || line.getCourse() == null
                || !target.getCourse().getId().equals(line.getCourse().getId())) {
            throw new ValidationException("Редакция принадлежит другому курсу");
        }
        if (forWrite && target.getStatus() != CourseRevisionStatus.PUBLISHED) {
            throw new ConflictException("Перевести группу можно только на опубликованную редакцию");
        }
        if (!forWrite && target.getStatus() != CourseRevisionStatus.PUBLISHED
                && target.getStatus() != CourseRevisionStatus.ARCHIVED) {
            throw new ValidationException("Сравнивать можно с опубликованной редакцией");
        }
        if (line.getCourseRevision() != null && target.getId().equals(line.getCourseRevision().getId())) {
            throw new ValidationException("Группа уже закреплена за этой редакцией");
        }
        return target;
    }

    private GroupCourse requireReadable(GroupCourse groupCourse) {
        GroupCourse line = reloadLine(groupCourse);
        requireGroupAccess(line, false);
        return line;
    }

    private GroupCourse requireWritable(GroupCourse groupCourse) {
        GroupCourse line = dataManager.load(GroupCourse.class)
                .id(groupCourse.getId())
                .fetchPlan(this::groupCoursePlan)
                .one();
        requireGroupAccess(line, true);
        return line;
    }

    private void requireWriter() {
        if (!access.isAdmin() && !access.isTrainer()) {
            throw new AccessException("Перевести группу на новую редакцию может преподаватель");
        }
    }

    private void requireGroupAccess(GroupCourse line, boolean write) {
        if (access.isAdmin() || "system".equals(access.username())) {
            return;
        }
        if (access.isDirector() && !write) {
            return;
        }
        StudyGroup group = line.getGroup();
        if (group == null || group.getOwner() == null
                || !access.username().equals(group.getOwner().getUsername())) {
            throw new AccessException("Нет доступа к группе");
        }
        if (write && !access.isTrainer() && !access.isAdmin()) {
            throw new AccessException("Недостаточно прав для миграции редакции");
        }
    }

    private GroupCourse reloadLine(GroupCourse groupCourse) {
        if (groupCourse == null || groupCourse.getId() == null) {
            throw new ValidationException("Не задан курс группы");
        }
        return dataManager.unconstrained().load(GroupCourse.class)
                .id(groupCourse.getId())
                .fetchPlan(this::groupCoursePlan)
                .optional()
                .orElseThrow(() -> new AccessException("Курс группы не найден"));
    }

    private List<CourseRevisionService.EffectiveLesson> lessonsOfRevision(UUID revisionId) {
        List<CourseRevisionService.EffectiveLesson> result = new ArrayList<>();
        List<io.uitrainer.platform.entity.CourseRevisionLesson> rows = dataManager.unconstrained()
                .load(io.uitrainer.platform.entity.CourseRevisionLesson.class)
                .query("select l from uic_CourseRevisionLesson l where l.courseRevision.id = :r order by l.sortOrder")
                .parameter("r", revisionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lessonVersion", vp -> vp.addFetchPlan(FetchPlan.BASE)
                                .add("lesson", FetchPlan.BASE)))
                .list();
        for (io.uitrainer.platform.entity.CourseRevisionLesson row : rows) {
            LessonVersion version = row.getLessonVersion();
            Lesson lesson = version == null ? null : version.getLesson();
            if (lesson == null) {
                continue;
            }
            result.add(new CourseRevisionService.EffectiveLesson(
                    lesson,
                    version,
                    row.getSortOrder() == null ? 0 : row.getSortOrder(),
                    !Boolean.FALSE.equals(row.getRequired()),
                    row.getPassScoreOverride()));
        }
        result.sort(Comparator.comparingInt(CourseRevisionService.EffectiveLesson::sortOrder)
                .thenComparing(item -> item.lesson().getTitle(), Comparator.nullsLast(String::compareTo)));
        return result;
    }

    private Map<UUID, CourseRevisionService.EffectiveLesson> indexByLesson(
            List<CourseRevisionService.EffectiveLesson> lessons) {
        Map<UUID, CourseRevisionService.EffectiveLesson> result = new LinkedHashMap<>();
        for (CourseRevisionService.EffectiveLesson lesson : lessons) {
            result.put(lesson.lesson().getId(), lesson);
        }
        return result;
    }

    private List<User> members(UUID groupId) {
        List<GroupMember> members = dataManager.unconstrained().load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.group.id = :g")
                .parameter("g", groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", fp2 -> fp2.addFetchPlan(FetchPlan.BASE)
                                .add("username").add("firstName").add("lastName")))
                .list();
        List<User> students = new ArrayList<>();
        for (GroupMember member : members) {
            students.add(member.getStudent());
        }
        students.sort(Comparator.comparing(this::displayName, String.CASE_INSENSITIVE_ORDER)
                .thenComparing(User::getUsername, String.CASE_INSENSITIVE_ORDER));
        return students;
    }

    private String writeSummary(RevisionDiff diff, MigrationPreview preview,
                                @Nullable Map<UUID, MigrationDecision> perLessonDefaults,
                                @Nullable Map<StudentLessonKey, MigrationDecision> perStudentOverrides,
                                int creditedApplied) {
        Map<String, Object> summary = new LinkedHashMap<>();
        Map<String, String> defaults = new LinkedHashMap<>();
        if (perLessonDefaults != null) {
            perLessonDefaults.forEach((lessonId, decision) -> {
                if (lessonId != null && decision != null) {
                    defaults.put(lessonId.toString(), decision.getId());
                }
            });
        }
        for (LessonDiff lesson : diff.lessons()) {
            if (lesson.changeType() == LessonChangeType.UPDATED && !defaults.containsKey(lesson.lessonId().toString())) {
                defaults.put(lesson.lessonId().toString(), DEFAULT_DECISION.getId());
            }
        }
        List<Map<String, String>> overrides = new ArrayList<>();
        if (perStudentOverrides != null) {
            perStudentOverrides.forEach((key, decision) -> {
                if (key == null || decision == null) {
                    return;
                }
                Map<String, String> row = new LinkedHashMap<>();
                row.put("studentId", key.studentId().toString());
                row.put("lessonId", key.lessonId().toString());
                row.put("decision", decision.getId());
                overrides.add(row);
            });
        }
        List<Map<String, Object>> lessons = new ArrayList<>();
        for (LessonDiff lesson : diff.lessons()) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("lessonId", lesson.lessonId().toString());
            row.put("title", lesson.title());
            row.put("changeType", lesson.changeType().getId());
            row.put("oldVersionId", lesson.oldVersionId() == null ? null : lesson.oldVersionId().toString());
            row.put("newVersionId", lesson.newVersionId() == null ? null : lesson.newVersionId().toString());
            row.put("completedCount", lesson.completedCount());
            lessons.add(row);
        }
        summary.put("fromRevisionId", diff.fromRevisionId() == null ? null : diff.fromRevisionId().toString());
        summary.put("toRevisionId", diff.toRevisionId().toString());
        summary.put("perLessonDefaults", defaults);
        summary.put("perStudentOverrides", overrides);
        summary.put("credited", creditedApplied);
        summary.put("retake", preview.retakeCount());
        summary.put("addedLessons", preview.addedLessons());
        summary.put("removedLessons", preview.removedLessons());
        summary.put("lessons", lessons);
        try {
            return objectMapper.writeValueAsString(summary);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Не удалось сохранить сводку миграции", e);
        }
    }

    private GroupRevisionMigration reloadAudit(UUID id) {
        return dataManager.load(GroupRevisionMigration.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("fromRevision", FetchPlan.BASE)
                        .add("toRevision", FetchPlan.BASE)
                        .add("groupCourse", FetchPlan.BASE))
                .one();
    }

    private void groupCoursePlan(io.jmix.core.FetchPlanBuilder fp) {
        fp.addFetchPlan(FetchPlan.BASE)
                .add("course", FetchPlan.BASE)
                .add("group", gp -> gp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .add("courseRevision", FetchPlan.BASE);
    }

    private static String titleOf(CourseRevisionService.EffectiveLesson lesson) {
        if (lesson.lessonVersion() != null && lesson.lessonVersion().getTitle() != null
                && !lesson.lessonVersion().getTitle().isBlank()) {
            return lesson.lessonVersion().getTitle();
        }
        return lesson.lesson().getTitle();
    }

    @Nullable
    private static UUID versionId(CourseRevisionService.EffectiveLesson lesson) {
        return lesson.lessonVersion() == null ? null : lesson.lessonVersion().getId();
    }

    @Nullable
    private static Integer versionNo(CourseRevisionService.EffectiveLesson lesson) {
        return lesson.lessonVersion() == null ? null : lesson.lessonVersion().getVersionNo();
    }

    private String displayName(User user) {
        String first = user.getFirstName() == null ? "" : user.getFirstName().trim();
        String last = user.getLastName() == null ? "" : user.getLastName().trim();
        String joined = (first + " " + last).trim();
        return joined.isEmpty() ? user.getUsername() : joined;
    }

    public record StudentLessonKey(UUID studentId, UUID lessonId) {
        public StudentLessonKey {
            Objects.requireNonNull(studentId, "studentId");
            Objects.requireNonNull(lessonId, "lessonId");
        }
    }

    public record StudentPass(UUID studentId, String displayName, String username,
                              @Nullable Integer score, @Nullable OffsetDateTime completedAt) {
    }

    public record LessonDiff(UUID lessonId, String title, int sortOrder, LessonChangeType changeType,
                             @Nullable UUID oldVersionId, @Nullable UUID newVersionId,
                             @Nullable Integer oldVersionNo, @Nullable Integer newVersionNo,
                             int completedCount, List<StudentPass> completedStudents) {
    }

    public record RevisionDiff(UUID groupCourseId, @Nullable UUID fromRevisionId, @Nullable Integer fromRevisionNumber,
                               UUID toRevisionId, Integer toRevisionNumber, List<LessonDiff> lessons) {
    }

    public record LessonPreview(UUID lessonId, String title, LessonChangeType changeType, int completedCount,
                                int creditCount, int retakeCount, MigrationDecision defaultDecision) {
    }

    public record MigrationPreview(RevisionDiff diff, List<LessonPreview> lessons, int creditCount, int retakeCount,
                                   List<String> addedLessons, List<String> removedLessons, int studentCount) {
        public String summaryText() {
            return "Зачётов: " + creditCount
                    + " · пересдач: " + retakeCount
                    + " · новых уроков: " + addedLessons.size()
                    + " · учеников: " + studentCount;
        }
    }
}
