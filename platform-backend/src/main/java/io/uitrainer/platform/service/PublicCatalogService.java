package io.uitrainer.platform.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileStorageLocator;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseStatus;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.entity.LessonStatus;
import io.uitrainer.platform.entity.LessonVersion;
import org.springframework.stereotype.Service;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Публичный каталог {@code /free}: опубликованные курсы с {@code publicAccess} и хотя бы одним опубликованным уроком.
 * Черновики, архив, персональные данные учеников и закрытые курсы не отдаются.
 */
@Service
public class PublicCatalogService {

    /** Служебный идентификатор подписи файлов публичного урока, не пользователь платформы. */
    public static final UUID PUBLIC_ASSET_USER = UUID.fromString("00000000-0000-4000-8000-000000000001");

    private final DataManager dataManager;
    private final CourseRevisionService courseRevisions;
    private final FileStorageLocator fileStorageLocator;
    private final AssetSignatureService signatures;
    private final CourseMaterialService courseMaterials;
    private final ObjectMapper mapper = new ObjectMapper().findAndRegisterModules();

    public PublicCatalogService(DataManager dataManager, CourseRevisionService courseRevisions,
                                FileStorageLocator fileStorageLocator, AssetSignatureService signatures,
                                CourseMaterialService courseMaterials) {
        this.dataManager = dataManager;
        this.courseRevisions = courseRevisions;
        this.fileStorageLocator = fileStorageLocator;
        this.signatures = signatures;
        this.courseMaterials = courseMaterials;
    }

    public List<Map<String, Object>> listCourses() {
        List<Course> courses = dataManager.unconstrained().load(Course.class)
                .query("select c from uic_Course c where c.publicAccess = true and c.status = :st order by c.title")
                .parameter("st", CourseStatus.PUBLISHED.getId())
                .fetchPlan(FetchPlan.BASE)
                .list();
        List<Map<String, Object>> result = new ArrayList<>();
        for (Course course : courses) {
            List<PublicLesson> lessons = publishedLessons(course);
            if (lessons.isEmpty()) {
                continue;
            }
            result.add(courseSummary(course, lessons.size()));
        }
        return result;
    }

    public Map<String, Object> course(UUID courseId) {
        Course course = requirePublicCourse(courseId);
        List<PublicLesson> lessons = publishedLessons(course);
        if (lessons.isEmpty()) {
            throw new AccessException("Курс не найден");
        }
        Map<String, Object> out = courseSummary(course, lessons.size());
        List<Map<String, Object>> rows = new ArrayList<>();
        for (PublicLesson lesson : lessons) {
            rows.add(lessonRow(lesson));
        }
        out.put("lessons", rows);
        out.put("materials", courseMaterials.publicDtos(course.getId()));
        return out;
    }

