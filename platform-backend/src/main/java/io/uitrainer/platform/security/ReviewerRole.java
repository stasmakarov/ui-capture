package io.uitrainer.platform.security;

import io.uitrainer.platform.entity.*;
import io.jmix.security.model.EntityAttributePolicyAction;
import io.jmix.security.model.EntityPolicyAction;
import io.jmix.security.role.annotation.EntityAttributePolicy;
import io.jmix.security.role.annotation.EntityPolicy;
import io.jmix.security.role.annotation.ResourceRole;
import io.jmix.securityflowui.role.annotation.MenuPolicy;
import io.jmix.securityflowui.role.annotation.ViewPolicy;

/** Проверяющий: видит все уроки, одобряет или возвращает с комментарием. */
@ResourceRole(name = "Проверяющий", code = ReviewerRole.CODE)
public interface ReviewerRole {
    String CODE = "reviewer";

    @EntityPolicy(entityClass = Lesson.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = Lesson.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void lesson();

    @EntityPolicy(entityClass = LessonVersion.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonVersion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonVersion();

    @EntityPolicy(entityClass = LessonAsset.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonAsset.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonAsset();

    @EntityPolicy(entityClass = StepRef.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = StepRef.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void stepRef();

    @EntityPolicy(entityClass = LifecycleTransition.class, actions = {EntityPolicyAction.CREATE, EntityPolicyAction.READ})
    @EntityAttributePolicy(entityClass = LifecycleTransition.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void transition();

    @EntityPolicy(entityClass = Course.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = Course.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void course();

    @EntityPolicy(entityClass = CourseRevision.class, actions = {EntityPolicyAction.READ, EntityPolicyAction.UPDATE})
    @EntityAttributePolicy(entityClass = CourseRevision.class, attributes = "*", action = EntityAttributePolicyAction.MODIFY)
    void courseRevision();

    @EntityPolicy(entityClass = CourseRevisionLesson.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseRevisionLesson.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseRevisionLesson();

    @EntityPolicy(entityClass = CourseMaterial.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = CourseMaterial.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void courseMaterial();

    @EntityPolicy(entityClass = User.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = User.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void user();

    @EntityPolicy(entityClass = Attempt.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = Attempt.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void attempt();

    @EntityPolicy(entityClass = StepResult.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = StepResult.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void stepResult();

    @EntityPolicy(entityClass = LessonCompletion.class, actions = EntityPolicyAction.READ)
    @EntityAttributePolicy(entityClass = LessonCompletion.class, attributes = "*", action = EntityAttributePolicyAction.VIEW)
    void lessonCompletion();

    @ViewPolicy(viewIds = {PlatformViews.REVIEW_QUEUE, PlatformViews.LESSON_DETAIL, PlatformViews.LESSON_PREVIEW, PlatformViews.LESSON_STEP_EDITOR, PlatformViews.COURSE_LIST, PlatformViews.COURSE_DETAIL, PlatformViews.COURSE_REVISION_DETAIL, PlatformViews.COURSE_MATERIAL_DETAIL})
    @MenuPolicy(menuIds = {PlatformViews.REVIEW_QUEUE, PlatformViews.COURSE_LIST})
    void views();
}
