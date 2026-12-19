package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

/** Решение по обновлённому уроку при переводе группы на новую ревизию. */
public enum MigrationDecision implements EnumClass<String> {
    CREDIT("CREDIT"),
    RETAKE("RETAKE");

    private final String id;

    MigrationDecision(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static MigrationDecision fromId(String id) {
        for (MigrationDecision value : values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
