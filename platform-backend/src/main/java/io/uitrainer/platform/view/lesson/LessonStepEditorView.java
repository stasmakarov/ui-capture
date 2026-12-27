package io.uitrainer.platform.view.lesson;

import com.vaadin.flow.component.button.Button;
import com.vaadin.flow.component.button.ButtonVariant;
import com.vaadin.flow.component.combobox.ComboBox;
import com.vaadin.flow.component.confirmdialog.ConfirmDialog;
import com.vaadin.flow.component.html.Div;
import com.vaadin.flow.component.html.H2;
import com.vaadin.flow.component.html.Image;
import com.vaadin.flow.component.html.Span;
import com.vaadin.flow.component.icon.VaadinIcon;
import com.vaadin.flow.component.notification.Notification;
import com.vaadin.flow.component.notification.NotificationVariant;
import com.vaadin.flow.component.orderedlayout.FlexComponent;
import com.vaadin.flow.component.orderedlayout.HorizontalLayout;
import com.vaadin.flow.component.orderedlayout.VerticalLayout;
import com.vaadin.flow.component.splitlayout.SplitLayout;
import com.vaadin.flow.component.textfield.NumberField;
import com.vaadin.flow.component.textfield.TextArea;
import com.vaadin.flow.component.textfield.TextField;
import com.vaadin.flow.router.BeforeEnterEvent;
import com.vaadin.flow.router.Route;
import com.vaadin.flow.server.StreamResource;
import io.jmix.flowui.view.StandardView;
import io.jmix.flowui.view.ViewController;
import io.uitrainer.platform.entity.LessonAsset;
import io.uitrainer.platform.security.PlatformViews;
import io.uitrainer.platform.service.AccessException;
import io.uitrainer.platform.service.LessonStepEditorService;
import io.uitrainer.platform.service.LessonStepEditorService.LessonStepEditorSnapshot;
import io.uitrainer.platform.service.LessonStepEditorService.LessonStepEditorStep;
import io.uitrainer.platform.service.LessonStepEditorService.LessonStepPatch;
import io.uitrainer.platform.service.ValidationException;
import io.uitrainer.platform.view.main.MainView;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Редактор шагов текущей версии урока: список слева, экран и hotspot справа. */
@Route(value = "lessons/:id/steps", layout = MainView.class)
@ViewController(id = PlatformViews.LESSON_STEP_EDITOR)
public class LessonStepEditorView extends StandardView {

    @Autowired
    private LessonStepEditorService editor;

    private UUID lessonId;
    private LessonStepEditorSnapshot snapshot;
    private final List<EditableStep> steps = new ArrayList<>();
    private int selectedIndex;
    private boolean applying;
    private boolean hotspotListenerBound;

    private final H2 title = new H2("Редактор шагов");
    private final Span status = new Span();
    private final VerticalLayout clonePanel = new VerticalLayout();
    private final VerticalLayout stepList = new VerticalLayout();
    private final VerticalLayout editorPanel = new VerticalLayout();
    private final SplitLayout split = new SplitLayout();

    private final Image screenshot = new Image();
    private final Div hotspot = new Div();
    private final Div preview = new Div();
    private final TextArea instruction = new TextArea("Инструкция");
    private final TextArea hint = new TextArea("Подсказка");
    private final TextField expectedValue = new TextField("Ожидаемое значение");
    private final ComboBox<String> action = new ComboBox<>("Действие");
    private final TextField hotspotLabel = new TextField("Подпись hotspot");
    private final NumberField boxX = new NumberField("x");
    private final NumberField boxY = new NumberField("y");
    private final NumberField boxWidth = new NumberField("width");
    private final NumberField boxHeight = new NumberField("height");
    private final Button save = new Button("Сохранить");
    private final Button cancel = new Button("Отмена");

