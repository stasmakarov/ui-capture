package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

public enum AttemptMode implements EnumClass<String> {
    SHOW("SHOW"),
    TRY("TRY"),
    TEST("TEST");

    private final String id;

    AttemptMode(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static AttemptMode fromId(String id) {
        for (AttemptMode value : AttemptMode.values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
