package io.uitrainer.platform;

import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.service.CourseConfidentiality;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CourseConfidentialityTest {

    @Test
    void entityKeepsUnsetNullAndExplicitChoice() {
        Course course = new Course();
        assertThat(course.getContainsSensitiveData()).isNull();
        course.setContainsSensitiveData(true);
        assertThat(course.getContainsSensitiveData()).isTrue();
        course.setContainsSensitiveData(false);
        assertThat(course.getContainsSensitiveData()).isFalse();
        course.setContainsSensitiveData(null);
        assertThat(course.getContainsSensitiveData()).isNull();
    }

    @Test
    void createAndUpdateRequireExplicitChoice() {
        assertThat(CourseConfidentiality.isChosen(null)).isFalse();
        assertThat(CourseConfidentiality.isChosen(true)).isTrue();
        assertThat(CourseConfidentiality.isChosen(false)).isTrue();
        assertThatThrownBy(() -> CourseConfidentiality.requireChosen(null))
                .isInstanceOf(ValidationException.class)
                .hasMessage(CourseConfidentiality.REQUIRED_MESSAGE);
        assertThatCode(() -> CourseConfidentiality.requireChosen(true)).doesNotThrowAnyException();
        assertThatCode(() -> CourseConfidentiality.requireChosen(false)).doesNotThrowAnyException();
    }
}