    public LessonStepEditorView() {
        getContent().setSizeFull();
        getContent().setPadding(true);
        title.getStyle().set("margin", "0");
        status.getStyle().set("color", "var(--lumo-secondary-text-color)");

        clonePanel.setPadding(false);
        clonePanel.setVisible(false);

        stepList.setPadding(false);
        stepList.setSpacing(false);
        stepList.setWidth("22em");
        stepList.getStyle().set("overflow", "auto");
        stepList.setId("stepEditorList");

        screenshot.getStyle().set("display", "block");
        screenshot.getStyle().set("max-width", "100%");
        screenshot.getStyle().set("max-height", "280px");
        screenshot.getStyle().set("object-fit", "contain");
        screenshot.setId("stepEditorScreenshot");
        hotspot.addClassName("uic-step-hotspot");
        hotspot.setId("stepEditorHotspot");
        preview.addClassName("uic-step-preview");
        preview.setId("stepEditorPreview");
        preview.add(screenshot, hotspot);

        instruction.setWidthFull();
        instruction.setId("stepInstruction");
        hint.setWidthFull();
        hint.setId("stepHint");
        expectedValue.setWidthFull();
        expectedValue.setId("stepExpectedValue");
        action.setItems("click", "input", "select", "key");
        action.setId("stepAction");
        hotspotLabel.setWidthFull();
        hotspotLabel.setId("stepHotspotLabel");
        for (NumberField field : List.of(boxX, boxY, boxWidth, boxHeight)) {
            field.setWidth("7em");
            field.setStep(1);
        }
        boxX.setId("stepBoxX");
        boxY.setId("stepBoxY");
        boxWidth.setId("stepBoxWidth");
        boxHeight.setId("stepBoxHeight");

        save.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
        save.setId("stepEditorSave");
        cancel.setId("stepEditorCancel");
        save.addClickListener(e -> saveChanges());
        cancel.addClickListener(e -> reload());

        instruction.addValueChangeListener(e -> writeSelectedFromForm());
        hint.addValueChangeListener(e -> writeSelectedFromForm());
        expectedValue.addValueChangeListener(e -> writeSelectedFromForm());
        action.addValueChangeListener(e -> writeSelectedFromForm());
        hotspotLabel.addValueChangeListener(e -> writeSelectedFromForm());
        boxX.addValueChangeListener(e -> writeSelectedFromForm());
        boxY.addValueChangeListener(e -> writeSelectedFromForm());
        boxWidth.addValueChangeListener(e -> writeSelectedFromForm());
        boxHeight.addValueChangeListener(e -> writeSelectedFromForm());

        HorizontalLayout boxRow = new HorizontalLayout(boxX, boxY, boxWidth, boxHeight);
        HorizontalLayout actions = new HorizontalLayout(save, cancel);
        editorPanel.setPadding(false);
        editorPanel.setSizeFull();
        editorPanel.getStyle().set("overflow", "auto");
        editorPanel.add(preview, instruction, hint, expectedValue, action, hotspotLabel, boxRow, actions);

        split.addToPrimary(stepList);
        split.addToSecondary(editorPanel);
        split.setSizeFull();
        split.setSplitterPosition(28);
        split.setId("stepEditorSplit");

        HorizontalLayout header = new HorizontalLayout(title, status);
        header.setDefaultVerticalComponentAlignment(FlexComponent.Alignment.CENTER);
        header.setWidthFull();
        getContent().add(header, clonePanel, split);
        getContent().setFlexGrow(1, split);
    }

    @Override
    public String getPageTitle() {
        return "Редактор шагов";
    }

    @Override
    public void beforeEnter(BeforeEnterEvent event) {
        lessonId = event.getRouteParameters().get("id").map(UUID::fromString).orElse(null);
        super.beforeEnter(event);
        reload();
    }

