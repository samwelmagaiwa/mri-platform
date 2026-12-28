package mnh.mri.audit;

import java.io.IOException;
import java.io.Writer;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import mnh.mri.auth.entity.AuditLog;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.stereotype.Component;

/**
 * Writes filtered audit entries as CSV (RFC 4180, UTF-8 with BOM so Excel shows
 * Swahili/accented names correctly), newest first, in pages to bound memory.
 */
@Component
public class AuditCsvExporter {

  /** Hard cap per export; narrow the date range for more. */
  public static final int MAX_ROWS = 100_000;
  private static final int PAGE_SIZE = 1_000;
  private static final String HEADER =
      "id,timestamp_utc,user_id,username,action,outcome,resource_type,resource_id,ip_address,user_agent,details\r\n";

  private final AuditService auditService;
  private final UserRepository userRepo;

  public AuditCsvExporter(AuditService auditService, UserRepository userRepo) {
    this.auditService = auditService;
    this.userRepo = userRepo;
  }

  /** @return number of rows written */
  public int write(Writer out, UUID userId, String action, String resourceType, Instant from, Instant to)
      throws IOException {
    out.write('﻿');
    out.write(HEADER);
    Map<UUID, String> usernames = new HashMap<>();
    int written = 0;
    for (int page = 0; written < MAX_ROWS; page++) {
      Page<AuditLog> rows = auditService.queryEntities(userId, action, resourceType, from, to,
          PageRequest.of(page, PAGE_SIZE, Sort.by(Sort.Direction.DESC, "createdAt", "id")));
      resolveUsernames(rows, usernames);
      for (AuditLog a : rows) {
        if (written >= MAX_ROWS) {
          break;
        }
        out.write(String.join(",",
            cell(String.valueOf(a.getId())),
            cell(a.getCreatedAt() == null ? "" : a.getCreatedAt().toString()),
            cell(a.getUserId() == null ? "" : a.getUserId().toString()),
            cell(a.getUserId() == null ? "" : usernames.getOrDefault(a.getUserId(), "")),
            cell(a.getAction()),
            cell(a.getOutcome()),
            cell(a.getResourceType()),
            cell(a.getResourceId()),
            cell(a.getIpAddress()),
            cell(a.getUserAgent()),
            cell(a.getDetails())));
        out.write("\r\n");
        written++;
      }
      if (!rows.hasNext()) {
        break;
      }
    }
    out.flush();
    return written;
  }

  private void resolveUsernames(Page<AuditLog> rows, Map<UUID, String> cache) {
    Set<UUID> missing = rows.stream()
        .map(AuditLog::getUserId)
        .filter(id -> id != null && !cache.containsKey(id))
        .collect(Collectors.toSet());
    if (!missing.isEmpty()) {
      for (User u : userRepo.findAllById(missing)) {
        cache.put(u.getId(), u.getUsername());
      }
    }
  }

  /**
   * Quotes a value for CSV and neutralises spreadsheet formulas: a cell starting with
   * = + - @ (or tab/CR) is prefixed with an apostrophe so Excel shows it as text
   * instead of executing it (CSV injection — user agents and resource ids are caller-controlled).
   */
  static String cell(String value) {
    if (value == null) {
      return "";
    }
    String v = value;
    if (!v.isEmpty() && "=+-@\t\r".indexOf(v.charAt(0)) >= 0) {
      v = "'" + v;
    }
    if (v.contains(",") || v.contains("\"") || v.contains("\n") || v.contains("\r") || !v.equals(value)) {
      return "\"" + v.replace("\"", "\"\"") + "\"";
    }
    return v;
  }
}
