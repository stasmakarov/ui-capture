package io.uitrainer.platform.security;

import io.uitrainer.platform.entity.*;
import io.jmix.security.model.EntityAttributePolicyAction;
import io.jmix.security.model.EntityPolicyAction;
import io.jmix.security.role.annotation.EntityAttributePolicy;
import io.jmix.security.role.annotation.EntityPolicy;
import io.jmix.security.role.annotation.ResourceRole;
import io.jmix.securityflowui.role.annotation.MenuPolicy;
import io.jmix.securityflowui.role.annotation.ViewPolicy;

/** Преподаватель: свои курсы, запись в студии и ЖЦ уроков. Экран токенов — у администратора. */
@ResourceRole(name = "Тренер", code = TrainerRole.CODE)
public interface TrainerRole {
    String CODE = "trainer";

    @EntityPolicy(entityClass = Lesson.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = Lesson.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void lesson();

    @EntityPolicy(entityClass = LessonVersion.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = LessonVersion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonVersion();

    @EntityPolicy(entityClass = LessonAsset.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = LessonAsset.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonAsset();

    @EntityPolicy(entityClass = StepRef.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = StepRef.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void stepRef();

    @EntityPolicy(entityClass = LifecycleTransition.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = LifecycleTransition.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void transition();

    @EntityPolicy(entityClass = StudioToken.class, actions = EntityPolicyAction.ALL)
    @EntityAttributePolicy(entityClass = StudioToken.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void studioToken();

    @EntityPolicy(entityClass = StudioTicket.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = StudioTicket.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void studioTicket();

    @EntityPolicy(entityClass = Course.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = Course.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void course();

    @EntityPolicy(entityClass = CourseCoauthor.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = CourseCoauthor.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void courseCoauthor();

    @EntityPolicy(entityClass = CourseSharedWith.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = CourseSharedWith.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void courseSharedWith();

    @EntityPolicy(entityClass = CourseRevision.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = CourseRevision.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void courseRevision();

    @EntityPolicy(entityClass = CourseRevisionLesson.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = CourseRevisionLesson.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void courseRevisionLesson();

    @EntityPolicy(entityClass = CourseMaterial.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = CourseMaterial.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void courseMaterial();

    @EntityPolicy(entityClass = User.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = User.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void user();

    @EntityPolicy(entityClass = StudyGroup.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = StudyGroup.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void studyGroup();

    @EntityPolicy(entityClass = GroupCourse.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = GroupCourse.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void groupCourse();

    @EntityPolicy(entityClass = GroupMember.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = GroupMember.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void groupMember();

    @EntityPolicy(entityClass = StudyGroupInvite.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE, EntityPolicyAction.DELETE})
    @EntityAttributePolicy(entityClass = StudyGroupInvite.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void studyGroupInvite();

    @EntityPolicy(entityClass = GroupCourseProgress.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupCourseProgress.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupCourseProgress();

    @EntityPolicy(entityClass = LessonAttempt.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonAttempt.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonAttempt();

    @EntityPolicy(entityClass = Attempt.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = Attempt.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void attempt();

    @EntityPolicy(entityClass = StepResult.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = StepResult.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void stepResult();

    @EntityPolicy(entityClass = LessonCompletion.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonCompletion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonCompletion();

    @EntityPolicy(entityClass = GroupRevisionMigration.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = GroupRevisionMigration.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void groupRevisionMigration();

    @ViewPolicy(viewIds = {PlatformViews.TRAINER_HOME, PlatformViews.LESSON_QUEUE, PlatformViews.LESSON_DETAIL, PlatformViews.LESSON_EDIT, PlatformViews.LESSON_PREVIEW, PlatformViews.LESSON_STEP_EDITOR, PlatformViews.COURSE_LIST, PlatformViews.COURSE_DETAIL, PlatformViews.COURSE_COAUTHOR_DETAIL, PlatformViews.COURSE_SHARED_WITH_DETAIL, PlatformViews.COURSE_REVISION_DETAIL, PlatformViews.COURSE_TEACHER_PICKER, PlatformViews.COURSE_MATERIAL_DETAIL, PlatformViews.GROUP_LIST, PlatformViews.GROUP_DETAIL, PlatformViews.GROUP_COURSE_DETAIL, PlatformViews.GROUP_MEMBER_DETAIL, PlatformViews.TRAINER_REPORT, PlatformViews.GROUP_REVISION_MIGRATION, PlatformViews.STUDENT_LIST, PlatformViews.STUDENT_DETAIL})
    @MenuPolicy(menuIds = {PlatformViews.TRAINER_HOME, PlatformViews.COURSE_LIST, PlatformViews.GROUP_LIST, PlatformViews.STUDENT_LIST, PlatformViews.TRAINER_REPORT})
    void views();
}
