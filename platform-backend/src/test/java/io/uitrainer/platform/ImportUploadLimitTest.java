package io.uitrainer.platform;

import io.uitrainer.platform.api.ImportUploadLimit;
import io.uitrainer.platform.api.LimitedByteReader;
import io.uitrainer.platform.api.UploadTooLargeException;
import io.uitrainer.platform.service.LessonPackageReader;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;
import org.junit.jupiter.api.Test;
import org.springframework.util.unit.DataSize;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class ImportUploadLimitTest {

    @Test
    void readsUpToTheLimitAndRejectsOneExtraByte() throws Exception {
        assertThat(LimitedByteReader.read(new ByteArrayInputStream(new byte[]{1, 2, 3}), 3)).containsExactly(1, 2, 3);
        assertThat(LimitedByteReader.read(InputStream.nullInputStream(), 4)).isEmpty();
        byte[] four = {1, 2, 3, 4};
        assertThatThrownBy(() -> LimitedByteReader.read(new ByteArrayInputStream(four), 3))
                .isInstanceOf(UploadTooLargeException.class);
    }

    @Test
    void limitedStreamPullsAtMostOneBytePastTheCap() throws Exception {
        long max = 4;
        AtomicInteger pulled = new AtomicInteger();
        ServletInputStream raw = streamOf(10, pulled);
        assertThatThrownBy(() -> LimitedByteReader.read(LimitedByteReader.limit(raw, max), Long.MAX_VALUE))
                .isInstanceOf(UploadTooLargeException.class);
        assertThat(pulled).hasValue((int) max + 1);

        AtomicInteger exact = new AtomicInteger();
        byte[] body = LimitedByteReader.read(LimitedByteReader.limit(streamOf(4, exact), 4), Long.MAX_VALUE);
        assertThat(body).hasSize(4);
        assertThat(exact).hasValue(4);
    }

    @Test
    void defaultCapMatchesUnzipLimitAndTomcatIsNotUnlimited() throws Exception {
        assertThat(DataSize.parse("300MB").toBytes()).isEqualTo(LessonPackageReader.MAX_TOTAL_BYTES);
        assertThat(ImportUploadLimit.tooLargeMessage(LessonPackageReader.MAX_TOTAL_BYTES)).isEqualTo("Пакет больше 300 МБ");
        assertThat(ImportUploadLimit.tooLargeMessage(32L * 1024L)).isEqualTo("Пакет больше 32 КБ");
        String props;
        try (var in = getClass().getClassLoader().getResourceAsStream("application.properties")) {
            props = new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
        assertThat(props).contains("uitrainer.import.max-upload-size=${UITRAINER_IMPORT_MAX_UPLOAD_SIZE:300MB}");
        assertThat(props).contains("spring.servlet.multipart.max-file-size=${uitrainer.import.max-upload-size}");
        assertThat(props).contains("spring.servlet.multipart.max-request-size=${uitrainer.import.max-upload-size}");
        assertThat(props).contains("server.tomcat.max-http-form-post-size=${uitrainer.import.max-upload-size}");
        assertThat(props).contains("server.tomcat.max-swallow-size=2MB");
        assertThat(props).doesNotContain("max-http-form-post-size=-1");
        assertThat(props).doesNotContain("max-swallow-size=-1");
    }

    private static ServletInputStream streamOf(int size, AtomicInteger pulled) {
        return new ServletInputStream() {
            int left = size;

            @Override
            public int read() {
                if (left == 0) return -1;
                left--;
                pulled.incrementAndGet();
                return 7;
            }

            @Override
            public boolean isFinished() {
                return left == 0;
            }

            @Override
            public boolean isReady() {
                return true;
            }

            @Override
            public void setReadListener(ReadListener readListener) {
            }
        };
    }
}