    private void reload() {
        try {
            snapshot = editor.load(lessonId);
        } catch (RuntimeException e) {
            title.setText("Редактор шагов");
            status.setText(e.getMessage());
            split.setVisible(false);
            clonePanel.setVisible(false);
            return;
        }
        title.setText("Редактор шагов: " + snapshot.lessonTitle());
        status.setText("Версия v" + snapshot.versionNo()
                + (snapshot.editableInPlace() ? " · черновик" : " · только просмотр"));
        steps.clear();
        for (LessonStepEditorStep step : snapshot.steps()) {
            steps.add(EditableStep.from(step));
        }
        selectedIndex = Math.min(selectedIndex, Math.max(0, steps.size() - 1));
        boolean showClone = snapshot.needsClone();
        clonePanel.removeAll();
        clonePanel.setVisible(showClone);
        split.setVisible(!showClone && !steps.isEmpty());
        if (showClone) {
            Span note = new Span("Текущая версия уже опубликована или отправлена на проверку. "
                    + "Чтобы править шаги, создайте новый черновик. Студенты продолжат видеть опубликованную версию.");
            Button clone = new Button("Редактировать шаги (создать новый черновик)", e -> cloneDraft());
            clone.setId("cloneDraftForSteps");
            clone.addThemeVariants(ButtonVariant.LUMO_PRIMARY);
            clone.setEnabled(snapshot.canEdit());
            clonePanel.add(note, clone);
            return;
        }
        if (steps.isEmpty()) {
            status.setText("В версии нет шагов");
            return;
        }
        boolean editable = snapshot.editableInPlace();
        setFormEditable(editable);
        renderList();
        showSelected();
    }

