package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.TimeSource;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.AttemptMode;
import io.uitrainer.platform.entity.AttemptStatus;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseProgressStatus;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.StepResult;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class TrainerReportService {

    public enum LessonReportStatus {
        COMPLETED, IN_PROGRESS, OVERDUE, NOT_STARTED
    }

    private static final DateTimeFormatter ISO_DATE = DateTimeFormatter.ISO_LOCAL_DATE;
    private static final DateTimeFormatter ISO_TS = DateTimeFormatter.ISO_OFFSET_DATE_TIME;

    private final DataManager dataManager;
    private final TimeSource timeSource;
    private final CurrentUserAccess access;
    private final GroupProgressService groupProgress;
    private final CourseRevisionService courseRevisions;

    public TrainerReportService(DataManager dataManager, TimeSource timeSource,
                                CurrentUserAccess access, GroupProgressService groupProgress,
                                CourseRevisionService courseRevisions) {
        this.dataManager = dataManager;
        this.timeSource = timeSource;
        this.access = access;
        this.groupProgress = groupProgress;
        this.courseRevisions = courseRevisions;
    }

    public List<StudyGroup> visibleGroups() {
        requireReporter();
        return dataManager.load(StudyGroup.class)
                .query("select g from uic_StudyGroup g order by g.name")
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .list();
    }

    public List<GroupCourse> coursesOf(StudyGroup group) {
        requireReporter();
        StudyGroup loaded = requireGroup(group.getId());
        return groupProgress.orderedCourses(loaded);
    }

    public CourseReport buildReport(UUID groupId, UUID courseId) {
        return buildReport(groupId, courseId, null);
    }

    public CourseReport buildReport(UUID groupId, UUID courseId, @Nullable UUID lessonId) {
        requireReporter();
        StudyGroup group = requireGroup(groupId);
        GroupCourse line = requireAssignedCourse(group, courseId);
        Course course = line.getCourse();
        List<CourseRevisionService.EffectiveLesson> effective = courseRevisions.resolveEffectiveLessons(line);
        List<Lesson> lessons = effective.stream().map(CourseRevisionService.EffectiveLesson::lesson).toList();
        if (lessonId != null && lessons.stream().noneMatch(lesson -> lesson.getId().equals(lessonId))) {
            throw new ValidationException("Урок не входит в курс");
        }
        List<User> students = members(group.getId());
        List<UUID> studentIds = students.stream().map(User::getId).toList();
        List<UUID> lessonIds = lessons.stream().map(Lesson::getId).toList();

        Map<String, LessonCompletion> completions = completions(studentIds, lessonIds);
        Map<String, List<Attempt>> attempts = attempts(studentIds, lessonIds, group.getId());
        Set<String> started = startedLessons(studentIds, lessonIds, attempts);

        LocalDate dueDate = line.getDueDate();
        boolean courseOverdue = isOverdue(dueDate);
        List<StudentRow> rows = new ArrayList<>();
        for (User student : students) {
            List<LessonCell> cells = new ArrayList<>();
            int completed = 0;
            for (Lesson lesson : lessons) {
                String key = key(student.getId(), lesson.getId());
                LessonCompletion completion = completions.get(key);
                List<Attempt> lessonAttempts = attempts.getOrDefault(key, List.of());
                LessonReportStatus status = lessonStatus(completion, started.contains(key), courseOverdue);
                if (status == LessonReportStatus.COMPLETED) {
                    completed++;
                }
                cells.add(new LessonCell(
                        lesson.getId(),
                        status,
                        bestTestScore(lessonAttempts, completion),
                        lessonAttempts.size(),
                        completion == null ? null : completion.getCompletedAt()
                ));
            }
            int total = lessons.size();
            int percent = total == 0 ? 0 : (int) Math.round(100.0 * completed / total);
            CourseProgressStatus courseStatus = groupProgress.status(group, student, course);
            boolean overdue = courseStatus == CourseProgressStatus.OVERDUE
                    || (courseOverdue && courseStatus != CourseProgressStatus.COMPLETED);
            rows.add(new StudentRow(
                    student.getId(),
                    student.getUsername(),
                    displayName(student),
                    apiStatus(courseStatus),
                    completed,
                    total,
                    percent,
                    dueDate,
                    overdue,
                    cells
            ));
        }

        int completedCount = 0;
        int overdueCount = 0;
        int percentSum = 0;
        for (StudentRow row : rows) {
            if ("COMPLETED".equals(row.courseStatus())) {
                completedCount++;
            }
            if (row.overdue()) {
                overdueCount++;
            }
            percentSum += row.progressPercent();
        }
        double average = rows.isEmpty() ? 0.0 : (double) percentSum / rows.size();
        ReportKpis kpis = new ReportKpis(rows.size(), completedCount, overdueCount, average);
        List<HardestStep> hardest = hardestSteps(group.getId(), course.getId(), studentIds, lessonId);
        List<LessonColumn> columns = effective.stream()
                .map(item -> new LessonColumn(item.lesson().getId(), item.lesson().getTitle(),
                        item.sortOrder(),
                        item.lessonVersion() == null ? null : item.lessonVersion().getId()))
                .toList();
        return new CourseReport(group, course, line, columns, rows, kpis, hardest);
    }

    public byte[] exportCsv(CourseReport report) {
        return CsvExport.utf8Bom(csv(report));
    }

    public String csv(CourseReport report) {
        StringBuilder out = new StringBuilder();
        List<String> headers = new ArrayList<>(List.of(
                "Ученик", "Логин", "Статус курса", "Прогресс %", "Срок", "Просрочен"));
        for (LessonColumn lesson : report.lessons()) {
            String title = lesson.title();
            headers.add(title + ": статус");
            headers.add(title + ": лучший балл");
            headers.add(title + ": попытки");
            headers.add(title + ": завершён");
        }
        CsvExport.appendRow(out, headers);
        for (StudentRow student : report.students()) {
            List<String> cells = new ArrayList<>();
            cells.add(student.displayName());
            cells.add(student.username());
            cells.add(courseStatusLabel(student.courseStatus()));
            cells.add(Integer.toString(student.progressPercent()));
            cells.add(student.dueDate() == null ? "" : ISO_DATE.format(student.dueDate()));
            cells.add(student.overdue() ? "да" : "нет");
            for (LessonCell cell : student.cells()) {
                cells.add(lessonStatusLabel(cell.status()));
                cells.add(cell.bestTestScore() == null ? "" : Integer.toString(cell.bestTestScore()));
                cells.add(Integer.toString(cell.attemptsCount()));
                cells.add(cell.completedAt() == null ? "" : ISO_TS.format(cell.completedAt()));
            }
            CsvExport.appendRow(out, cells);
        }
        out.append("\r\n");
        CsvExport.appendRow(out, List.of("Проблемные шаги"));
        CsvExport.appendRow(out, List.of(
                "Урок", "Версия урока", "Шаг", "Попытки", "Доля ошибок %",
                "Всего ошибок", "Среднее ошибок", "Среднее время мс"));
        for (HardestStep step : report.hardestSteps()) {
            CsvExport.appendRow(out, List.of(
                    step.lessonTitle(),
                    step.lessonVersionId() == null ? "" : step.lessonVersionId().toString(),
                    Integer.toString(step.stepIndex() + 1),
                    Integer.toString(step.attempts()),
                    formatDecimal(step.mistakeRate()),
                    Integer.toString(step.totalMistakes()),
                    formatDecimal(step.averageMistakes()),
                    formatDecimal(step.averageDurationMs())
            ));
        }
        return out.toString();
    }

    public static String lessonStatusLabel(LessonReportStatus status) {
        return switch (status) {
            case COMPLETED -> "Пройден";
            case IN_PROGRESS -> "В процессе";
            case OVERDUE -> "Просрочен";
            case NOT_STARTED -> "Не пройден";
        };
    }

    public static String courseStatusLabel(String status) {
        if ("COMPLETED".equals(status)) {
            return "Пройден";
        }
        if ("IN_PROGRESS".equals(status) || "STARTED".equals(status)) {
            return "В процессе";
        }
        if ("OVERDUE".equals(status)) {
            return "Просрочен";
        }
        return "Не начат";
    }

    public static String cellLabel(LessonCell cell) {
        if (cell.status() == LessonReportStatus.COMPLETED) {
            String score = cell.bestTestScore() == null ? "—" : cell.bestTestScore() + "%";
            return score + " (" + cell.attemptsCount() + ")";
        }
        if (cell.status() == LessonReportStatus.IN_PROGRESS) {
            return "В процессе (" + cell.attemptsCount() + ")";
        }
        if (cell.status() == LessonReportStatus.OVERDUE) {
            return "Просрочен";
        }
        return "Не пройден";
    }

    private List<HardestStep> hardestSteps(UUID groupId, UUID courseId, List<UUID> studentIds,
                                           @Nullable UUID lessonId) {
        if (studentIds.isEmpty()) {
            return List.of();
        }
        String query = "select r from uic_StepResult r "
                + "where r.attempt.student.id in :students and r.attempt.lesson.course.id = :course "
                + "and (r.attempt.group.id = :group or r.attempt.group is null)";
        if (lessonId != null) {
            query += " and r.attempt.lesson.id = :lesson";
        }
        var loader = dataManager.unconstrained().load(StepResult.class)
                .query(query)
                .parameter("students", studentIds)
                .parameter("course", courseId)
                .parameter("group", groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("attempt", ap -> ap.addFetchPlan(FetchPlan.BASE)
                                .add("lesson", FetchPlan.BASE)
                                .add("lessonVersion", FetchPlan.BASE)
                                .add("group", FetchPlan.INSTANCE_NAME)));
        if (lessonId != null) {
            loader.parameter("lesson", lessonId);
        }
        Map<String, StepAgg> aggs = new LinkedHashMap<>();
        for (StepResult row : loader.list()) {
            Attempt attempt = row.getAttempt();
            UUID versionId = attempt.getLessonVersion() == null ? null : attempt.getLessonVersion().getId();
            int index = row.getStepIndex() == null ? 0 : row.getStepIndex();
            String key = versionId + ":" + index;
            StepAgg agg = aggs.computeIfAbsent(key, ignored -> new StepAgg(
                    versionId,
                    attempt.getLesson() == null ? "" : attempt.getLesson().getTitle(),
                    index,
                    row.getStepId()));
            agg.attempts++;
            int mistakes = row.getWrongCount() == null ? 0 : row.getWrongCount();
            agg.totalMistakes += mistakes;
            if (mistakes > 0) {
                agg.attemptsWithMistakes++;
            }
            agg.durationSum += row.getTimeMs() == null ? 0L : row.getTimeMs();
        }
        List<HardestStep> result = new ArrayList<>();
        for (StepAgg agg : aggs.values()) {
            double rate = agg.attempts == 0 ? 0.0 : 100.0 * agg.attemptsWithMistakes / agg.attempts;
            double avgMistakes = agg.attempts == 0 ? 0.0 : (double) agg.totalMistakes / agg.attempts;
            double avgDuration = agg.attempts == 0 ? 0.0 : (double) agg.durationSum / agg.attempts;
            result.add(new HardestStep(agg.lessonVersionId, agg.lessonTitle, agg.stepIndex, agg.stepId,
                    agg.attempts, rate, agg.totalMistakes, avgMistakes, avgDuration));
        }
        result.sort(Comparator
                .comparingDouble(HardestStep::mistakeRate).reversed()
                .thenComparing(Comparator.comparingInt(HardestStep::totalMistakes).reversed())
                .thenComparing(HardestStep::lessonTitle, Comparator.nullsLast(String::compareTo))
                .thenComparingInt(HardestStep::stepIndex));
        return result;
    }

    private LessonReportStatus lessonStatus(@Nullable LessonCompletion completion, boolean started, boolean overdue) {
        if (completion != null) {
            return LessonReportStatus.COMPLETED;
        }
        if (overdue) {
            return LessonReportStatus.OVERDUE;
        }
        if (started) {
            return LessonReportStatus.IN_PROGRESS;
        }
        return LessonReportStatus.NOT_STARTED;
    }

    @Nullable
    private Integer bestTestScore(List<Attempt> attempts, @Nullable LessonCompletion completion) {
        Integer best = null;
        for (Attempt attempt : attempts) {
            if (attempt.getMode() != AttemptMode.TEST || attempt.getStatus() != AttemptStatus.FINISHED) {
                continue;
            }
            if (attempt.getScore() == null) {
                continue;
            }
            if (best == null || attempt.getScore() > best) {
                best = attempt.getScore();
            }
        }
        if (best == null && completion != null) {
            return completion.getScore();
        }
        return best;
    }

    private Map<String, LessonCompletion> completions(List<UUID> studentIds, List<UUID> lessonIds) {
        Map<String, LessonCompletion> result = new HashMap<>();
        if (studentIds.isEmpty() || lessonIds.isEmpty()) {
            return result;
        }
        List<LessonCompletion> rows = dataManager.unconstrained().load(LessonCompletion.class)
                .query("select c from uic_LessonCompletion c where c.student.id in :s and c.lesson.id in :l")
                .parameter("s", studentIds)
                .parameter("l", lessonIds)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("lesson", FetchPlan.INSTANCE_NAME))
                .list();
        for (LessonCompletion row : rows) {
            result.put(key(row.getStudent().getId(), row.getLesson().getId()), row);
        }
        return result;
    }

    private Map<String, List<Attempt>> attempts(List<UUID> studentIds, List<UUID> lessonIds, UUID groupId) {
        Map<String, List<Attempt>> result = new HashMap<>();
        if (studentIds.isEmpty() || lessonIds.isEmpty()) {
            return result;
        }
        List<Attempt> rows = dataManager.unconstrained().load(Attempt.class)
                .query("select a from uic_Attempt a where a.student.id in :s and a.lesson.id in :l "
                        + "and (a.group.id = :g or a.group is null)")
                .parameter("s", studentIds)
                .parameter("l", lessonIds)
                .parameter("g", groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("lesson", FetchPlan.INSTANCE_NAME)
                        .add("group", FetchPlan.INSTANCE_NAME))
                .list();
        for (Attempt row : rows) {
            result.computeIfAbsent(key(row.getStudent().getId(), row.getLesson().getId()), ignored -> new ArrayList<>())
                    .add(row);
        }
        return result;
    }

    private Set<String> startedLessons(List<UUID> studentIds, List<UUID> lessonIds, Map<String, List<Attempt>> attempts) {
        Set<String> started = new HashSet<>(attempts.keySet());
        if (studentIds.isEmpty() || lessonIds.isEmpty()) {
            return started;
        }
        List<LessonAttempt> legacy = dataManager.unconstrained().load(LessonAttempt.class)
                .query("select a from uic_LessonAttempt a where a.student.id in :s and a.lesson.id in :l")
                .parameter("s", studentIds)
                .parameter("l", lessonIds)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("student", FetchPlan.INSTANCE_NAME)
                        .add("lesson", FetchPlan.INSTANCE_NAME))
                .list();
        for (LessonAttempt row : legacy) {
            started.add(key(row.getStudent().getId(), row.getLesson().getId()));
        }
        return started;
    }

    private List<Lesson> publishedLessons(UUID courseId) {
        List<Lesson> lessons = dataManager.unconstrained().load(Lesson.class)
                .query("select l from uic_Lesson l where l.course.id = :c and l.status = :st order by l.sortOrder, l.title")
                .parameter("c", courseId)
                .parameter("st", LessonStatus.PUBLISHED.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                .list();
        lessons.sort(Comparator.comparing(Lesson::getSortOrder, Comparator.nullsLast(Integer::compareTo))
                .thenComparing(Lesson::getTitle, Comparator.nullsLast(String::compareTo)));
        return lessons;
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

    private StudyGroup requireGroup(UUID groupId) {
        if (groupId == null) {
            throw new ValidationException("Не задана группа");
        }
        StudyGroup group = dataManager.load(StudyGroup.class)
                .id(groupId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElse(null);
        if (group == null) {
            throw new AccessException("Группа не найдена");
        }
        if (!access.isAdmin() && !access.isDirector()
                && (group.getOwner() == null || !access.username().equals(group.getOwner().getUsername()))) {
            throw new AccessException("Нет доступа к группе");
        }
        return group;
    }

    private GroupCourse requireAssignedCourse(StudyGroup group, UUID courseId) {
        if (courseId == null) {
            throw new ValidationException("Не задан курс");
        }
        return dataManager.unconstrained().load(GroupCourse.class)
                .query("select gc from uic_GroupCourse gc where gc.group.id = :g and gc.course.id = :c")
                .parameter("g", group.getId())
                .parameter("c", courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("group", FetchPlan.BASE)
                        .add("courseRevision", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new ValidationException("Курс не назначен группе"));
    }

    private void requireReporter() {
        if (!access.isAdmin() && !access.isTrainer() && !access.isDirector()) {
            throw new AccessException("Отчёт доступен преподавателю");
        }
    }

    private boolean isOverdue(@Nullable LocalDate dueDate) {
        return dueDate != null && today().isAfter(dueDate);
    }

    private LocalDate today() {
        return timeSource.now().toInstant().atZone(ZoneId.systemDefault()).toLocalDate();
    }

    private static String apiStatus(CourseProgressStatus status) {
        if (status == CourseProgressStatus.STARTED) {
            return "IN_PROGRESS";
        }
        return status == null ? CourseProgressStatus.NOT_STARTED.getId() : status.getId();
    }

    private String displayName(User user) {
        String first = user.getFirstName() == null ? "" : user.getFirstName().trim();
        String last = user.getLastName() == null ? "" : user.getLastName().trim();
        String joined = (first + " " + last).trim();
        return joined.isEmpty() ? user.getUsername() : joined;
    }

    private static String key(UUID studentId, UUID lessonId) {
        return studentId + ":" + lessonId;
    }

    private static String formatDecimal(double value) {
        if (Math.abs(value - Math.rint(value)) < 0.0000001) {
            return Long.toString(Math.round(value));
        }
        return String.format(Locale.US, "%.1f", value);
    }

    public record LessonColumn(UUID lessonId, String title, int sortOrder, @Nullable UUID publishedVersionId) {
    }

    public record LessonCell(UUID lessonId, LessonReportStatus status, @Nullable Integer bestTestScore,
                             int attemptsCount, @Nullable OffsetDateTime completedAt) {
    }

    public record StudentRow(UUID studentId, String username, String displayName, String courseStatus,
                             int completedLessons, int totalLessons, int progressPercent,
                             @Nullable LocalDate dueDate, boolean overdue, List<LessonCell> cells) {
    }

    public record ReportKpis(int totalStudents, int completedCount, int overdueCount, double averageCompletionPercent) {
    }

    public record HardestStep(@Nullable UUID lessonVersionId, String lessonTitle, int stepIndex, String stepId,
                              int attempts, double mistakeRate, int totalMistakes, double averageMistakes,
                              double averageDurationMs) {
    }

    public record CourseReport(StudyGroup group, Course course, GroupCourse groupCourse, List<LessonColumn> lessons,
                               List<StudentRow> students, ReportKpis kpis, List<HardestStep> hardestSteps) {
    }

    private static final class StepAgg {
        private final UUID lessonVersionId;
        private final String lessonTitle;
        private final int stepIndex;
        private final String stepId;
        private int attempts;
        private int attemptsWithMistakes;
        private int totalMistakes;
        private long durationSum;

        private StepAgg(UUID lessonVersionId, String lessonTitle, int stepIndex, String stepId) {
            this.lessonVersionId = lessonVersionId;
            this.lessonTitle = lessonTitle;
            this.stepIndex = stepIndex;
            this.stepId = stepId;
        }
    }
}
