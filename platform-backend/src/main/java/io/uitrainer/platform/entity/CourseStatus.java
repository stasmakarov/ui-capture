package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

public enum CourseStatus implements EnumClass<String> {
    DRAFT("DRAFT"),
    REVIEW("REVIEW"),
    PUBLISHED("PUBLISHED"),
    ARCHIVED("ARCHIVED");

    private final String id;

    CourseStatus(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static CourseStatus fromId(String id) {
        for (CourseStatus value : values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
