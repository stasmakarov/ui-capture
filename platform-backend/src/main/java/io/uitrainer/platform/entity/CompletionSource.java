package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

public enum CompletionSource implements EnumClass<String> {
    ATTEMPT("ATTEMPT"),
    MANUAL("MANUAL"),
    MIGRATED("MIGRATED"),
    MIGRATION_CREDIT("MIGRATION_CREDIT");

    private final String id;

    CompletionSource(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static CompletionSource fromId(String id) {
        for (CompletionSource value : CompletionSource.values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
