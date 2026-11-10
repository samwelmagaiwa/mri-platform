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

        String result = sendToOrthanc(bytes, entryName);
        if (result == null) {
          invalid++;
          errors.add(entryName + ": Orthanc rejected upload");
        } else if (STATUS_ALREADY_STORED.equals(result)) {
          duplicates++;
        } else {
          uploaded++;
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
          List.of(filename + ": not a valid DICOM file (missing DICM preamble)"));
    }

    String result = sendToOrthanc(bytes, filename);
    if (result == null) {
      return new UploadResultDto(0, 0, 1,
          List.of(filename + ": Orthanc rejected upload"));
    }
    if (STATUS_ALREADY_STORED.equals(result)) {
      return new UploadResultDto(0, 1, 0, List.of());
    }
    log.info("Single DICOM upload: file={} orthancId={}", filename, result);
    return new UploadResultDto(1, 0, 0, List.of());
  }

  // ── Orthanc interaction ──────────────────────────────────────────────────

  private String sendToOrthanc(byte[] dicomBytes, String label) {
    try {
      String id = orthancClient.uploadInstance(dicomBytes);
      if (id == null) return null;
      // If Orthanc returns the special already-stored status we surface it
      return id.isBlank() ? STATUS_ALREADY_STORED : id;
    } catch (Exception e) {
      log.warn("Error uploading {} to Orthanc: {}", label, e.getMessage());
      return null;
    }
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
