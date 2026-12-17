package io.uitrainer.platform.api;

import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletInputStream;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;

/** Читает поток в память, но не дальше заданного числа байт. Лишний байт — сигнал, что запрос больше лимита. */
public final class LimitedByteReader {

    private LimitedByteReader() {
    }

    public static byte[] read(InputStream in, long maxBytes) throws IOException {
        if (maxBytes < 0) throw new IllegalArgumentException("maxBytes");
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        long total = 0;
        int read;
        while ((read = in.read(buffer)) >= 0) {
            if (read == 0) continue;
            if (total > maxBytes - read) throw new UploadTooLargeException(maxBytes);
            total += read;
            out.write(buffer, 0, read);
        }
        return out.toByteArray();
    }

    public static ServletInputStream limit(ServletInputStream in, long maxBytes) {
        if (maxBytes < 0) throw new IllegalArgumentException("maxBytes");
        return new LimitedServletInputStream(in, maxBytes);
    }

    private static final class LimitedServletInputStream extends ServletInputStream {
        private final ServletInputStream delegate;
        private final long max;
        private long count;
        private boolean finished;

        private LimitedServletInputStream(ServletInputStream delegate, long max) {
            this.delegate = delegate;
            this.max = max;
        }

        @Override
        public int read() throws IOException {
            if (finished) return -1;
            if (count >= max) return peekOrReject();
            int value = delegate.read();
            if (value < 0) {
                finished = true;
                return -1;
            }
            count++;
            return value;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (finished) return -1;
            if (length == 0) return 0;
            if (count >= max) return peekOrReject();
            int allowed = (int) Math.min(length, max - count);
            int read = delegate.read(buffer, offset, allowed);
            if (read < 0) {
                finished = true;
                return -1;
            }
            count += read;
            return read;
        }

        private int peekOrReject() throws IOException {
            int extra = delegate.read();
            if (extra < 0) {
                finished = true;
                return -1;
            }
            throw new UploadTooLargeException(max);
        }

        @Override
        public boolean isFinished() {
            return finished;
        }

        @Override
        public boolean isReady() {
            return true;
        }

        @Override
        public void setReadListener(ReadListener readListener) {
            throw new UnsupportedOperationException("Импорт читается блокирующим потоком");
        }
    }
}
