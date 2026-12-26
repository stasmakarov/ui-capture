package io.uitrainer.platform.view.group;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.grid.Grid;
import com.vaadin.flow.component.html.Anchor;
import com.vaadin.flow.component.html.Paragraph;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.upload.Upload;
import com.vaadin.flow.server.StreamResource;
import com.vaadin.flow.server.streams.UploadHandler;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.GroupStudentImportService;
import io.uitrainer.platform.service.ValidationException;

import java.io.ByteArrayInputStream;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;

/** Диалог импорта студентов группы из Excel или CSV. */
public final class GroupStudentImportDialog {

    private GroupStudentImportDialog() {
    }

    public static void open(StudyGroup group, GroupStudentImportService imports, Runnable onImported) {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle("Импорт из Excel");
        dialog.setWidth("64em");
        dialog.setMaxWidth("96vw");

        VerticalLayout body = new VerticalLayout();
        body.setPadding(false);
        body.setSpacing(true);
        body.setWidthFull();

        StreamResource template = xlsxResource("ucheniki-shablon.xlsx", imports.generateTemplateXlsx());
        Anchor downloadTemplate = new Anchor(template, "Скачать шаблон .xlsx");
        downloadTemplate.getElement().setAttribute("download", true);
        downloadTemplate.setId("downloadImportTemplate");

        Span hint = new Span("Загрузите .xlsx или .csv. Колонки: Фамилия, Имя, Email, Телефон, Пароль.");
        hint.getStyle().set("color", "var(--lumo-secondary-text-color)");

        Grid<GroupStudentImportService.PreviewRow> grid = new Grid<>();
        grid.setId("importPreviewGrid");
        grid.setWidthFull();
        grid.setMinHeight("16em");
        grid.addColumn(GroupStudentImportService.PreviewRow::lastName).setHeader("Фамилия").setFlexGrow(1);
        grid.addColumn(GroupStudentImportService.PreviewRow::firstName).setHeader("Имя").setFlexGrow(1);
        grid.addColumn(GroupStudentImportService.PreviewRow::email).setHeader("Email").setFlexGrow(2);
        grid.addColumn(row -> row.phone() == null ? "" : row.phone()).setHeader("Телефон").setFlexGrow(1);
        grid.addColumn(GroupStudentImportService.PreviewRow::statusText).setHeader("Статус").setFlexGrow(4).setAutoWidth(true);
        grid.setClassNameGenerator(row -> switch (row.status()) {
            case NEW -> "import-status-new";
            case EXISTING -> "import-status-existing";
            case ALREADY_IN_GROUP -> "import-status-already";
            case ERROR -> "import-status-error";
        });

        Span counters = new Span();
        counters.setId("importPreviewCounters");
        counters.getStyle().set("color", "var(--lumo-secondary-text-color)");

        AtomicReference<List<GroupStudentImportService.PreviewRow>> previewRows = new AtomicReference<>(List.of());
        Button importButton = new Button("Импортировать");
        importButton.setId("executeStudentImport");
        importButton.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        importButton.setEnabled(false);

        Upload upload = new Upload(UploadHandler.inMemory((metadata, data) -> {
            try {
                List<GroupStudentImportService.PreviewRow> rows = imports.preview(
                        group, new ByteArrayInputStream(data), metadata.fileName());
                previewRows.set(rows);
                grid.setItems(rows);
                counters.setText(countersText(rows));
                importButton.setEnabled(rows.stream().anyMatch(GroupStudentImportService.PreviewRow::importable));
            } catch (ValidationException | AccessException ex) {
                previewRows.set(List.of());
                grid.setItems(List.of());
                counters.setText("");
                importButton.setEnabled(false);
                notifyError(ex.getMessage());
            } catch (RuntimeException ex) {
                previewRows.set(List.of());
                grid.setItems(List.of());
                counters.setText("");
                importButton.setEnabled(false);
                notifyError(ex.getMessage() == null ? "Не удалось разобрать файл" : ex.getMessage());
            }
        }));
        upload.setId("studentImportUpload");
        upload.setAcceptedFileTypes(".xlsx", ".csv");
        upload.setMaxFiles(1);
        upload.addFileRemovedListener(e -> {
            previewRows.set(List.of());
            grid.setItems(List.of());
            counters.setText("");
            importButton.setEnabled(false);
        });

        VerticalLayout resultBox = new VerticalLayout();
        resultBox.setPadding(false);
        resultBox.setSpacing(true);
        resultBox.setVisible(false);

        importButton.addClickListener(e -> {
            try {
                GroupStudentImportService.ImportResult result = imports.execute(group, previewRows.get());
                importButton.setEnabled(false);
                upload.setVisible(false);
                grid.setVisible(false);
                counters.setVisible(false);
                resultBox.removeAll();
                resultBox.setVisible(true);
                resultBox.add(new Paragraph("Создано: " + result.created()
                        + ". Добавлено существующих: " + result.existingAdded()
                        + ". Пропущено: " + result.skipped() + "."));
                if (!result.createdCredentials().isEmpty()) {
                    Paragraph warning = new Paragraph("Пароли новых студентов доступны только сейчас. "
                            + "Скачайте файл и передайте логины студентам.");
                    warning.getStyle().set("color", "var(--lumo-error-text-color)");
                    StreamResource credentials = xlsxResource("ucheniki-loginy.xlsx",
                            imports.generateCredentialsXlsx(result.createdCredentials()));
                    Anchor downloadCredentials = new Anchor(credentials, "Скачать логины и пароли (.xlsx)");
                    downloadCredentials.getElement().setAttribute("download", true);
                    downloadCredentials.setId("downloadImportCredentials");
                    resultBox.add(warning, downloadCredentials);
                }
                if (onImported != null) {
                    onImported.run();
                }
                Notification.show("Импорт завершён", 4000, Notification.Position.BOTTOM_END)
                        .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
            } catch (RuntimeException ex) {
                notifyError(ex.getMessage() == null ? "Не удалось импортировать" : ex.getMessage());
            }
        });

        body.add(downloadTemplate, hint, upload, counters, grid, resultBox);
        dialog.add(body);
        dialog.getFooter().add(importButton, new Button("Закрыть", ev -> dialog.close()));
        dialog.open();
    }

    private static StreamResource xlsxResource(String filename, byte[] bytes) {
        StreamResource resource = new StreamResource(filename, () -> new ByteArrayInputStream(bytes));
        resource.setContentType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
        resource.setCacheTime(0);
        return resource;
    }

    private static String countersText(List<GroupStudentImportService.PreviewRow> rows) {
        long created = rows.stream().filter(r -> r.status() == GroupStudentImportService.PreviewStatus.NEW).count();
        long existing = rows.stream().filter(r -> r.status() == GroupStudentImportService.PreviewStatus.EXISTING).count();
        long already = rows.stream().filter(r -> r.status() == GroupStudentImportService.PreviewStatus.ALREADY_IN_GROUP).count();
        long errors = rows.stream().filter(r -> r.status() == GroupStudentImportService.PreviewStatus.ERROR).count();
        return "Новых: " + created + " · существующих: " + existing
                + " · уже в группе: " + already + " · ошибок: " + errors;
    }

    private static void notifyError(String text) {
        String message = text == null || text.isBlank() ? "Не удалось выполнить импорт" : text;
        Notification.show(message, 5000, Notification.Position.MIDDLE)
                .addThemeVariants(NotificationVariant.LUMO_ERROR);
    }
}
