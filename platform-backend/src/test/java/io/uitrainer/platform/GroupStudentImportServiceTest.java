package io.uitrainer.platform;

import io.jmix.core.DataManager;
import io.jmix.core.security.SystemAuthenticator;
import io.uitrainer.platform.app.DemoDataInitializer;
import io.uitrainer.platform.entity.GroupAccessMode;
import io.uitrainer.platform.entity.GroupMember;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.User;
import io.uitrainer.platform.security.StudentRole;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.GroupStudentImportService;
import io.uitrainer.platform.service.UserProvisioning;
import org.apache.poi.ss.usermodel.DataFormatter;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.ss.usermodel.WorkbookFactory;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

@SpringBootTest
@ActiveProfiles("test")
class GroupStudentImportServiceTest {

    @Autowired
    GroupStudentImportService imports;
    @Autowired
    UserProvisioning provisioning;
    @Autowired
    SystemAuthenticator auth;
    @Autowired
    DataManager dataManager;
    @Autowired
    DemoDataInitializer demoData;
    @Autowired
    PasswordEncoder passwordEncoder;

    @BeforeEach
    void users() {
        demoData.init();
    }

    @Test
    void generateTemplateHasExpectedHeadersAndExample() throws Exception {
        byte[] bytes = imports.generateTemplateXlsx();
        try (Workbook workbook = WorkbookFactory.create(new ByteArrayInputStream(bytes))) {
            Sheet sheet = workbook.getSheetAt(0);
            DataFormatter formatter = new DataFormatter();
            Row header = sheet.getRow(0);
            assertThat(formatter.formatCellValue(header.getCell(0))).isEqualTo("Фамилия");
            assertThat(formatter.formatCellValue(header.getCell(1))).isEqualTo("Имя");
            assertThat(formatter.formatCellValue(header.getCell(2))).isEqualTo("Email");
            assertThat(formatter.formatCellValue(header.getCell(3))).isEqualTo("Телефон");
            assertThat(formatter.formatCellValue(header.getCell(4))).isEqualTo("Пароль");
            Row example = sheet.getRow(1);
            assertThat(formatter.formatCellValue(example.getCell(2))).contains("@");
        }
    }

    @Test
    void previewParsesXlsxAndCsvAndNormalizesEmail() throws Exception {
        StudyGroup group = emptyGroup();
        String email = uniqueEmail("xlsx");
        byte[] xlsx = xlsx(List.of(
                List.of("Фамилия", "Имя", "Email", "Телефон", "Пароль"),
                List.of("Иванова", "Анна", email.toUpperCase(), "+7 900 000-00-01", "")));
        List<GroupStudentImportService.PreviewRow> xlsxRows = auth.withUser("trainer", () ->
                imports.preview(group, new ByteArrayInputStream(xlsx), "students.xlsx"));
        assertThat(xlsxRows).hasSize(1);
        assertThat(xlsxRows.get(0).email()).isEqualTo(email);
        assertThat(xlsxRows.get(0).status()).isEqualTo(GroupStudentImportService.PreviewStatus.NEW);
        assertThat(xlsxRows.get(0).statusText()).isEqualTo(GroupStudentImportService.STATUS_NEW);

        String csvEmail = uniqueEmail("csv");
        String csv = "lastName;firstName;почта;phone;password\nПетров;Пётр;" + csvEmail + ";+7 900 000-00-02;\n";
        List<GroupStudentImportService.PreviewRow> csvRows = auth.withUser("admin", () ->
                imports.preview(group, new ByteArrayInputStream(csv.getBytes(StandardCharsets.UTF_8)), "students.csv"));
        assertThat(csvRows).hasSize(1);
        assertThat(csvRows.get(0).lastName()).isEqualTo("Петров");
        assertThat(csvRows.get(0).email()).isEqualTo(csvEmail);
        assertThat(csvRows.get(0).status()).isEqualTo(GroupStudentImportService.PreviewStatus.NEW);
    }

