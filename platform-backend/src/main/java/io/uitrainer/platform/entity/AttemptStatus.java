package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

public enum AttemptStatus implements EnumClass<String> {
    IN_PROGRESS("IN_PROGRESS"),
    FINISHED("FINISHED"),
    ABANDONED("ABANDONED");

    private final String id;

    AttemptStatus(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static AttemptStatus fromId(String id) {
        for (AttemptStatus value : AttemptStatus.values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
