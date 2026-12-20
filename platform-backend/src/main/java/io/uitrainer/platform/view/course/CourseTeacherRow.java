package io.uitrainer.platform.view.course;

import io.jmix.core.entity.annotation.JmixGeneratedValue;
import io.jmix.core.entity.annotation.JmixId;
import io.jmix.core.metamodel.annotation.JmixEntity;
import io.uitrainer.platform.entity.User;

import java.util.UUID;

/** Строка единой таблицы преподавателей курса. Не хранится в БД. */
@JmixEntity(name = "uic_CourseTeacherRow")
public class CourseTeacherRow {

    @JmixId
    @JmixGeneratedValue
    private UUID id;

    private User trainer;
    private Boolean owner = false;
    private Boolean coauthor = false;

    public UUID getId() {
        return id;
    }

    public void setId(UUID id) {
        this.id = id;
    }

    public User getTrainer() {
        return trainer;
    }

    public void setTrainer(User trainer) {
        this.trainer = trainer;
    }

    public Boolean getOwner() {
        return owner;
    }

    public void setOwner(Boolean owner) {
        this.owner = Boolean.TRUE.equals(owner);
    }

    public Boolean getCoauthor() {
        return coauthor;
    }

    public void setCoauthor(Boolean coauthor) {
        this.coauthor = Boolean.TRUE.equals(coauthor);
    }

    public String trainerLabel() {
        if (trainer == null) {
            return "";
        }
        String display = trainer.getDisplayName();
        return display == null || display.isBlank() ? trainer.getUsername() : display;
    }
}