    @Test
    void previewMarksDuplicateExistingAlreadyInGroupAndInvalidEmail() {
        StudyGroup group = emptyGroup();
        String existingEmail = uniqueEmail("exist");
        User existing = auth.withSystem(() -> provisioning.createUserByEmail(
                existingEmail, "Олег", "Сидоров", "secret", StudentRole.CODE));
        String inGroupEmail = uniqueEmail("ingroup");
        User inGroup = auth.withSystem(() -> provisioning.createUserByEmail(
                inGroupEmail, "Мария", "Кузнецова", "secret", StudentRole.CODE));
        auth.withUser("trainer", () -> {
            GroupMember member = dataManager.create(GroupMember.class);
            member.setGroup(group);
            member.setStudent(inGroup);
            dataManager.save(member);
            return null;
        });

        String csv = """
                Фамилия,Имя,Email,Телефон,Пароль
                Иванов,Иван,dup@example.com,,
                Иванов,Иван,DUP@example.com,,
                Сидоров,Олег,%s,,
                Кузнецова,Мария,%s,,
                Безпочты,Имя,not-an-email,,
                """.formatted(existingEmail, inGroupEmail);
        List<GroupStudentImportService.PreviewRow> rows = auth.withUser("trainer", () ->
                imports.preview(group, new ByteArrayInputStream(csv.getBytes(StandardCharsets.UTF_8)), "mix.csv"));

        assertThat(rows).hasSize(5);
        assertThat(rows.get(0).status()).isEqualTo(GroupStudentImportService.PreviewStatus.NEW);
        assertThat(rows.get(1).status()).isEqualTo(GroupStudentImportService.PreviewStatus.ERROR);
        assertThat(rows.get(1).statusText()).contains("повтор email в файле");
        assertThat(rows.get(2).status()).isEqualTo(GroupStudentImportService.PreviewStatus.EXISTING);
        assertThat(rows.get(2).statusText()).isEqualTo(GroupStudentImportService.STATUS_EXISTING);
        assertThat(rows.get(2).existingUserId()).isEqualTo(existing.getId());
        assertThat(rows.get(3).status()).isEqualTo(GroupStudentImportService.PreviewStatus.ALREADY_IN_GROUP);
        assertThat(rows.get(3).statusText()).isEqualTo(GroupStudentImportService.STATUS_ALREADY_IN_GROUP);
        assertThat(rows.get(4).status()).isEqualTo(GroupStudentImportService.PreviewStatus.ERROR);
        assertThat(rows.get(4).statusText()).contains("некорректный email");
    }

    @Test
    void executeCreatesStudentsAddsExistingAndGeneratesReadablePassword() {
        StudyGroup group = emptyGroup();
        String existingEmail = uniqueEmail("add");
        User existing = auth.withSystem(() -> provisioning.createUserByEmail(
                existingEmail, "Олег", "Сидоров", "secret", StudentRole.CODE));
        String newEmail = uniqueEmail("new");
        String providedEmail = uniqueEmail("pwd");
        String csv = """
                Фамилия,Имя,Email,Телефон,Пароль
                Новикова,Елена,%s,+7 900 111-00-00,
                Паролев,Илья,%s,,GivenPass1
                Сидоров,Олег,%s,,
                """.formatted(newEmail, providedEmail, existingEmail);
        List<GroupStudentImportService.PreviewRow> preview = auth.withUser("trainer", () ->
                imports.preview(group, new ByteArrayInputStream(csv.getBytes(StandardCharsets.UTF_8)), "run.csv"));

        GroupStudentImportService.ImportResult result = auth.withUser("trainer", () -> imports.execute(group, preview));
        assertThat(result.created()).isEqualTo(2);
        assertThat(result.existingAdded()).isEqualTo(1);
        assertThat(result.skipped()).isEqualTo(0);
        assertThat(result.createdCredentials()).hasSize(2);

        GroupStudentImportService.CreatedCredential generated = result.createdCredentials().stream()
                .filter(c -> c.email().equals(newEmail))
                .findFirst()
                .orElseThrow();
        assertThat(generated.generatedOrProvidedPassword()).hasSizeBetween(8, 10);
        assertThat(generated.generatedOrProvidedPassword()).doesNotContain("0", "O", "l", "1");

        GroupStudentImportService.CreatedCredential provided = result.createdCredentials().stream()
                .filter(c -> c.email().equals(providedEmail))
                .findFirst()
                .orElseThrow();
        assertThat(provided.generatedOrProvidedPassword()).isEqualTo("GivenPass1");

        User created = load(newEmail);
        assertThat(created.getUsername()).isEqualTo(newEmail);
        assertThat(created.getEmail()).isEqualTo(newEmail);
        assertThat(created.getPhone()).isEqualTo("+7 900 111-00-00");
        assertThat(passwordEncoder.matches(generated.generatedOrProvidedPassword(), created.getPassword())).isTrue();
        assertThat(passwordEncoder.matches("GivenPass1", load(providedEmail).getPassword())).isTrue();
        assertThat(memberExists(group, created)).isTrue();
        assertThat(memberExists(group, existing)).isTrue();
        assertThat(auth.withSystem(() -> provisioning.resourceRoles(newEmail))).contains(StudentRole.CODE);
    }

