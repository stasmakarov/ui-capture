package io.uitrainer.platform.service;

import io.jmix.core.DataManager;
import io.jmix.core.FetchPlan;
import io.jmix.core.FileRef;
import io.jmix.core.FileStorage;
import io.jmix.core.FileStorageLocator;
import io.jmix.core.SaveContext;
import io.jmix.core.security.AccessDeniedException;
import io.uitrainer.platform.entity.Course;
import io.uitrainer.platform.entity.CourseMaterial;
import io.uitrainer.platform.entity.CourseMaterialType;
import io.uitrainer.platform.entity.CourseStatus;
import org.springframework.core.io.InputStreamResource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.lang.Nullable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.InputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@Service
public class CourseMaterialService {

    public static final String PORTAL_DOWNLOAD_PREFIX = "/api/portal/courses/";
    public static final String PUBLIC_DOWNLOAD_PREFIX = "/api/public/courses/";

    private final DataManager dataManager;
    private final FileStorageLocator fileStorageLocator;
    private final CourseAccessService courseAccess;
    private final CourseMaterialAccess materialAccess;

    public CourseMaterialService(DataManager dataManager, FileStorageLocator fileStorageLocator,
                                 CourseAccessService courseAccess, CourseMaterialAccess materialAccess) {
        this.dataManager = dataManager;
        this.fileStorageLocator = fileStorageLocator;
        this.courseAccess = courseAccess;
        this.materialAccess = materialAccess;
    }

