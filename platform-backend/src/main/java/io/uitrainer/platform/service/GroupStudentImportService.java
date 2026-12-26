package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.securitydata.entity.RoleAssignmentEntity;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import org.apache.poi.ss.usermodel.Cell;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

/** Импорт студентов учебной группы из Excel (.xlsx) и CSV. */
@Service
public class GroupStudentImportService {

    public static final String STATUS_NEW = "Новый студент (будет создан и добавлен в группу)";
    public static final String STATUS_EXISTING = "Уже есть в системе (будет добавлен в группу)";
    public static final String STATUS_ALREADY_IN_GROUP = "Уже в этой группе (будет пропущен)";

    private static final String[] TEMPLATE_HEADERS = {"Фамилия", "Имя", "Email", "Телефон", "Пароль"};
    private static final String[] CREDENTIAL_HEADERS = {"Фамилия", "Имя", "Email (логин)", "Пароль"};
    private static final String PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
    private static final int MAX_ROWS = 2000;

    private final DataManager dataManager;
    private final UserProvisioning provisioning;
    private final CurrentUserAccess access;
    private final SecureRandom random = new SecureRandom();

    public GroupStudentImportService(DataManager dataManager, UserProvisioning provisioning, CurrentUserAccess access) {
        this.dataManager = dataManager;
        this.provisioning = provisioning;
        this.access = access;
    }

