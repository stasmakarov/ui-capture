package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

public enum CourseMaterialType implements EnumClass<String> {
    FILE("FILE"),
    LINK("LINK");

    private final String id;

    CourseMaterialType(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static CourseMaterialType fromId(String id) {
        for (CourseMaterialType value : values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
