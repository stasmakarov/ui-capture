package io.uitrainer.platform.security;

import io.jmix.security.role.annotation.JpqlRowLevelPolicy;
import io.jmix.security.role.annotation.RowLevelRole;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupCourseProgress;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.SelfEnrollment;
import io.uitrainer.platform.entity.StepResult;
import io.uitrainer.platform.entity.StudyGroup;

/** Студент видит только опубликованные уроки и их опубликованные версии. */
@RowLevelRole(name = "Студент: только опубликованное", code = StudentPublishedRole.CODE)
public interface StudentPublishedRole {
    String CODE = "student-published";

    @JpqlRowLevelPolicy(entityClass = Lesson.class, where = "{E}.status = 'PUBLISHED'")
    void lesson();

    @JpqlRowLevelPolicy(entityClass = LessonVersion.class, where = "{E}.lesson.status = 'PUBLISHED' and ("
            + "{E}.lesson.publishedVersion.id = {E}.id "
            + "or {E}.id in (select a.lessonVersion.id from uic_LessonAttempt a where a.student.username = :current_user_username) "
            + "or {E}.id in (select a.lessonVersion.id from uic_Attempt a where a.student.username = :current_user_username))")
    void lessonVersion();

    @JpqlRowLevelPolicy(entityClass = StudyGroup.class,
            where = "{E}.status = 'ACTIVE' and {E}.id in (select m.group.id from uic_GroupMember m where m.student.username = :current_user_username)")
    void studyGroup();

    @JpqlRowLevelPolicy(entityClass = GroupMember.class, where = "{E}.student.username = :current_user_username")
    void groupMember();

    @JpqlRowLevelPolicy(entityClass = GroupCourse.class,
            where = "{E}.group.status = 'ACTIVE' and {E}.group.id in (select m.group.id from uic_GroupMember m where m.student.username = :current_user_username)")
    void groupCourse();

    @JpqlRowLevelPolicy(entityClass = GroupCourseProgress.class, where = "{E}.student.username = :current_user_username")
    void groupCourseProgress();

    @JpqlRowLevelPolicy(entityClass = LessonAttempt.class, where = "{E}.student.username = :current_user_username")
    void lessonAttempt();

    @JpqlRowLevelPolicy(entityClass = Attempt.class, where = "{E}.student.username = :current_user_username")
    void attempt();

    @JpqlRowLevelPolicy(entityClass = StepResult.class, where = "{E}.attempt.student.username = :current_user_username")
    void stepResult();

    @JpqlRowLevelPolicy(entityClass = LessonCompletion.class, where = "{E}.student.username = :current_user_username")
    void lessonCompletion();

    @JpqlRowLevelPolicy(entityClass = Course.class,
            where = "{E}.id in (select gc.course.id from uic_GroupCourse gc, uic_GroupMember m "
                    + "where gc.group = m.group and m.student.username = :current_user_username and gc.group.status = 'ACTIVE')"
                    + " or {E}.id in (select se.course.id from uic_SelfEnrollment se where se.student.username = :current_user_username)")
    void course();

    @JpqlRowLevelPolicy(entityClass = CourseRevision.class,
            where = "{E}.status = 'PUBLISHED' and ({E}.course.id in (select gc.course.id from uic_GroupCourse gc, uic_GroupMember m "
                    + "where gc.group = m.group and m.student.username = :current_user_username and gc.group.status = 'ACTIVE')"
                    + " or {E}.course.id in (select se.course.id from uic_SelfEnrollment se where se.student.username = :current_user_username))")
    void courseRevision();

    @JpqlRowLevelPolicy(entityClass = CourseRevisionLesson.class,
            where = "{E}.courseRevision.status = 'PUBLISHED' and ({E}.courseRevision.course.id in "
                    + "(select gc.course.id from uic_GroupCourse gc, uic_GroupMember m "
                    + "where gc.group = m.group and m.student.username = :current_user_username and gc.group.status = 'ACTIVE')"
                    + " or {E}.courseRevision.course.id in (select se.course.id from uic_SelfEnrollment se where se.student.username = :current_user_username))")
    void courseRevisionLesson();

    @JpqlRowLevelPolicy(entityClass = SelfEnrollment.class, where = "{E}.student.username = :current_user_username")
    void selfEnrollment();

    @JpqlRowLevelPolicy(entityClass = CourseMaterial.class,
            where = "{E}.course.id in (select gc.course.id from uic_GroupCourse gc, uic_GroupMember m "
                    + "where gc.group = m.group and m.student.username = :current_user_username and gc.group.status = 'ACTIVE')"
                    + " or {E}.course.id in (select se.course.id from uic_SelfEnrollment se where se.student.username = :current_user_username)"
                    + " or ({E}.course.publicAccess = true and {E}.course.status = 'PUBLISHED')")
    void courseMaterial();
}