    private void cloneDraft() {
        try {
            snapshot = editor.cloneCurrentToDraft(lessonId);
            Notification.show("Создан черновик версии " + snapshot.versionNo(), 3000, Notification.Position.BOTTOM_END)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
            selectedIndex = 0;
            reload();
        } catch (AccessException | ValidationException | IllegalStateException e) {
            Notification.show(e.getMessage(), 5000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
        }
    }

    private void renderList() {
        stepList.removeAll();
        for (int i = 0; i < steps.size(); i++) {
            EditableStep step = steps.get(i);
            int index = i;
            Span caption = new Span((i + 1) + ". " + actionLabel(step.action) + " · " + shortText(step.instruction));
            caption.getStyle().set("flex-grow", "1");
            Button up = new Button(VaadinIcon.ARROW_UP.create(), e -> move(index, -1));
            up.setId("stepMoveUp-" + i);
            up.setEnabled(snapshot.editableInPlace() && i > 0);
            Button down = new Button(VaadinIcon.ARROW_DOWN.create(), e -> move(index, 1));
            down.setId("stepMoveDown-" + i);
            down.setEnabled(snapshot.editableInPlace() && i < steps.size() - 1);
            Button delete = new Button(VaadinIcon.TRASH.create(), e -> confirmDelete(index));
            delete.setId("stepDelete-" + i);
            delete.setEnabled(snapshot.editableInPlace() && steps.size() > 1);
            HorizontalLayout row = new HorizontalLayout(caption, up, down, delete);
            row.setWidthFull();
            row.setDefaultVerticalComponentAlignment(FlexComponent.Alignment.CENTER);
            row.addClassName("uic-step-row");
            if (i == selectedIndex) {
                row.addClassName("uic-step-row-selected");
            }
            row.addClickListener(e -> {
                selectedIndex = index;
                renderList();
                showSelected();
            });
            stepList.add(row);
        }
    }

    private void move(int index, int delta) {
        int target = index + delta;
        if (target < 0 || target >= steps.size()) {
            return;
        }
        EditableStep moved = steps.remove(index);
        steps.add(target, moved);
        selectedIndex = target;
        renderList();
        showSelected();
    }

    private void confirmDelete(int index) {
        ConfirmDialog dialog = new ConfirmDialog();
        dialog.setHeader("Удалить шаг");
        dialog.setText("Шаг " + (index + 1) + " будет удален из черновика. В уроке останется хотя бы один шаг.");
        dialog.setCancelable(true);
        dialog.setCancelText("Отмена");
        dialog.setConfirmText("Удалить");
        dialog.addConfirmListener(e -> {
            if (steps.size() <= 1) {
                return;
            }
            steps.remove(index);
            selectedIndex = Math.min(index, steps.size() - 1);
            renderList();
            showSelected();
        });
        dialog.open();
    }

    private void showSelected() {
        if (steps.isEmpty()) {
            return;
        }
        applying = true;
        EditableStep step = steps.get(selectedIndex);
        instruction.setValue(nullToEmpty(step.instruction));
        hint.setValue(nullToEmpty(step.hint));
        expectedValue.setValue(nullToEmpty(step.expectedValue));
        expectedValue.setVisible("input".equals(step.action) || "select".equals(step.action) || "key".equals(step.action));
        action.setValue(step.action);
        hotspotLabel.setValue(nullToEmpty(step.hotspotLabel));
        boxX.setValue(step.boxX);
        boxY.setValue(step.boxY);
        boxWidth.setValue(step.boxWidth);
        boxHeight.setValue(step.boxHeight);
        loadScreenshot(step);
        applying = false;
        updateOverlay(step);
        bindHotspotDrag(step);
    }

    private void writeSelectedFromForm() {
        if (applying || steps.isEmpty() || snapshot == null || !snapshot.editableInPlace()) {
            return;
        }
        EditableStep step = steps.get(selectedIndex);
        step.instruction = instruction.getValue();
        step.hint = hint.getValue();
        step.expectedValue = expectedValue.getValue();
        if (action.getValue() != null) {
            step.action = action.getValue();
        }
        step.hotspotLabel = hotspotLabel.getValue();
        step.boxX = valueOrZero(boxX);
        step.boxY = valueOrZero(boxY);
        step.boxWidth = valueOrZero(boxWidth);
        step.boxHeight = valueOrZero(boxHeight);
        for (EditableStep other : steps) {
            if (other != step && step.screenshotPath.equals(other.screenshotPath)
                    && step.hotspotId.equals(other.hotspotId)) {
                other.hotspotLabel = step.hotspotLabel;
                other.boxX = step.boxX;
                other.boxY = step.boxY;
                other.boxWidth = step.boxWidth;
                other.boxHeight = step.boxHeight;
            }
        }
        expectedValue.setVisible("input".equals(step.action) || "select".equals(step.action) || "key".equals(step.action));
        updateOverlay(step);
        renderList();
    }

    private void loadScreenshot(EditableStep step) {
        LessonAsset asset = editor.screenshotAsset(snapshot.versionId(), step.screenshotPath);
        if (asset == null) {
            screenshot.setSrc("");
            screenshot.setAlt("Скриншот экрана недоступен");
            return;
        }
        StreamResource resource = new StreamResource(
                step.screenId + ".png",
                () -> editor.openAsset(asset));
        resource.setContentType(asset.getMime() == null ? "image/png" : asset.getMime());
        screenshot.setSrc(resource);
        screenshot.setAlt(step.screenTitle);
    }

    private void updateOverlay(EditableStep step) {
        preview.getElement().setAttribute("data-vw", String.valueOf(step.viewportWidth));
        preview.getElement().setAttribute("data-vh", String.valueOf(step.viewportHeight));
        preview.getElement().executeJs(
                """
                const preview = this;
                const img = preview.querySelector('img');
                const box = preview.querySelector('.uic-step-hotspot');
                const place = () => {
                  const vw = Number(preview.dataset.vw) || (img && img.naturalWidth) || 1;
                  const vh = Number(preview.dataset.vh) || (img && img.naturalHeight) || 1;
                  const scaleX = img && img.clientWidth ? img.clientWidth / vw : 1;
                  const scaleY = img && img.clientHeight ? img.clientHeight / vh : 1;
                  box.style.left = ($0 * scaleX) + 'px';
                  box.style.top = ($1 * scaleY) + 'px';
                  box.style.width = Math.max(4, $2 * scaleX) + 'px';
                  box.style.height = Math.max(4, $3 * scaleY) + 'px';
                };
                place();
                if (img) img.onload = place;
                """,
                step.boxX, step.boxY, step.boxWidth, step.boxHeight);
    }

    private void bindHotspotDrag(EditableStep step) {
        if (snapshot == null || !snapshot.editableInPlace()) {
            return;
        }
        preview.getElement().executeJs(
                """
                const preview = this;
                const img = preview.querySelector('img');
                const box = preview.querySelector('.uic-step-hotspot');
                if (!box || box.dataset.bound === '1') return;
                box.dataset.bound = '1';
                const handle = document.createElement('div');
                handle.className = 'uic-step-hotspot-handle';
                box.appendChild(handle);
                const toLesson = (clientX, clientY) => {
                  const rect = preview.getBoundingClientRect();
                  const vw = Number(preview.dataset.vw) || (img && img.naturalWidth) || 1;
                  const vh = Number(preview.dataset.vh) || (img && img.naturalHeight) || 1;
                  const scaleX = (img && img.clientWidth ? img.clientWidth : rect.width) / vw;
                  const scaleY = (img && img.clientHeight ? img.clientHeight : rect.height) / vh;
                  return { x: (clientX - rect.left) / scaleX, y: (clientY - rect.top) / scaleY, scaleX, scaleY };
                };
                let mode = null;
                let start = null;
                const onMove = (ev) => {
                  if (!mode) return;
                  const now = toLesson(ev.clientX, ev.clientY);
                  let x = Number(box.dataset.x), y = Number(box.dataset.y);
                  let w = Number(box.dataset.w), h = Number(box.dataset.h);
                  if (mode === 'move') {
                    x = start.bx + (now.x - start.x);
                    y = start.by + (now.y - start.y);
                  } else {
                    w = Math.max(4, start.bw + (now.x - start.x));
                    h = Math.max(4, start.bh + (now.y - start.y));
                  }
                  box.dataset.x = x; box.dataset.y = y; box.dataset.w = w; box.dataset.h = h;
                  box.style.left = (x * now.scaleX) + 'px';
                  box.style.top = (y * now.scaleY) + 'px';
                  box.style.width = (w * now.scaleX) + 'px';
                  box.style.height = (h * now.scaleY) + 'px';
                };
                const onUp = () => {
                  if (!mode) return;
                  mode = null;
                  preview.dispatchEvent(new CustomEvent('hotspot-change', { detail: {
                    x: Number(box.dataset.x), y: Number(box.dataset.y),
                    w: Number(box.dataset.w), h: Number(box.dataset.h)
                  }}));
                };
                box.addEventListener('mousedown', (ev) => {
                  if (ev.target === handle) return;
                  ev.preventDefault();
                  const now = toLesson(ev.clientX, ev.clientY);
                  mode = 'move';
                  start = { x: now.x, y: now.y, bx: Number(box.dataset.x), by: Number(box.dataset.y),
                            bw: Number(box.dataset.w), bh: Number(box.dataset.h) };
                });
                handle.addEventListener('mousedown', (ev) => {
                  ev.preventDefault();
                  ev.stopPropagation();
                  const now = toLesson(ev.clientX, ev.clientY);
                  mode = 'resize';
                  start = { x: now.x, y: now.y, bx: Number(box.dataset.x), by: Number(box.dataset.y),
                            bw: Number(box.dataset.w), bh: Number(box.dataset.h) };
                });
                window.addEventListener('mousemove', onMove);
                window.addEventListener('mouseup', onUp);
                """,
                step.boxX, step.boxY, step.boxWidth, step.boxHeight);
        preview.getElement().executeJs(
                "this.querySelector('.uic-step-hotspot').dataset.x=$0;"
                        + "this.querySelector('.uic-step-hotspot').dataset.y=$1;"
                        + "this.querySelector('.uic-step-hotspot').dataset.w=$2;"
                        + "this.querySelector('.uic-step-hotspot').dataset.h=$3;",
                step.boxX, step.boxY, step.boxWidth, step.boxHeight);
        if (!hotspotListenerBound) {
            hotspotListenerBound = true;
            preview.getElement().addEventListener("hotspot-change", event -> {
                var detail = event.getEventData();
                applying = true;
                boxX.setValue(detail.getNumber("event.detail.x"));
                boxY.setValue(detail.getNumber("event.detail.y"));
                boxWidth.setValue(detail.getNumber("event.detail.w"));
                boxHeight.setValue(detail.getNumber("event.detail.h"));
                applying = false;
                writeSelectedFromForm();
            }).addEventData("event.detail.x").addEventData("event.detail.y")
                    .addEventData("event.detail.w").addEventData("event.detail.h");
        }
    }

    private void saveChanges() {
        if (snapshot == null || !snapshot.editableInPlace()) {
            return;
        }
        writeSelectedFromForm();
        try {
            List<LessonStepPatch> patches = steps.stream().map(EditableStep::toPatch).toList();
            snapshot = editor.save(snapshot.versionId(), patches);
            Notification.show("Шаги сохранены", 3000, Notification.Position.BOTTOM_END)
                    .addThemeVariants(NotificationVariant.LUMO_SUCCESS);
            reload();
        } catch (AccessException | ValidationException | IllegalStateException e) {
            Notification.show(e.getMessage(), 5000, Notification.Position.MIDDLE)
                    .addThemeVariants(NotificationVariant.LUMO_ERROR);
        }
    }

    private void setFormEditable(boolean editable) {
        instruction.setReadOnly(!editable);
        hint.setReadOnly(!editable);
        expectedValue.setReadOnly(!editable);
        action.setReadOnly(!editable);
        hotspotLabel.setReadOnly(!editable);
        boxX.setReadOnly(!editable);
        boxY.setReadOnly(!editable);
        boxWidth.setReadOnly(!editable);
        boxHeight.setReadOnly(!editable);
        save.setEnabled(editable);
    }

    private static String actionLabel(String action) {
        return switch (action == null ? "" : action) {
            case "input" -> "Ввод";
            case "select" -> "Список";
            case "key" -> "Клавиша";
            default -> "Клик";
        };
    }

    private static String shortText(String text) {
        if (text == null || text.isBlank()) {
            return "без инструкции";
        }
        return text.length() > 48 ? text.substring(0, 45) + "…" : text;
    }

    private static String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    private static double valueOrZero(NumberField field) {
        return field.getValue() == null ? 0 : field.getValue();
    }

    private static final class EditableStep {
        String id;
        String action;
        String instruction;
        String hint;
        String expectedValue;
        String screenId;
        String screenTitle;
        String screenshotPath;
        int viewportWidth;
        int viewportHeight;
        String hotspotId;
        String hotspotLabel;
        double boxX;
        double boxY;
        double boxWidth;
        double boxHeight;

        static EditableStep from(LessonStepEditorStep step) {
            EditableStep copy = new EditableStep();
            copy.id = step.id();
            copy.action = step.action();
            copy.instruction = step.instruction();
            copy.hint = step.hint();
            copy.expectedValue = step.expectedValue();
            copy.screenId = step.screenId();
            copy.screenTitle = step.screenTitle();
            copy.screenshotPath = step.screenshotPath();
            copy.viewportWidth = step.viewportWidth();
            copy.viewportHeight = step.viewportHeight();
            copy.hotspotId = step.hotspotId();
            copy.hotspotLabel = step.hotspotLabel();
            copy.boxX = step.boxX();
            copy.boxY = step.boxY();
            copy.boxWidth = step.boxWidth();
            copy.boxHeight = step.boxHeight();
            return copy;
        }

        LessonStepPatch toPatch() {
            return new LessonStepPatch(id, instruction, hint, expectedValue, action, hotspotLabel,
                    boxX, boxY, boxWidth, boxHeight);
        }
    }
}
