package io.uitrainer.platform.view.group;

import com.vaadin.flow.component.UI;
import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.datetimepicker.DateTimePicker;
import com.vaadin.flow.component.dialog.Dialog;
import com.vaadin.flow.component.html.Paragraph;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.textfield.IntegerField;
import com.vaadin.flow.component.textfield.TextField;
import io.uitrainer.platform.entity.GroupStatus;
import io.uitrainer.platform.entity.StudyGroup;
import io.uitrainer.platform.entity.StudyGroupInvite;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.ConflictException;
import io.uitrainer.platform.service.StudyGroupInviteService;
import io.uitrainer.platform.service.ValidationException;

import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;

/** Вкладка «Приглашения» карточки учебной группы. */
final class StudyGroupInvitePanel {

    private static final DateTimeFormatter WHEN = DateTimeFormatter.ofPattern("dd.MM.yyyy HH:mm");

    private StudyGroupInvitePanel() {
    }

    static void render(VerticalLayout host, StudyGroup group, boolean saved, boolean canManage,
                       StudyGroupInviteService invites, Runnable refresh) {
        host.removeAll();
        host.setPadding(true);
        host.setSpacing(true);
        host.setWidthFull();
        if (!saved || group == null || group.getId() == null) {
            host.add(new Paragraph("Сначала сохраните группу, затем можно создать приглашение."));
            return;
        }
        host.add(new Paragraph("Студенты вступают в группу по короткому коду или ссылке. "
                + "Код можно отозвать и выпустить новый."));
        if (!invites.portalUrlConfigured()) {
            host.add(new Paragraph("Адрес портала не задан. Укажите UITRAINER_PORTAL_URL, "
                    + "чтобы получить полную ссылку. Пока копируется путь /join/{код}."));
        }
        StudyGroupInvite loaded = null;
        try {
            loaded = canManage ? invites.activeInvite(group.getId()) : null;
        } catch (AccessException ex) {
            host.add(error(ex.getMessage()));
            return;
        }
        final StudyGroupInvite active = loaded;
        boolean closed = group.getStatus() == GroupStatus.CLOSED;
        if (active == null) {
            host.add(new Span("Активного приглашения нет."));
        } else {
            host.add(inviteDetails(active, invites));
        }
        if (!canManage) {
            return;
        }
        HorizontalLayout actions = new HorizontalLayout();
        actions.setPadding(false);
        Button generate = new Button(active == null ? "Создать приглашение" : "Создать новое",
                e -> openGenerate(group, invites, refresh, active != null));
        generate.setId("generateInviteButton");
        generate.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        generate.setEnabled(!closed);
        actions.add(generate);
        if (active != null) {
            Button revoke = new Button("Отозвать", e -> revoke(group, invites, refresh));
            revoke.setId("revokeInviteButton");
            revoke.addThemeVariants(ButtonVariant.LUMO_ERROR);
            actions.add(revoke);
        }
        host.add(actions);
        if (closed) {
            host.add(new Paragraph("Закрытая группа не принимает новых студентов по приглашению."));
        }
    }

    private static VerticalLayout inviteDetails(StudyGroupInvite invite, StudyGroupInviteService invites) {
        VerticalLayout box = new VerticalLayout();
        box.setPadding(false);
        box.setSpacing(true);
        box.setWidthFull();

        TextField code = new TextField("Код приглашения");
        code.setId("inviteCodeField");
        code.setValue(invite.getCode() == null ? "" : invite.getCode());
        code.setReadOnly(true);
        code.setWidth("16em");
        Button copyCode = new Button("Копировать код", e -> copy(code.getValue(), "Код скопирован"));
        copyCode.setId("copyInviteCodeButton");

        TextField link = new TextField("Ссылка");
        link.setId("inviteLinkField");
        link.setValue(invites.inviteLink(invite.getCode()));
        link.setReadOnly(true);
        link.setWidthFull();
        Button copyLink = new Button("Копировать ссылку", e -> copy(link.getValue(), "Ссылка скопирована"));
        copyLink.setId("copyInviteLinkButton");

        int used = invite.getUsedCount() == null ? 0 : invite.getUsedCount();
        String usage = invite.getMaxUses() == null
                ? "Использовано: " + used
                : "Использовано: " + used + " из " + invite.getMaxUses();
        Span usedSpan = new Span(usage);
        usedSpan.setId("inviteUsedCount");

        box.add(row(code, copyCode), row(link, copyLink), usedSpan);
        if (invite.getExpiresAt() != null) {
            Span expiry = new Span("Действует до: " + WHEN.format(invite.getExpiresAt().atZoneSameInstant(ZoneId.systemDefault())));
            expiry.setId("inviteExpiresAt");
            box.add(expiry);
        }
        return box;
    }