    public List<CourseMaterial> list(UUID courseId) {
        if (courseId == null) {
            return List.of();
        }
        return dataManager.unconstrained().load(CourseMaterial.class)
                .query("select m from uic_CourseMaterial m where m.course.id = :c order by m.sortOrder, m.createdDate")
                .parameter("c", courseId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.INSTANCE_NAME))
                .list();
    }

    public List<Map<String, Object>> portalDtos(UUID courseId) {
        return dtos(courseId, PORTAL_DOWNLOAD_PREFIX);
    }

    public List<Map<String, Object>> publicDtos(UUID courseId) {
        return dtos(courseId, PUBLIC_DOWNLOAD_PREFIX);
    }

    public int nextSortOrder(UUID courseId) {
        Integer max = dataManager.unconstrained().loadValue(
                        "select max(m.sortOrder) from uic_CourseMaterial m where m.course.id = :c", Integer.class)
                .parameter("c", courseId)
                .optional()
                .orElse(null);
        return (max == null ? 0 : max) + 1;
    }

    @Transactional
    public CourseMaterial save(CourseMaterial material) {
        Course course = requireCourse(material);
        assertCanEdit(course);
        fillFileMetadata(material);
        CourseMaterialRules.validate(material);
        if (material.getSortOrder() == null || material.getSortOrder() == 0) {
            if (material.getId() == null || dataManager.unconstrained().load(CourseMaterial.class)
                    .id(material.getId()).optional().isEmpty()) {
                material.setSortOrder(nextSortOrder(course.getId()));
            }
        }
        FileRef previous = previousFile(material);
        CourseMaterial saved = dataManager.save(material);
        if (previous != null && (saved.getFileRef() == null || !previous.equals(saved.getFileRef()))) {
            removeQuietly(previous);
        }
        return saved;
    }

    @Transactional
    public void delete(CourseMaterial material) {
        if (material == null || material.getId() == null) {
            return;
        }
        CourseMaterial stored = dataManager.unconstrained().load(CourseMaterial.class)
                .id(material.getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .optional()
                .orElse(null);
        if (stored == null) {
            return;
        }
        assertCanEdit(stored.getCourse());
        FileRef file = stored.getFileRef();
        dataManager.remove(stored);
        removeQuietly(file);
        normalize(stored.getCourse().getId());
    }

    @Transactional
    public boolean reorder(UUID courseId, UUID materialId, int delta) {
        Course course = dataManager.unconstrained().load(Course.class).id(courseId).one();
        assertCanEdit(course);
        List<CourseMaterial> ordered = new ArrayList<>(list(courseId));
        CourseMaterial selected = ordered.stream()
                .filter(item -> item.getId().equals(materialId))
                .findFirst()
                .orElse(null);
        if (selected == null || !SortOrders.move(ordered, selected, delta)) {
            return false;
        }
        SortOrders.normalize(ordered, CourseMaterial::setSortOrder);
        dataManager.unconstrained().save(new SaveContext().saving(ordered.toArray()));
        return true;
    }

    @Transactional
    public void normalize(UUID courseId) {
        List<CourseMaterial> ordered = new ArrayList<>(list(courseId));
        SortOrders.normalize(ordered, CourseMaterial::setSortOrder);
        if (!ordered.isEmpty()) {
            dataManager.unconstrained().save(new SaveContext().saving(ordered.toArray()));
        }
    }

    public void cleanupCourseFiles(UUID courseId) {
        if (courseId == null) {
            return;
        }
        for (CourseMaterial material : list(courseId)) {
            removeQuietly(material.getFileRef());
        }
    }

    public CourseMaterial requirePortalMaterial(UUID courseId, UUID materialId) {
        materialAccess.requirePortalCourse(courseId);
        return requireMaterial(courseId, materialId, false);
    }

    public CourseMaterial requirePublicMaterial(UUID courseId, UUID materialId) {
        materialAccess.requirePublicCourse(courseId);
        return requireMaterial(courseId, materialId, true);
    }

    public ResponseEntity<?> download(CourseMaterial material) {
        if (material.getType() != CourseMaterialType.FILE || material.getFileRef() == null) {
            throw new AccessException("Материал не найден");
        }
        FileStorage storage = fileStorageLocator.getDefault();
        InputStream stream = storage.openStream(material.getFileRef());
        String contentType = material.getContentType();
        if (contentType == null || contentType.isBlank()) {
            contentType = material.getFileRef().getContentType();
        }
        MediaType mediaType;
        try {
            mediaType = contentType == null || contentType.isBlank()
                    ? MediaType.APPLICATION_OCTET_STREAM
                    : MediaType.parseMediaType(contentType);
        } catch (Exception e) {
            mediaType = MediaType.APPLICATION_OCTET_STREAM;
        }
        boolean inline = CourseMaterialRules.inlineContentType(mediaType.toString());
        String fileName = CourseMaterialRules.sanitizeFileName(
                material.getFileName() != null ? material.getFileName() : material.getFileRef().getFileName());
        return ResponseEntity.ok()
                .contentType(mediaType)
                .header("X-Content-Type-Options", "nosniff")
                .header(HttpHeaders.CONTENT_DISPOSITION, contentDisposition(inline, fileName))
                .header(HttpHeaders.CACHE_CONTROL, "private, no-store")
                .body(new InputStreamResource(stream));
    }

    public static String contentDisposition(boolean inline, String fileName) {
        String sanitized = CourseMaterialRules.sanitizeFileName(fileName);
        String encoded = URLEncoder.encode(sanitized, StandardCharsets.UTF_8).replace("+", "%20");
        String ascii = sanitized.replaceAll("[^\\x20-\\x7E]", "_");
        String type = inline ? "inline" : "attachment";
        return type + "; filename=\"" + ascii + "\"; filename*=UTF-8''" + encoded;
    }

    public void fillFileMetadata(CourseMaterial material) {
        if (material.getType() != CourseMaterialType.FILE || material.getFileRef() == null) {
            return;
        }
        FileRef ref = material.getFileRef();
        if (material.getFileName() == null || material.getFileName().isBlank()) {
            material.setFileName(ref.getFileName());
        }
        if (material.getContentType() == null || material.getContentType().isBlank()) {
            material.setContentType(ref.getContentType());
        }
        if (material.getFileSize() == null) {
            material.setFileSize(measure(ref));
        }
        if (material.getFileSize() != null && material.getFileSize() > CourseMaterialRules.MAX_FILE_BYTES) {
            throw new ValidationException("Размер файла не больше 50 МБ");
        }
    }

    public static String formatSize(@Nullable Long bytes) {
        if (bytes == null || bytes < 0) {
            return "";
        }
        if (bytes < 1024) {
            return bytes + " Б";
        }
        double kb = bytes / 1024.0;
        if (kb < 1024) {
            return String.format(java.util.Locale.US, kb >= 10 ? "%.0f КБ" : "%.1f КБ", kb);
        }
        double mb = kb / 1024.0;
        return String.format(java.util.Locale.US, mb >= 10 ? "%.0f МБ" : "%.1f МБ", mb);
    }

    public static String hostOf(@Nullable String url) {
        if (url == null || url.isBlank()) {
            return "";
        }
        try {
            String host = java.net.URI.create(url.trim()).getHost();
            return host == null ? url : host;
        } catch (IllegalArgumentException e) {
            return url;
        }
    }

    private List<Map<String, Object>> dtos(UUID courseId, String downloadPrefix) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (CourseMaterial material : list(courseId)) {
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("id", material.getId());
            row.put("type", material.getType() == null ? null : material.getType().getId());
            row.put("title", material.getTitle());
            row.put("description", material.getDescription());
            row.put("fileName", material.getFileName());
            row.put("contentType", material.getContentType());
            row.put("fileSize", material.getFileSize());
            if (material.getType() == CourseMaterialType.FILE) {
                row.put("downloadUrl", downloadPrefix + courseId + "/materials/" + material.getId() + "/download");
                row.put("externalUrl", null);
            } else {
                row.put("downloadUrl", null);
                row.put("externalUrl", material.getExternalUrl());
            }
            rows.add(row);
        }
        return rows;
    }

    private CourseMaterial requireMaterial(UUID courseId, UUID materialId, boolean notFound) {
        if (materialId == null) {
            throw new ValidationException("Не задан идентификатор материала");
        }
        CourseMaterial material = dataManager.unconstrained().load(CourseMaterial.class)
                .id(materialId)
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("course", FetchPlan.BASE))
                .optional()
                .orElseThrow(() -> new AccessException("Материал не найден"));
        if (material.getCourse() == null || !courseId.equals(material.getCourse().getId())) {
            throw new AccessException("Материал не найден");
        }
        if (notFound && material.getType() != CourseMaterialType.FILE) {
            throw new AccessException("Материал не найден");
        }
        return material;
    }

    private Course requireCourse(CourseMaterial material) {
        if (material.getCourse() == null || material.getCourse().getId() == null) {
            throw new ValidationException("Материал должен быть привязан к курсу");
        }
        return dataManager.unconstrained().load(Course.class)
                .id(material.getCourse().getId())
                .fetchPlan(fp -> fp.addFetchPlan(FetchPlan.BASE).add("owner", FetchPlan.INSTANCE_NAME))
                .one();
    }

    private void assertCanEdit(Course course) {
        if (!courseAccess.canEdit(course)) {
            throw new AccessDeniedException("entity", "uic_CourseMaterial", "update");
        }
        if (course.getStatus() == CourseStatus.ARCHIVED) {
            throw new ConflictException(CourseLifecycleService.ARCHIVED_READ_ONLY);
        }
    }

    @Nullable
    private FileRef previousFile(CourseMaterial material) {
        if (material.getId() == null) {
            return null;
        }
        return dataManager.unconstrained().load(CourseMaterial.class)
                .id(material.getId())
                .fetchPlan(FetchPlan.BASE)
                .optional()
                .map(CourseMaterial::getFileRef)
                .orElse(null);
    }

    private long measure(FileRef ref) {
        try (InputStream in = fileStorageLocator.getDefault().openStream(ref)) {
            long total = 0;
            byte[] buf = new byte[8192];
            int read;
            while ((read = in.read(buf)) >= 0) {
                total += read;
                if (total > CourseMaterialRules.MAX_FILE_BYTES) {
                    return total;
                }
            }
            return total;
        } catch (Exception e) {
            throw new ValidationException("Не удалось прочитать файл");
        }
    }

    private void removeQuietly(@Nullable FileRef ref) {
        if (ref == null) {
            return;
        }
        try {
            fileStorageLocator.getDefault().removeFile(ref);
        } catch (RuntimeException ignored) {
            /* файл мог уже отсутствовать */
        }
    }
}
