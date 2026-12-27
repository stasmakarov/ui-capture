package io.uitrainer.platform.security;

import io.uitrainer.platform.entity.*;
import io.jmix.security.model.EntityAttributePolicyAction;
import io.jmix.security.model.EntityPolicyAction;
import io.jmix.security.role.annotation.EntityAttributePolicy;
import io.jmix.security.role.annotation.EntityPolicy;
import io.jmix.security.role.annotation.ResourceRole;
import io.jmix.securityflowui.role.annotation.MenuPolicy;
import io.jmix.securityflowui.role.annotation.ViewPolicy;

/** Студент: пока нет портала — только опубликованные уроки, без черновиков и проверки. */
@ResourceRole(name = "Студент", code = StudentRole.CODE)
public interface StudentRole {
    String CODE = "student";

    @EntityPolicy(entityClass = Lesson.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = Lesson.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lesson();

    @EntityPolicy(entityClass = LessonVersion.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonVersion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonVersion();

    @EntityPolicy(entityClass = LessonAsset.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonAsset.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonAsset();

    @EntityPolicy(entityClass = User.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = User.class, attributes = {"id", "username", "firstName", "lastName", "email"}, action = EntityAttributePolicyAction.VIEW)
    void user();

    @EntityPolicy(entityClass = Course.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = Course.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void course();

    @EntityPolicy(entityClass = CourseRevision.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseRevision.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseRevision();

    @EntityPolicy(entityClass = CourseRevisionLesson.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseRevisionLesson.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseRevisionLesson();

    @EntityPolicy(entityClass = CourseMaterial.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseMaterial.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseMaterial();

    @EntityPolicy(entityClass = StudyGroup.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = StudyGroup.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void studyGroup();

    @EntityPolicy(entityClass = GroupCourse.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupCourse.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupCourse();

    @EntityPolicy(entityClass = GroupMember.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupMember.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupMember();

    @EntityPolicy(entityClass = GroupCourseProgress.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupCourseProgress.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupCourseProgress();

    @EntityPolicy(entityClass = LessonAttempt.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.CREATE, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = LessonAttempt.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void lessonAttempt();

    @EntityPolicy(entityClass = Attempt.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.CREATE, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = Attempt.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void attempt();

    @EntityPolicy(entityClass = StepResult.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.CREATE, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = StepResult.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void stepResult();

    @EntityPolicy(entityClass = LessonCompletion.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonCompletion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonCompletion();

    @EntityPolicy(entityClass = SelfEnrollment.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.CREATE})
    @EntityAttributePolicy(entityClass = SelfEnrollment.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void selfEnrollment();

    @ViewPolicy(viewIds = {PlatformViews.STUDENT_HOME, PlatformViews.STUDENT_GROUP, PlatformViews.STUDENT_COURSE, PlatformViews.LESSON_PREVIEW})
    @MenuPolicy(menuIds = PlatformViews.STUDENT_HOME)
    void views();
}