    public Map<String, Object> lesson(UUID lessonId) {
        PublicLesson published = requirePublicLesson(lessonId);
        LessonVersion version = published.version();
        Map<String, Object> out = lessonRow(published);
        out.put("content", parseJson(version.getContent()));
        out.put("manifest", parseJson(version.getManifest()));
        AssetSignatureService.SignedAsset token = signatures.issue(version.getId(), PUBLIC_ASSET_USER);
        out.put("assetToken", tokenPayload(token));
        List<Map<String, Object>> assets = new ArrayList<>();
        for (LessonAsset asset : assetsOf(version.getId())) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("path", asset.getPath());
            row.put("url", publicFileUrl(version.getId(), asset.getPath(), token));
            assets.add(row);
        }
        out.put("assets", assets);
        return out;
    }

    public LessonVersion requirePublicVersion(UUID versionId) {
        LessonVersion version = dataManager.unconstrained().load(LessonVersion.class)
                .id(versionId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE)
                                .add("course", FetchPlan.BASE)
                                .add("publishedVersion", FetchPlan.BASE)))
                .optional()
                .orElseThrow(() -> new AccessException("Урок не найден"));
        PublicLesson published = requirePublicLesson(version.getLesson().getId());
        if (!published.version().getId().equals(version.getId())) {
            throw new AccessException("Урок не найден");
        }
        return version;
    }

    public void assertPublicSignedAccess(UUID versionId, UUID userId, long exp, String sig) {
        if (!PUBLIC_ASSET_USER.equals(userId)) {
            throw new AccessException("Подпись файла недействительна");
        }
        signatures.verify(versionId, userId, exp, sig);
        requirePublicVersion(versionId);
    }

    public LessonAsset loadAsset(UUID versionId, String path) {
        String normalized = signatures.normalizePath(path);
        signatures.rejectTraversal(path.startsWith("/") ? path.substring(1) : path);
        return dataManager.unconstrained().load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v and a.path = :p")
                .parameter("v", versionId)
                .parameter("p", normalized)
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElse(null);
    }

    public InputStream openAsset(LessonAsset asset) {
        return fileStorageLocator.getDefault().openStream(asset.getFile());
    }

    public String contentType(LessonAsset asset) {
        if (asset.getMime() != null && !asset.getMime().isBlank()) {
            return asset.getMime();
        }
        return LessonAssetMime.of(asset.getPath());
    }

    private Course requirePublicCourse(UUID courseId) {
        if (courseId == null) {
            throw new ValidationException("Не задан идентификатор курса");
        }
        Course course = dataManager.unconstrained().load(Course.class)
                .id(courseId)
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .orElseThrow(() -> new AccessException("Курс не найден"));
        if (!Boolean.TRUE.equals(course.getPublicAccess())
                || course.getStatus() != CourseStatus.PUBLISHED) {
            throw new AccessException("Курс не найден");
        }
        return course;
    }

    private PublicLesson requirePublicLesson(UUID lessonId) {
        if (lessonId == null) {
            throw new ValidationException("Не задан идентификатор урока");
        }
        Lesson lesson = dataManager.unconstrained().load(Lesson.class)
                .id(lessonId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("course", FetchPlan.BASE)
                        .add("publishedVersion", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Урок не найден"));
        Course course = lesson.getCourse();
        if (course == null) {
            throw new AccessException("Урок не найден");
        }
        requirePublicCourse(course.getId());
        for (PublicLesson published : publishedLessons(course)) {
            if (published.lesson().getId().equals(lesson.getId())) {
                return published;
            }
        }
        throw new AccessException("Урок не найден");
    }

    private List<PublicLesson> publishedLessons(Course course) {
        CourseRevision latest = courseRevisions.latestPublished(course.getId());
        List<PublicLesson> result = new ArrayList<>();
        if (latest != null) {
            List<CourseRevisionLesson> rows = dataManager.unconstrained().load(CourseRevisionLesson.class)
                    .query("select l from uic_CourseRevisionLesson l where l.courseRevision.id = :r order by l.sortOrder")
                    .parameter("r", latest.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                            .add("lessonVersion", vp -> vp.addFetchPlan(FetchPlan.BASE)
                                    .add("lesson", lp -> lp.addFetchPlan(FetchPlan.BASE)
                                            .add("publishedVersion", FetchPlan.BASE))))
                    .list();
            for (CourseRevisionLesson row : rows) {
                LessonVersion version = row.getLessonVersion();
                Lesson lesson = version == null ? null : version.getLesson();
                if (lesson == null || version == null) {
                    continue;
                }
                if (lesson.getStatus() != LessonStatus.PUBLISHED || lesson.getPublishedVersion() == null) {
                    continue;
                }
                result.add(new PublicLesson(lesson, version, row.getSortOrder() == null ? 0 : row.getSortOrder()));
            }
        }
        if (result.isEmpty()) {
            List<Lesson> lessons = dataManager.unconstrained().load(Lesson.class)
                    .query("select l from uic_Lesson l where l.course.id = :c and l.status = :st "
                            + "order by l.sortOrder, l.createdDate")
                    .parameter("c", course.getId())
                    .parameter("st", LessonStatus.PUBLISHED.getId())
                    .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("publishedVersion", FetchPlan.BASE))
                    .list();
            for (Lesson lesson : lessons) {
                if (lesson.getPublishedVersion() == null) {
                    continue;
                }
                result.add(new PublicLesson(lesson, lesson.getPublishedVersion(),
                        lesson.getSortOrder() == null ? 0 : lesson.getSortOrder()));
            }
        }
        result.sort(Comparator.comparingInt(PublicLesson::sortOrder)
                .thenComparing(item -> item.lesson().getTitle(), Comparator.nullsLast(String::compareTo)));
        return result;
    }

    private List<LessonAsset> assetsOf(UUID versionId) {
        return dataManager.unconstrained().load(LessonAsset.class)
                .query("select a from uic_LessonAsset a where a.lessonVersion.id = :v order by a.path")
                .parameter("v", versionId)
                .fetchPlan(FetchPlan.BASE)
                .list();
    }

    private Map<String, Object> courseSummary(Course course, int lessonCount) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("courseId", course.getId());
        out.put("title", course.getTitle());
        out.put("description", course.getDescription());
        out.put("code", course.getCode());
        out.put("totalLessons", lessonCount);
        return out;
    }

    private Map<String, Object> lessonRow(PublicLesson lesson) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("lessonId", lesson.lesson().getId());
        row.put("title", lesson.lesson().getTitle());
        row.put("sortOrder", lesson.sortOrder());
        row.put("publishedVersionId", lesson.version().getId());
        row.put("stepCount", lesson.version().getStepCount());
        row.put("effectivePassScore", lesson.version().getDefaultPassScore() == null
                ? AttemptService.SYSTEM_DEFAULT_PASS_SCORE
                : lesson.version().getDefaultPassScore());
        return row;
    }

    private Map<String, Object> tokenPayload(AssetSignatureService.SignedAsset token) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("uid", token.userId());
        out.put("exp", token.exp());
        out.put("sig", token.sig());
        out.put("query", token.query());
        return out;
    }

    private String publicFileUrl(UUID versionId, String path, AssetSignatureService.SignedAsset token) {
        String encoded = path.startsWith("/") ? path.substring(1) : path;
        return "/api/v1/public/lesson-versions/" + versionId + "/files/" + encoded + "?" + token.query();
    }

    private Object parseJson(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            JsonNode node = mapper.readTree(raw);
            return mapper.convertValue(node, Object.class);
        } catch (Exception e) {
            return raw;
        }
    }

    private record PublicLesson(Lesson lesson, LessonVersion version, int sortOrder) {
    }
}
