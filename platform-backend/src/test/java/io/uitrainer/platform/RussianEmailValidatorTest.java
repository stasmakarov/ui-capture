package io.uitrainer.platform;

import io.uitrainer.platform.service.RussianEmailValidator;
import io.uitrainer.platform.service.ValidationException;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class RussianEmailValidatorTest {

    private final RussianEmailValidator validator = new RussianEmailValidator(
            true, ".ru,.su,.рф,.рус", "vk.com");

    @Test
    void acceptsRussianZonesAndVk() {
        assertThat(validator.requireAllowed(" Student@Mail.RU ")).isEqualTo("student@mail.ru");
        assertThat(validator.isAllowed("user@example.su")).isTrue();
        assertThat(validator.isAllowed("user@почта.рф")).isTrue();
        assertThat(validator.isAllowed("user@example.xn--p1ai")).isTrue();
        assertThat(validator.isAllowed("user@сайт.рус")).isTrue();
        assertThat(validator.isAllowed("user@example.xn--p1acf")).isTrue();
        assertThat(validator.isAllowed("ivan@vk.com")).isTrue();
    }

    @Test
    void rejectsForeignDomainsAndBrokenFormat() {
        assertThatThrownBy(() -> validator.requireAllowed("user@gmail.com"))
                .isInstanceOf(ValidationException.class)
                .hasMessage(RussianEmailValidator.REJECT_MESSAGE);
        assertThatThrownBy(() -> validator.requireAllowed("user@outlook.com"))
                .isInstanceOf(ValidationException.class)
                .hasMessage(RussianEmailValidator.REJECT_MESSAGE);
        assertThatThrownBy(() -> validator.requireAllowed("user@yahoo.com"))
                .isInstanceOf(ValidationException.class)
                .hasMessage(RussianEmailValidator.REJECT_MESSAGE);
        assertThatThrownBy(() -> validator.requireAllowed("not-an-email"))
                .isInstanceOf(ValidationException.class)
                .hasMessage("Укажите корректный email");
        assertThatThrownBy(() -> validator.requireAllowed("user@"))
                .isInstanceOf(ValidationException.class);
    }
}
