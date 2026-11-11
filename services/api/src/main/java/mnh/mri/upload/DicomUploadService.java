package mnh.mri.upload;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import mnh.mri.upload.dto.UploadResultDto;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancUploadException;

@Service
public class DicomUploadService {

  private static final Logger log = LoggerFactory.getLogger(DicomUploadService.class);

  // DICOM standard: 128-byte preamble followed by "DICM" magic bytes
  private static final int PREAMBLE_LEN = 128;
  private static final byte[] MAGIC = {'D', 'I', 'C', 'M'};

  // Orthanc returns HTTP 200 for new instances, 302 for duplicates already present
  private static final String STATUS_ALREADY_STORED = "AlreadyStored";

  private final OrthancClient orthancClient;

  public DicomUploadService(OrthancClient orthancClient) {
    this.orthancClient = orthancClient;
  }

  public UploadResultDto uploadBatch(List<MultipartFile> files) throws IOException {
    int uploaded = 0, duplicates = 0, invalid = 0;
    List<String> errors = new ArrayList<>();

    for (MultipartFile file : files) {
      if (file.isEmpty()) continue;
      UploadResultDto r = upload(file);
      uploaded += r.uploaded();
      duplicates += r.duplicates();
      invalid += r.invalid();
      errors.addAll(r.errors());
    }

    log.info("Batch upload complete: files={} uploaded={} duplicates={} invalid={}",
        files.size(), uploaded, duplicates, invalid);
    return new UploadResultDto(uploaded, duplicates, invalid, errors);
  }

  public UploadResultDto upload(MultipartFile file) throws IOException {
    String filename = file.getOriginalFilename() != null ? file.getOriginalFilename() : "upload";
    String lc = filename.toLowerCase();

    if (lc.endsWith(".zip")) {
      return processZip(file.getInputStream(), filename);
    } else {
      return processSingleFile(file.getBytes(), filename);
    }
  }

  // ── ZIP processing ───────────────────────────────────────────────────────

  private UploadResultDto processZip(InputStream zipStream, String zipName) throws IOException {
    int uploaded = 0, duplicates = 0, invalid = 0;
    List<String> errors = new ArrayList<>();

    try (ZipInputStream zis = new ZipInputStream(zipStream)) {
      ZipEntry entry;
      while ((entry = zis.getNextEntry()) != null) {
        if (entry.isDirectory()) {
          zis.closeEntry();
          continue;
        }
        String entryName = entry.getName();
        byte[] bytes = readFully(zis);
        zis.closeEntry();

        if (!isDicom(bytes)) {
          if (isPossiblyDicomByName(entryName)) {
            // Named like DICOM but magic bytes absent — report as invalid
            invalid++;
            errors.add(entryName + ": not a valid DICOM file (missing DICM preamble)");
          }
          // Silently skip non-DICOM files in ZIP (thumbnails, manifests, etc.)
          continue;
        }

        try {
          String result = sendToOrthanc(bytes, entryName);
          if (STATUS_ALREADY_STORED.equals(result)) {
            duplicates++;
          } else {
            uploaded++;
          }
        } catch (OrthancUploadException e) {
          invalid++;
          errors.add(entryName + ": " + e.getMessage());
        }
      }
    }

    log.info("ZIP upload complete: zip={} uploaded={} duplicates={} invalid={}",
        zipName, uploaded, duplicates, invalid);
    return new UploadResultDto(uploaded, duplicates, invalid, errors);
  }

  // ── Single file processing ───────────────────────────────────────────────

  private UploadResultDto processSingleFile(byte[] bytes, String filename) {
    if (!isDicom(bytes)) {
      return new UploadResultDto(0, 0, 1,
          List.of(filename + ": not a valid DICOM file (missing DICM magic bytes at offset 128)"));
    }

    try {
      String result = sendToOrthanc(bytes, filename);
      if (STATUS_ALREADY_STORED.equals(result)) {
        return new UploadResultDto(0, 1, 0, List.of());
      }
      log.info("Single DICOM upload: file={} orthancId={}", filename, result);
      return new UploadResultDto(1, 0, 0, List.of());
    } catch (OrthancUploadException e) {
      return new UploadResultDto(0, 0, 1, List.of(filename + ": " + e.getMessage()));
    }
  }

  // ── Orthanc interaction ──────────────────────────────────────────────────

  /**
   * Returns the Orthanc instance ID, STATUS_ALREADY_STORED, or throws OrthancUploadException.
   */
  private String sendToOrthanc(byte[] dicomBytes, String label) {
    String id = orthancClient.uploadInstance(dicomBytes); // throws OrthancUploadException on failure
    if (id == null || id.isBlank()) return STATUS_ALREADY_STORED;
    log.debug("Stored DICOM instance in Orthanc: label={} id={}", label, id);
    return id;
  }

  // ── DICOM validation ─────────────────────────────────────────────────────

  static boolean isDicom(byte[] bytes) {
    if (bytes == null || bytes.length < PREAMBLE_LEN + MAGIC.length) return false;
    return Arrays.equals(bytes, PREAMBLE_LEN, PREAMBLE_LEN + MAGIC.length,
        MAGIC, 0, MAGIC.length);
  }

  private static boolean isPossiblyDicomByName(String name) {
    String lc = name.toLowerCase();
    return lc.endsWith(".dcm") || lc.endsWith(".dicom") || lc.endsWith(".ima");
  }

  // ── Utility ──────────────────────────────────────────────────────────────

  private static byte[] readFully(InputStream is) throws IOException {
    ByteArrayOutputStream buf = new ByteArrayOutputStream();
    byte[] chunk = new byte[8192];
    int n;
    while ((n = is.read(chunk)) != -1) buf.write(chunk, 0, n);
    return buf.toByteArray();
  }
}
