package io.uitrainer.platform;

import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.view.GridCheckboxes;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class UserDisplayNameTest {

    @Test
    void displayNameIsCleanFioWithoutLogin() {
        User user = new User();
        user.setUsername("teacher@example.com");
        user.setFirstName("Иван");
        user.setLastName("Петров");
        assertThat(user.getDisplayName()).isEqualTo("Иван Петров");
        assertThat(user.getDisplayName()).doesNotContain("teacher");
        assertThat(user.getDisplayName()).doesNotContain("@");
        assertThat(user.getDisplayName()).doesNotContain("[");
    }

    @Test
    void emptyNamesBecomeDash() {
        User user = new User();
        user.setUsername("legacy");
        assertThat(user.getDisplayName()).isEqualTo("—");
    }

    @Test
    void booleanGridCellIsReadOnlyCheckbox() {
        var checked = GridCheckboxes.readOnly(true);
        var unchecked = GridCheckboxes.readOnly(false);
        var empty = GridCheckboxes.readOnly(null);
        assertThat(checked.getValue()).isTrue();
        assertThat(checked.isReadOnly()).isTrue();
        assertThat(unchecked.getValue()).isFalse();
        assertThat(unchecked.isReadOnly()).isTrue();
        assertThat(empty.getValue()).isFalse();
        assertThat(empty.isReadOnly()).isTrue();
    }
}
