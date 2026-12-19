package io.uitrainer.platform.service;

import java.nio.charset.StandardCharsets;
import java.util.List;

/** UTF-8 CSV для Excel: BOM, RFC-4180 и нейтрализация формул. */
public final class CsvExport {

    public static final String BOM = "\uFEFF";

    private CsvExport() {
    }

    public static byte[] utf8Bom(String csv) {
        return (BOM + csv).getBytes(StandardCharsets.UTF_8);
    }

    public static String table(List<String> headers, List<List<String>> rows) {
        StringBuilder out = new StringBuilder();
        appendRow(out, headers);
        for (List<String> row : rows) {
            appendRow(out, row);
        }
        return out.toString();
    }

    public static void appendRow(StringBuilder out, List<String> cells) {
        for (int i = 0; i < cells.size(); i++) {
            if (i > 0) {
                out.append(',');
            }
            out.append(escape(cells.get(i)));
        }
        out.append("\r\n");
    }

    public static String escape(String raw) {
        String value = neutralize(raw == null ? "" : raw);
        boolean quote = value.indexOf(',') >= 0
                || value.indexOf('"') >= 0
                || value.indexOf('\n') >= 0
                || value.indexOf('\r') >= 0;
        if (!quote) {
            return value;
        }
        return '"' + value.replace("\"", "\"\"") + '"';
    }

    /** Excel исполняет ячейки, которые начинаются с = + - @. */
    public static String neutralize(String value) {
        if (value.isEmpty()) {
            return value;
        }
        char first = value.charAt(0);
        if (first == '=' || first == '+' || first == '-' || first == '@') {
            return "'" + value;
        }
        return value;
    }
}