    @Test
    void generateCredentialsXlsxContainsLoginsAndPasswords() throws Exception {
        byte[] bytes = imports.generateCredentialsXlsx(List.of(
                new GroupStudentImportService.CreatedCredential("Иванова", "Анна", "anna@example.com", "AbCdEfGh")));
        try (Workbook workbook = WorkbookFactory.create(new ByteArrayInputStream(bytes))) {
            Sheet sheet = workbook.getSheetAt(0);
            DataFormatter formatter = new DataFormatter();
            Row header = sheet.getRow(0);
            assertThat(formatter.formatCellValue(header.getCell(0))).isEqualTo("Фамилия");
            assertThat(formatter.formatCellValue(header.getCell(1))).isEqualTo("Имя");
            assertThat(formatter.formatCellValue(header.getCell(2))).isEqualTo("Email (логин)");
            assertThat(formatter.formatCellValue(header.getCell(3))).isEqualTo("Пароль");
            Row row = sheet.getRow(1);
            assertThat(formatter.formatCellValue(row.getCell(2))).isEqualTo("anna@example.com");
            assertThat(formatter.formatCellValue(row.getCell(3))).isEqualTo("AbCdEfGh");
        }
    }

    @Test
    void trainerCannotImportIntoForeignGroup() {
        StudyGroup foreign = auth.withUser("trainer2", () -> {
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName("foreign-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(load("trainer2"));
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            return dataManager.save(group);
        });
        String csv = "Фамилия,Имя,Email\nИванов,Иван,ivan@example.com\n";
        assertThatThrownBy(() -> auth.withUser("trainer", () ->
                imports.preview(foreign, new ByteArrayInputStream(csv.getBytes(StandardCharsets.UTF_8)), "x.csv")))
                .isInstanceOf(AccessException.class);
    }

    private StudyGroup emptyGroup() {
        return auth.withUser("trainer", () -> {
            StudyGroup group = dataManager.create(StudyGroup.class);
            group.setName("import-" + UUID.randomUUID().toString().substring(0, 8));
            group.setOwner(load("trainer"));
            group.setStatus(GroupStatus.CREATED);
            group.setAccessMode(GroupAccessMode.ALL_AT_ONCE);
            return dataManager.save(group);
        });
    }

    private boolean memberExists(StudyGroup group, User student) {
        return auth.withSystem(() -> dataManager.load(GroupMember.class)
                .query("select m from uic_GroupMember m where m.group.id = :g and m.student.id = :s")
                .parameter("g", group.getId())
                .parameter("s", student.getId())
                .optional()
                .isPresent());
    }

    private User load(String username) {
        return auth.withSystem(() -> dataManager.load(User.class)
                .query("select u from User u where u.username = :u")
                .parameter("u", username)
                .one());
    }

    private static String uniqueEmail(String prefix) {
        return prefix + "." + UUID.randomUUID().toString().substring(0, 8) + "@example.com";
    }

    private static byte[] xlsx(List<List<String>> rows) throws Exception {
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("Студенты");
            for (int r = 0; r < rows.size(); r++) {
                Row row = sheet.createRow(r);
                List<String> values = rows.get(r);
                for (int c = 0; c < values.size(); c++) {
                    row.createCell(c).setCellValue(values.get(c));
                }
            }
            workbook.write(out);
            return out.toByteArray();
        }
    }
}
