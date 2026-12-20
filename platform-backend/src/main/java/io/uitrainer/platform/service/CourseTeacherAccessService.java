package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseCoauthor;
import io.uitrainer.platform.entity.CourseSharedWith;
import io.uitrainer.platform.entity.CourseSharing;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.view.course.CourseTeacherRow;
import org.springframework.stereotype.Service;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * Собирает и применяет единую таблицу преподавателей к {@code Course.owner},
 * {@code Course.coauthors}, {@code Course.sharedWith} и {@code Course.sharing}.
 */
@Service
public class CourseTeacherAccessService {

    private final DataManager dataManager;

    public CourseTeacherAccessService(DataManager dataManager) {
        this.dataManager = dataManager;
    }

    public List<CourseTeacherRow> rowsOf(Course course) {
        Map<UUID, CourseTeacherRow> rows = new LinkedHashMap<>();
        if (course.getOwner() != null && course.getOwner().getId() != null) {
            CourseTeacherRow owner = row(course.getOwner());
            owner.setOwner(true);
            owner.setCoauthor(true);
            rows.put(course.getOwner().getId(), owner);
        }
        if (course.getCoauthors() != null) {
            for (CourseCoauthor coauthor : course.getCoauthors()) {
                if (coauthor.getTrainer() == null || coauthor.getTrainer().getId() == null) {
                    continue;
                }
                CourseTeacherRow row = rows.computeIfAbsent(coauthor.getTrainer().getId(), id -> row(coauthor.getTrainer()));
                if (!Boolean.TRUE.equals(row.getOwner())) {
                    row.setCoauthor(true);
                }
            }
        }
        if (course.getSharedWith() != null) {
            for (CourseSharedWith shared : course.getSharedWith()) {
                if (shared.getTrainer() == null || shared.getTrainer().getId() == null) {
                    continue;
                }
                rows.computeIfAbsent(shared.getTrainer().getId(), id -> row(shared.getTrainer()));
            }
        }
        return new ArrayList<>(rows.values());
    }

    public void apply(Course course, List<CourseTeacherRow> rows, boolean availableToAllTeachers) {
        CourseTeacherRow ownerRow = rows.stream()
                .filter(row -> Boolean.TRUE.equals(row.getOwner()))
                .findFirst()
                .orElseThrow(() -> new ValidationException("У курса должен быть владелец"));
        if (ownerRow.getTrainer() == null) {
            throw new ValidationException("У курса должен быть владелец");
        }
        course.setOwner(ownerRow.getTrainer());

        List<CourseCoauthor> coauthors = course.getCoauthors() == null
                ? new ArrayList<>() : new ArrayList<>(course.getCoauthors());
        List<CourseSharedWith> sharedWith = course.getSharedWith() == null
                ? new ArrayList<>() : new ArrayList<>(course.getSharedWith());

        Map<UUID, CourseTeacherRow> byTrainer = new LinkedHashMap<>();
        for (CourseTeacherRow row : rows) {
            if (row.getTrainer() == null || row.getTrainer().getId() == null) {
                continue;
            }
            byTrainer.put(row.getTrainer().getId(), row);
        }

        coauthors.removeIf(existing -> existing.getTrainer() == null
                || !byTrainer.containsKey(existing.getTrainer().getId())
                || Boolean.TRUE.equals(byTrainer.get(existing.getTrainer().getId()).getOwner())
                || !Boolean.TRUE.equals(byTrainer.get(existing.getTrainer().getId()).getCoauthor()));
        sharedWith.removeIf(existing -> existing.getTrainer() == null
                || !byTrainer.containsKey(existing.getTrainer().getId())
                || Boolean.TRUE.equals(byTrainer.get(existing.getTrainer().getId()).getOwner())
                || Boolean.TRUE.equals(byTrainer.get(existing.getTrainer().getId()).getCoauthor()));

        for (CourseTeacherRow row : byTrainer.values()) {
            UUID trainerId = row.getTrainer().getId();
            if (Boolean.TRUE.equals(row.getOwner())) {
                continue;
            }
            if (Boolean.TRUE.equals(row.getCoauthor())) {
                if (coauthors.stream().noneMatch(item -> sameTrainer(item.getTrainer(), trainerId))) {
                    CourseCoauthor created = dataManager.create(CourseCoauthor.class);
                    created.setCourse(course);
                    created.setTrainer(row.getTrainer());
                    coauthors.add(created);
                }
            } else if (sharedWith.stream().noneMatch(item -> sameTrainer(item.getTrainer(), trainerId))) {
                CourseSharedWith created = dataManager.create(CourseSharedWith.class);
                created.setCourse(course);
                created.setTrainer(row.getTrainer());
                sharedWith.add(created);
            }
        }

        course.setCoauthors(coauthors);
        course.setSharedWith(sharedWith);
        if (availableToAllTeachers) {
            course.setSharing(CourseSharing.ALL_TEACHERS);
        } else if (sharedWith.stream().anyMatch(item -> item.getTrainer() != null)) {
            course.setSharing(CourseSharing.SELECTED);
        } else {
            course.setSharing(CourseSharing.NONE);
        }
    }

    public Course reload(UUID courseId) {
        return dataManager.load(Course.class)
                .id(courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE)
                        .add("owner", FetchPlan.INSTANCE_NAME)
                        .add("coauthors", cp -> cp.addFetchPlan(FetchPlan.BASE).add("trainer", FetchPlan.INSTANCE_NAME))
                        .add("sharedWith", sp -> sp.addFetchPlan(FetchPlan.BASE).add("trainer", FetchPlan.INSTANCE_NAME)))
                .one();
    }

    private CourseTeacherRow row(User trainer) {
        CourseTeacherRow row = dataManager.create(CourseTeacherRow.class);
        row.setTrainer(trainer);
        row.setOwner(false);
        row.setCoauthor(false);
        return row;
    }

    private static boolean sameTrainer(User trainer, UUID id) {
        return trainer != null && Objects.equals(trainer.getId(), id);
    }
}
