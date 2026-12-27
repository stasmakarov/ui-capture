package io.uitrainer.platform.security;

import io.jmix.security.model.EntityAttributePolicyAction;
import io.jmix.security.model.EntityPolicyAction;
import io.jmix.security.role.annotation.EntityAttributePolicy;
import io.jmix.security.role.annotation.EntityPolicy;
import io.jmix.security.role.annotation.ResourceRole;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.jmix.securityflowui.role.annotation.MenuPolicy;
import io.jmix.securityflowui.role.annotation.ViewPolicy;
import io.uitrainer.platform.entity.Attempt;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseCoauthor;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseRevision;
import io.uitrainer.platform.entity.CourseRevisionLesson;
import io.uitrainer.platform.entity.CourseSharedWith;
import io.uitrainer.platform.entity.GroupCourse;
import io.uitrainer.platform.entity.GroupCourseProgress;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupRevisionMigration;
import io.uitrainer.platform.entity.Lesson;
import io.uitrainer.platform.entity.LessonAttempt;
import io.uitrainer.platform.entity.LessonCompletion;
import io.uitrainer.platform.entity.LessonVersion;
import io.uitrainer.platform.entity.StepResult;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.StudyGroupInvite;
import io.uitrainer.platform.entity.User;

/** Директор: все преподаватели и их курсы, только просмотр. Без ролей, токенов и записи в студии. */
@ResourceRole(name = "Директор", code = DirectorRole.CODE)
public interface DirectorRole {
    String CODE = "director";

    @EntityPolicy(entityClass = User.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = User.class, attributes = {"id", "version", "username", "firstName", "lastName", "email", "phone", "active", "timeZoneId"}, action = EntityAttributePolicyAction.VIEW)
    void user();

    @EntityPolicy(entityClass = RoleAssignmentEntity.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = RoleAssignmentEntity.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void roleAssignment();

    @EntityPolicy(entityClass = Course.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = Course.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void course();

    @EntityPolicy(entityClass = CourseCoauthor.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseCoauthor.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseCoauthor();

    @EntityPolicy(entityClass = CourseSharedWith.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseSharedWith.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseSharedWith();

    @EntityPolicy(entityClass = CourseRevision.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = CourseRevision.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseRevision();

    @EntityPolicy(entityClass = CourseRevisionLesson.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseRevisionLesson.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseRevisionLesson();

    @EntityPolicy(entityClass = CourseMaterial.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseMaterial.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseMaterial();

    @EntityPolicy(entityClass = Lesson.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = Lesson.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lesson();

    @EntityPolicy(entityClass = io.uitrainer.platform.entity.LifecycleTransition.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = io.uitrainer.platform.entity.LifecycleTransition.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void transition();

    @EntityPolicy(entityClass = LessonVersion.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonVersion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonVersion();

    @EntityPolicy(entityClass = StudyGroup.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = StudyGroup.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void studyGroup();

    @EntityPolicy(entityClass = GroupCourse.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupCourse.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupCourse();

    @EntityPolicy(entityClass = GroupMember.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupMember.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupMember();

    @EntityPolicy(entityClass = StudyGroupInvite.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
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

    @EntityPolicy(entityClass = GroupRevisionMigration.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = GroupRevisionMigration.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void groupRevisionMigration();

    @ViewPolicy(viewIds = {PlatformViews.DIRECTOR_HOME, PlatformViews.TEACHER_COURSES, PlatformViews.COURSE_DETAIL, PlatformViews.COURSE_COAUTHOR_DETAIL, PlatformViews.COURSE_SHARED_WITH_DETAIL, PlatformViews.COURSE_REVISION_DETAIL, PlatformViews.COURSE_MATERIAL_DETAIL, PlatformViews.GROUP_LIST, PlatformViews.GROUP_DETAIL, PlatformViews.GROUP_COURSE_DETAIL, PlatformViews.GROUP_MEMBER_DETAIL, PlatformViews.TRAINER_REPORT, PlatformViews.GROUP_REVISION_MIGRATION, PlatformViews.REVIEW_QUEUE, PlatformViews.LESSON_DETAIL, PlatformViews.LESSON_PREVIEW, PlatformViews.LESSON_STEP_EDITOR, PlatformViews.COURSE_LIST})
    @MenuPolicy(menuIds = {PlatformViews.DIRECTOR_HOME, PlatformViews.GROUP_LIST, PlatformViews.TRAINER_REPORT, PlatformViews.REVIEW_QUEUE, PlatformViews.COURSE_LIST})
    void views();
}
