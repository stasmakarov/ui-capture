package io.uitrainer.platform.entity;

import io.jmix.core.metamodel.datatype.EnumClass;
import org.springframework.lang.Nullable;

public enum RenderMode implements EnumClass<String> {
    DOM("DOM"),
    SCREENSHOT("SCREENSHOT");

    private final String id;

    RenderMode(String id) {
        this.id = id;
    }

    @Override
    public String getId() {
        return id;
    }

    @Nullable
    public static RenderMode fromId(String id) {
        for (RenderMode value : RenderMode.values()) {
            if (value.getId().equals(id)) {
                return value;
            }
        }
        return null;
    }
}