    private static HorizontalLayout row(TextField field, Button button) {
        HorizontalLayout row = new HorizontalLayout(field, button);
        row.setWidthFull();
        row.setAlignItems(HorizontalLayout.Alignment.END);
        row.expand(field);
        return row;
    }

    private static void openGenerate(StudyGroup group, StudyGroupInviteService invites, Runnable refresh,
                                     boolean replacing) {
        Dialog dialog = new Dialog();
        dialog.setHeaderTitle(replacing ? "Новое приглашение" : "Создать приглашение");
        dialog.setWidth("28em");
        DateTimePicker expires = new DateTimePicker("Действует до");
        expires.setId("inviteExpiresField");
        expires.setWidthFull();
        IntegerField maxUses = new IntegerField("Лимит использований");
        maxUses.setId("inviteMaxUsesField");
        maxUses.setMin(1);
        maxUses.setWidthFull();
        maxUses.setHelperText("Необязательно. Пусто — без ограничения.");
        VerticalLayout body = new VerticalLayout(
                new Paragraph("Срок и лимит можно не указывать."),
                expires,
                maxUses);
        body.setPadding(false);
        dialog.add(body);
        Button cancel = new Button("Отмена", e -> dialog.close());
        Button save = new Button(replacing ? "Создать новое" : "Создать", e -> {
            try {
                OffsetDateTime expiresAt = toOffset(expires.getValue());
                Integer limit = maxUses.getValue();
                invites.create(group.getId(), expiresAt, limit);
                dialog.close();
                notifySuccess(replacing ? "Новое приглашение создано" : "Приглашение создано");
                refresh.run();
            } catch (AccessException | ConflictException | ValidationException ex) {
                notifyError(ex.getMessage());
            }
        });
        save.setId("confirmGenerateInviteButton");
        save.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        dialog.getFooter().add(cancel, save);
        dialog.open();
    }

    private static void revoke(StudyGroup group, StudyGroupInviteService invites, Runnable refresh) {
        try {
            invites.revoke(group.getId());
            notifySuccess("Приглашение отозвано");
            refresh.run();
        } catch (AccessException | ConflictException | ValidationException ex) {
            notifyError(ex.getMessage());
        }
    }

    private static OffsetDateTime toOffset(LocalDateTime value) {
        if (value == null) {
            return null;
        }
        return value.atZone(ZoneId.systemDefault()).toOffsetDateTime();
    }

    private static void copy(String value, String success) {
        if (value == null || value.isBlank()) {
            notifyError("Нечего копировать");
            return;
        }
        UI ui = UI.getCurrent();
        if (ui != null) {
            ui.getPage().executeJs("navigator.clipboard.writeText($0)", value);
        }
        notifySuccess(success);
    }

    private static Paragraph error(String message) {
        Paragraph p = new Paragraph(message);
        p.getStyle().set("color", "var(--lumo-error-text-color)");
        return p;
    }

    private static void notifySuccess(String message) {
        Notification.show(message, 3000, Notification.Position.MIDDLE)
                .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
    }

    private static void notifyError(String message) {
        Notification.show(message, 4000, Notification.Position.MIDDLE)
                .addThemeVariants(NotificationVariant.LUMO_ERROR);
    }
}
