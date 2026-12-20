package io.uitrainer.platform.view;

import com.vaadin.flow.component.checkbox.Checkbox;

/** Read-only чекбокс для булевых колонок таблиц. */
public final class GridCheckboxes {

    private GridCheckboxes() {
    }

    public static Checkbox readOnly(Boolean value) {
        Checkbox cb = new Checkbox();
        cb.setValue(Boolean.TRUE.equals(value));
        cb.setReadOnly(true);
        return cb;
    }
}
