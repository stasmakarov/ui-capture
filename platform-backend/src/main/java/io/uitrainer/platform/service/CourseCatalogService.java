package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.User;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Список, карточка, создание и правка курса для REST студии. */
@Service
public class CourseCatalogService {

    private final DataManager dataManager;
    private final CourseAccessService courseAccess;
    private final CurrentUserAccess access;

    public CourseCatalogService(DataManager dataManager, CourseAccessService courseAccess, CurrentUserAccess access) {
        this.dataManager = dataManager;
        this.courseAccess = courseAccess;
        this.access = access;
    }

    public record CourseWrite(
            @Nullable String title,
            @Nullable String code,
            @Nullable String description,
            @Nullable Boolean containsSensitiveData
    ) {
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> listEditable() {
        List<Course> courses = dataManager.load(Course.class)
                .query("select c from uic_Course c order by c.title")
                .fetchPlan(FetchPlan.BASE)
                .list();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Course course : courses) {
            if (courseAccess.canEdit(course)) {
                out.add(toJson(course));
            }
        }
        return out;
    }

    @Transactional(readOnly = true)
    public Map<String, Object> getEditable(UUID id) {
        return toJson(loadEditable(id));
    }

    @Transactional
    public Map<String, Object> create(CourseWrite body) {
        CourseConfidentiality.requireChosen(body == null ? null : body.containsSensitiveData());
        String title = requiredText(body.title(), "Укажите название курса");
        String code = requiredText(body.code(), "Укажите код курса");
        if (codeTaken(code, null)) {
            throw new ValidationException("Курс с таким кодом уже существует");
        }
        Course course = dataManager.create(Course.class);
        course.setTitle(title);
        course.setCode(code);
        course.setDescription(blankToNull(body.description()));
        course.setContainsSensitiveData(body.containsSensitiveData());
        course.setPublicAccess(false);
        course.setSharing(CourseSharing.NONE);
        course.setOwner(currentUser());
        return toJson(dataManager.save(course));
    }

    @Transactional
    public Map<String, Object> update(UUID id, CourseWrite body) {
        CourseConfidentiality.requireChosen(body == null ? null : body.containsSensitiveData());
        Course course = loadEditable(id);
        if (course.getStatus() == io.uitrainer.platform.entity.CourseStatus.ARCHIVED) {
            throw new ConflictException(CourseLifecycleService.ARCHIVED_READ_ONLY);
        }
        if (body.title() != null) {
            course.setTitle(requiredText(body.title(), "Укажите название курса"));
        }
        if (body.code() != null) {
            String code = requiredText(body.code(), "Укажите код курса");
            if (codeTaken(code, course.getId())) {
                throw new ValidationException("Курс с таким кодом уже существует");
            }
            course.setCode(code);
        }
        if (body.description() != null) {
            course.setDescription(blankToNull(body.description()));
        }
        course.setContainsSensitiveData(body.containsSensitiveData());
        return toJson(dataManager.save(course));
    }

    public static Map<String, Object> toJson(Course course) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("id", course.getId());
        out.put("title", course.getTitle());
        out.put("code", course.getCode());
        out.put("description", course.getDescription());
        out.put("containsSensitiveData", course.getContainsSensitiveData());
        return out;
    }

    private Course loadEditable(UUID id) {
        Course course = dataManager.load(Course.class)
                .id(id)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .optional()
                .orElseThrow(() -> new AccessException("Курс не найден"));
        if (!courseAccess.canEdit(course)) {
            throw new AccessException("Курс недоступен для записи");
        }
        return course;
    }

    private boolean codeTaken(String code, @Nullable UUID exceptId) {
        var query = dataManager.unconstrained().loadValue(
                        "select count(c) from uic_Course c where c.code = :code"
                                + (exceptId == null ? "" : " and c.id <> :id"),
                        Long.class)
                .parameter("code", code);
        if (exceptId != null) {
            query = query.parameter("id", exceptId);
        }
        Long count = query.one();
        return count != null && count > 0;
    }

    private User currentUser() {
        return dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", access.username())
                .one();
    }

    private static String requiredText(@Nullable String value, String message) {
        if (value == null || value.isBlank()) {
            throw new ValidationException(message);
        }
        return value.trim();
    }

    @Nullable
    private static String blankToNull(@Nullable String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }
}
