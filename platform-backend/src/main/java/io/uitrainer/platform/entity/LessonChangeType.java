package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

/** Как урок текущей ревизии группы соотносится с целевой. */
public enum LessonChangeType implements EnumClass<String> {
    UNCHANGED("UNCHANGED"),
    UPDATED("UPDATED"),
    ADDED("ADDED"),
    REMOVED("REMOVED");

    private final String id;

    LessonChangeType(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static LessonChangeType fromId(String id) {
        for (LessonChangeType value : values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