    public byte[] generateTemplateXlsx() {
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("Студенты");
            Row header = sheet.createRow(0);
            for (int i = 0; i < TEMPLATE_HEADERS.length; i++) {
                header.createCell(i).setCellValue(TEMPLATE_HEADERS[i]);
            }
            Row example = sheet.createRow(1);
            example.createCell(0).setCellValue("Иванова");
            example.createCell(1).setCellValue("Анна");
            example.createCell(2).setCellValue("anna.ivanova@example.com");
            example.createCell(3).setCellValue("+7 900 000-00-00");
            example.createCell(4).setCellValue("");
            Row hint = sheet.createRow(2);
            hint.createCell(0).setCellValue("Пример. Пароль можно оставить пустым — будет создан автоматически.");
            for (int i = 0; i < TEMPLATE_HEADERS.length; i++) {
                sheet.autoSizeColumn(i);
            }
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException ex) {
            throw new IllegalStateException("Не удалось сформировать шаблон", ex);
        }
    }

    public List<PreviewRow> preview(StudyGroup group, InputStream file, String filename) {
        StudyGroup loaded = requireImportAccess(group);
        if (file == null) {
            throw new ValidationException("Выберите файл .xlsx или .csv");
        }
        byte[] bytes;
        try {
            bytes = file.readAllBytes();
        } catch (IOException ex) {
            throw new ValidationException("Не удалось прочитать файл");
        }
        if (bytes.length == 0) {
            throw new ValidationException("Файл пустой");
        }
        List<RawRow> rawRows = parse(bytes, filename);
        return classify(loaded, rawRows);
    }

    @Transactional
    public ImportResult execute(StudyGroup group, List<PreviewRow> rows) {
        StudyGroup loaded = requireImportAccess(group);
        if (rows == null || rows.isEmpty()) {
            throw new ValidationException("Нет строк для импорта");
        }
        int created = 0;
        int existingAdded = 0;
        int skipped = 0;
        List<CreatedCredential> credentials = new ArrayList<>();
        for (PreviewRow row : rows) {
            if (row == null || row.status() == PreviewStatus.ERROR || row.status() == PreviewStatus.ALREADY_IN_GROUP) {
                skipped++;
                continue;
            }
            String email = Emails.normalize(row.email());
            Optional<User> found = provisioning.findByUsernameOrEmail(email);
            if (found.isPresent()) {
                User user = found.get();
                if (!hasStudentRole(user.getUsername())) {
                    skipped++;
                    continue;
                }
                if (alreadyInGroup(loaded.getId(), user.getId())) {
                    skipped++;
                    continue;
                }
                addMember(loaded, user);
                existingAdded++;
                continue;
            }
            if (row.status() != PreviewStatus.NEW) {
                skipped++;
                continue;
            }
            String password = row.password() == null || row.password().isBlank()
                    ? generatePassword()
                    : row.password();
            User user = provisioning.createUserByEmail(email, row.firstName(), row.lastName(), password,
                    StudentRole.CODE, row.phone());
            addMember(loaded, user);
            created++;
            credentials.add(new CreatedCredential(row.lastName(), row.firstName(), email, password));
        }
        return new ImportResult(created, existingAdded, skipped, List.copyOf(credentials));
    }

    public byte[] generateCredentialsXlsx(List<CreatedCredential> created) {
        List<CreatedCredential> rows = created == null ? List.of() : created;
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("Логины");
            Row header = sheet.createRow(0);
            for (int i = 0; i < CREDENTIAL_HEADERS.length; i++) {
                header.createCell(i).setCellValue(CREDENTIAL_HEADERS[i]);
            }
            int index = 1;
            for (CreatedCredential credential : rows) {
                Row row = sheet.createRow(index++);
                row.createCell(0).setCellValue(nullToEmpty(credential.lastName()));
                row.createCell(1).setCellValue(nullToEmpty(credential.firstName()));
                row.createCell(2).setCellValue(nullToEmpty(credential.email()));
                row.createCell(3).setCellValue(nullToEmpty(credential.generatedOrProvidedPassword()));
            }
            for (int i = 0; i < CREDENTIAL_HEADERS.length; i++) {
                sheet.autoSizeColumn(i);
            }
            workbook.write(out);
            return out.toByteArray();
        } catch (IOException ex) {
            throw new IllegalStateException("Не удалось сформировать файл с паролями", ex);
        }
    }

    String generatePassword() {
        int length = 8 + random.nextInt(3);
        char[] chars = new char[length];
        for (int i = 0; i < length; i++) {
            chars[i] = PASSWORD_ALPHABET.charAt(random.nextInt(PASSWORD_ALPHABET.length()));
        }
        return new String(chars);
    }

    public boolean canImport(StudyGroup group) {
        try {
            requireImportAccess(group);
            return true;
        } catch (RuntimeException ex) {
            return false;
        }
    }

    private List<PreviewRow> classify(StudyGroup group, List<RawRow> rawRows) {
        List<PreviewRow> preview = new ArrayList<>();
        Set<String> seenEmails = new HashSet<>();
        for (RawRow raw : rawRows) {
            preview.add(classifyRow(group, raw, seenEmails));
        }
        return preview;
    }

    private PreviewRow classifyRow(StudyGroup group, RawRow raw, Set<String> seenEmails) {
        String lastName = trimToEmpty(raw.lastName());
        String firstName = trimToEmpty(raw.firstName());
        String emailRaw = trimToEmpty(raw.email());
        String phone = trimToNull(raw.phone());
        String password = trimToNull(raw.password());
        if (lastName.isEmpty()) {
            return error(raw, lastName, firstName, emailRaw, phone, password, "укажите фамилию");
        }
        if (firstName.isEmpty()) {
            return error(raw, lastName, firstName, emailRaw, phone, password, "укажите имя");
        }
        if (!Emails.isValid(emailRaw)) {
            return error(raw, lastName, firstName, emailRaw, phone, password, "некорректный email");
        }
        String email = Emails.normalize(emailRaw);
        if (phone != null && phone.length() > UserProfileService.PHONE_MAX_LENGTH) {
            return error(raw, lastName, firstName, email, phone, password, "телефон длиннее 64 символов");
        }
        if (!seenEmails.add(email)) {
            return error(raw, lastName, firstName, email, phone, password, "повтор email в файле");
        }
        Optional<User> existing = provisioning.findByUsernameOrEmail(email);
        if (existing.isEmpty()) {
            return new PreviewRow(raw.line(), lastName, firstName, email, phone, password,
                    PreviewStatus.NEW, STATUS_NEW, null);
        }
        User user = existing.get();
        if (!hasStudentRole(user.getUsername())) {
            return error(raw, lastName, firstName, email, phone, password,
                    "пользователь уже есть в системе, но не является студентом");
        }
        if (alreadyInGroup(group.getId(), user.getId())) {
            return new PreviewRow(raw.line(), lastName, firstName, email, phone, password,
                    PreviewStatus.ALREADY_IN_GROUP, STATUS_ALREADY_IN_GROUP, user.getId());
        }
        return new PreviewRow(raw.line(), lastName, firstName, email, phone, password,
                PreviewStatus.EXISTING, STATUS_EXISTING, user.getId());
    }

    private PreviewRow error(RawRow raw, String lastName, String firstName, String email, String phone,
                             String password, String reason) {
        return new PreviewRow(raw.line(), lastName, firstName, Emails.normalize(email), phone, password,
                PreviewStatus.ERROR, "Ошибка: " + reason, null);
    }

    private List<RawRow> parse(byte[] bytes, String filename) {
        String name = filename == null ? "" : filename.toLowerCase(Locale.ROOT);
        if (name.endsWith(".csv") || looksLikeCsv(bytes, name)) {
            return parseCsv(bytes);
        }
        if (name.endsWith(".xlsx") || name.isBlank() || looksLikeXlsx(bytes)) {
            return parseXlsx(bytes);
        }
        throw new ValidationException("Поддерживаются файлы .xlsx и .csv");
    }

    private boolean looksLikeCsv(byte[] bytes, String name) {
        if (name.endsWith(".xlsx")) {
            return false;
        }
        return !looksLikeXlsx(bytes);
    }

    private static boolean looksLikeXlsx(byte[] bytes) {
        return bytes.length >= 2 && bytes[0] == 'P' && bytes[1] == 'K';
    }

    private List<RawRow> parseXlsx(byte[] bytes) {
        try (Workbook workbook = WorkbookFactory.create(new ByteArrayInputStream(bytes))) {
            if (workbook.getNumberOfSheets() == 0) {
                throw new ValidationException("В файле нет листов");
            }
            Sheet sheet = workbook.getSheetAt(0);
            DataFormatter formatter = new DataFormatter();
            Row headerRow = sheet.getRow(sheet.getFirstRowNum());
            if (headerRow == null) {
                throw new ValidationException("В файле нет строки заголовков");
            }
            Map<String, Integer> columns = headerIndex(readXlsxRow(headerRow, formatter));
            requireColumns(columns);
            List<RawRow> rows = new ArrayList<>();
            int last = sheet.getLastRowNum();
            for (int i = headerRow.getRowNum() + 1; i <= last; i++) {
                Row row = sheet.getRow(i);
                if (row == null) {
                    continue;
                }
                List<String> values = readXlsxRow(row, formatter);
                RawRow raw = toRaw(i + 1, values, columns);
                if (raw.isBlank() || raw.isHint()) {
                    continue;
                }
                rows.add(raw);
                if (rows.size() > MAX_ROWS) {
                    throw new ValidationException("В файле больше " + MAX_ROWS + " строк");
                }
            }
            return rows;
        } catch (ValidationException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new ValidationException("Не удалось прочитать файл Excel");
        }
    }

    private List<String> readXlsxRow(Row row, DataFormatter formatter) {
        int last = Math.max(row.getLastCellNum(), TEMPLATE_HEADERS.length);
        List<String> values = new ArrayList<>();
        for (int i = 0; i < last; i++) {
            Cell cell = row.getCell(i);
            values.add(cell == null ? "" : formatter.formatCellValue(cell).trim());
        }
        return values;
    }

    private List<RawRow> parseCsv(byte[] bytes) {
        String text = new String(stripBom(bytes), StandardCharsets.UTF_8);
        List<List<String>> table = readCsv(text);
        if (table.isEmpty()) {
            throw new ValidationException("В файле нет строки заголовков");
        }
        Map<String, Integer> columns = headerIndex(table.get(0));
        requireColumns(columns);
        List<RawRow> rows = new ArrayList<>();
        for (int i = 1; i < table.size(); i++) {
            RawRow raw = toRaw(i + 1, table.get(i), columns);
            if (raw.isBlank() || raw.isHint()) {
                continue;
            }
            rows.add(raw);
            if (rows.size() > MAX_ROWS) {
                throw new ValidationException("В файле больше " + MAX_ROWS + " строк");
            }
        }
        return rows;
    }

    private static byte[] stripBom(byte[] bytes) {
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB && (bytes[2] & 0xFF) == 0xBF) {
            byte[] copy = new byte[bytes.length - 3];
            System.arraycopy(bytes, 3, copy, 0, copy.length);
            return copy;
        }
        return bytes;
    }

    private List<List<String>> readCsv(String text) {
        char delimiter = detectDelimiter(text);
        List<List<String>> rows = new ArrayList<>();
        List<String> current = new ArrayList<>();
        StringBuilder cell = new StringBuilder();
        boolean quoted = false;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (quoted) {
                if (ch == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') {
                        cell.append('"');
                        i++;
                    } else {
                        quoted = false;
                    }
                } else {
                    cell.append(ch);
                }
                continue;
            }
            if (ch == '"') {
                quoted = true;
            } else if (ch == delimiter) {
                current.add(cell.toString().trim());
                cell.setLength(0);
            } else if (ch == '\n') {
                current.add(cell.toString().trim());
                cell.setLength(0);
                if (!isEmptyCsvRow(current)) {
                    rows.add(current);
                }
                current = new ArrayList<>();
            } else if (ch != '\r') {
                cell.append(ch);
            }
        }
        current.add(cell.toString().trim());
        if (!isEmptyCsvRow(current)) {
            rows.add(current);
        }
        return rows;
    }

    private static boolean isEmptyCsvRow(List<String> row) {
        for (String cell : row) {
            if (cell != null && !cell.isBlank()) {
                return false;
            }
        }
        return true;
    }

    private static char detectDelimiter(String text) {
        String first = text.lines().filter(line -> !line.isBlank()).findFirst().orElse("");
        int commas = countUnquoted(first, ',');
        int semis = countUnquoted(first, ';');
        return semis > commas ? ';' : ',';
    }

    private static int countUnquoted(String line, char delimiter) {
        int count = 0;
        boolean quoted = false;
        for (int i = 0; i < line.length(); i++) {
            char ch = line.charAt(i);
            if (ch == '"') {
                quoted = !quoted;
            } else if (!quoted && ch == delimiter) {
                count++;
            }
        }
        return count;
    }

    private Map<String, Integer> headerIndex(List<String> headers) {
        Map<String, Integer> columns = new LinkedHashMap<>();
        for (int i = 0; i < headers.size(); i++) {
            String key = canonicalHeader(headers.get(i));
            if (key != null && !columns.containsKey(key)) {
                columns.put(key, i);
            }
        }
        return columns;
    }

    private static String canonicalHeader(String header) {
        if (header == null) {
            return null;
        }
        String value = header.trim().toLowerCase(Locale.ROOT).replace('\u00A0', ' ');
        return switch (value) {
            case "фамилия", "lastname", "last name", "last_name" -> "lastName";
            case "имя", "firstname", "first name", "first_name" -> "firstName";
            case "email", "e-mail", "почта", "email (логин)", "логин" -> "email";
            case "телефон", "phone", "tel", "telephone" -> "phone";
            case "пароль", "password", "pass" -> "password";
            default -> null;
        };
    }

    private void requireColumns(Map<String, Integer> columns) {
        if (!columns.containsKey("lastName") || !columns.containsKey("firstName") || !columns.containsKey("email")) {
            throw new ValidationException("В файле нужны колонки «Фамилия», «Имя» и «Email»");
        }
    }

    private RawRow toRaw(int line, List<String> values, Map<String, Integer> columns) {
        return new RawRow(line,
                cell(values, columns.get("lastName")),
                cell(values, columns.get("firstName")),
                cell(values, columns.get("email")),
                cell(values, columns.get("phone")),
                cell(values, columns.get("password")));
    }

    private static String cell(List<String> values, Integer index) {
        if (index == null || index < 0 || index >= values.size()) {
            return "";
        }
        return values.get(index) == null ? "" : values.get(index);
    }

    private StudyGroup requireImportAccess(StudyGroup group) {
        if (group == null || group.getId() == null) {
            throw new ValidationException("Сначала сохраните группу");
        }
        StudyGroup loaded = dataManager.unconstrained().load(StudyGroup.class)
                .id(group.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new ValidationException("Группа не найдена"));
        if (access.isAdmin()) {
            return loaded;
        }
        if (access.isTrainer() && loaded.getOwner() != null
                && access.username() != null
                && access.username().equals(loaded.getOwner().getUsername())) {
            return loaded;
        }
        throw new AccessException("Импорт студентов доступен администратору и владельцу группы");
    }

    private boolean hasStudentRole(String username) {
        return dataManager.unconstrained().load(RoleAssignmentEntity.class)
                .query("select r from sec_RoleAssignmentEntity r where r.username = :u and r.roleCode = :c and r.roleType = 'resource'")
                .parameter("u", username)
                .parameter("c", StudentRole.CODE)
                .optional()
                .isPresent();
    }

    private boolean alreadyInGroup(UUID groupId, UUID studentId) {
        return dataManager.unconstrained().load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.group.id = :g and m.student.id = :s")
                .parameter("g", groupId)
                .parameter("s", studentId)
                .optional()
                .isPresent();
    }

    private void addMember(StudyGroup group, User student) {
        GroupMember member = dataManager.create(GroupMember.class);
        member.setGroup(group);
        member.setStudent(student);
        dataManager.save(member);
    }

    private static String trimToEmpty(String value) {
        return value == null ? "" : value.trim();
    }

    private static String trimToNull(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    public enum PreviewStatus {
        NEW, EXISTING, ALREADY_IN_GROUP, ERROR
    }

    public record PreviewRow(int line, String lastName, String firstName, String email, String phone, String password,
                             PreviewStatus status, String statusText, UUID existingUserId) {
        public boolean importable() {
            return status == PreviewStatus.NEW || status == PreviewStatus.EXISTING;
        }
    }

    public record CreatedCredential(String lastName, String firstName, String email, String generatedOrProvidedPassword) {
    }

    public record ImportResult(int created, int existingAdded, int skipped, List<CreatedCredential> createdCredentials) {
    }

    private record RawRow(int line, String lastName, String firstName, String email, String phone, String password) {
        boolean isBlank() {
            return trimToEmpty(lastName).isEmpty()
                    && trimToEmpty(firstName).isEmpty()
                    && trimToEmpty(email).isEmpty()
                    && trimToEmpty(phone).isEmpty()
                    && trimToEmpty(password).isEmpty();
        }

        boolean isHint() {
            String last = trimToEmpty(lastName).toLowerCase(Locale.ROOT);
            return last.startsWith("пример");
        }
    }
}
