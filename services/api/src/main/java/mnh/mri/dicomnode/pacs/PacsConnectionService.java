package mnh.mri.dicomnode.pacs;

import java.net.URI;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;
import mnh.mri.audit.AuditService;
import mnh.mri.auth.entity.User;
import mnh.mri.auth.repository.UserRepository;
import mnh.mri.dicomnode.pacs.PacsConnectionDtos.PacsConnectionDto;
import mnh.mri.dicomnode.pacs.PacsConnectionDtos.UpdatePacsConnectionRequest;
import mnh.mri.mwl.DicomIdentifiers;
import mnh.mri.webhook.OrthancClient;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

/**
 * The settings a scanner needs to send images to this PACS, shown on the DICOM Nodes page.
 *
 * <p>Only the server address (IP, optional host name, note) is stored and editable: it changes
 * when the server moves. The AE title is read live from Orthanc and the port is the one
 * docker-compose publishes, so neither can drift from what is really listening. Checks that would
 * stop a scanner from connecting are returned as plain-language warnings.
 */
@Service
public class PacsConnectionService {

  private static final Logger log = LoggerFactory.getLogger(PacsConnectionService.class);

  /** The DICOM services a scanner uses this destination for. */
  static final List<String> SERVICES = List.of(
      "Storage (C-STORE): sending images",
      "Modality Worklist (C-FIND): fetching booked patients",
      "Storage Commitment: confirming images are safely stored",
      "Verification (C-ECHO): connection test");

  private static final Pattern IPV4 =
      Pattern.compile("^((25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)\\.){3}(25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)$");
  private static final Pattern HOST_NAME = Pattern.compile(
      "^(?=.{1,253}$)([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)(\\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$");

  /** What every scanner handles: capitals, digits, underscore. */
  private static final Pattern SAFE_AE_TITLE = Pattern.compile("^[A-Z0-9_]{1,16}$");

  private final PacsConnectionSettingsRepository repo;
  private final OrthancClient orthanc;
  private final HostResolver resolver;
  private final UserRepository users;
  private final AuditService audit;
  private final int publishedPort;
  private final String dicomBind;
  private final String appBaseUrl;

  public PacsConnectionService(
      PacsConnectionSettingsRepository repo,
      OrthancClient orthanc,
      HostResolver resolver,
      UserRepository users,
      AuditService audit,
      @Value("${pacs.dicom-port:4242}") int publishedPort,
      @Value("${pacs.dicom-bind:127.0.0.1}") String dicomBind,
      @Value("${app.base-url:}") String appBaseUrl) {
    this.repo = repo;
    this.orthanc = orthanc;
    this.resolver = resolver;
    this.users = users;
    this.audit = audit;
    this.publishedPort = publishedPort;
    this.dicomBind = dicomBind == null ? "" : dicomBind.trim();
    this.appBaseUrl = appBaseUrl;
  }

  @Transactional(readOnly = true)
  public PacsConnectionDto get() {
    PacsConnectionSettings s = repo.findById(PacsConnectionSettings.SINGLETON_ID).orElseGet(this::defaults);

    String aeTitle;
    try {
      aeTitle = orthanc.ownAet();
    } catch (RuntimeException e) {
      log.debug("PACS AE title unavailable: {}", e.getMessage());
      aeTitle = null;
    }
    boolean onNetwork = !(dicomBind.startsWith("127.") || "localhost".equalsIgnoreCase(dicomBind) || "::1".equals(dicomBind));
    List<String> resolved = s.getHostName() == null ? List.of() : resolver.resolve(s.getHostName());

    List<String> warnings = new ArrayList<>();
    if (s.getHostIp() == null) {
      warnings.add("The server's IP address is not set. Enter it here so engineers know where to send images.");
    }
    if (!onNetwork) {
      warnings.add("The PACS only accepts DICOM from this server itself (ORTHANC_DICOM_BIND=" + dicomBind
          + "). No scanner can connect until ORTHANC_DICOM_BIND=0.0.0.0 is set in .env and Orthanc is restarted.");
    }
    if (aeTitle == null) {
      warnings.add("The PACS is not responding, so its AE title could not be read. Check that Orthanc is running.");
    } else if (!DicomIdentifiers.isAeTitle(aeTitle)) {
      warnings.add("The AE title \"" + aeTitle + "\" is not valid DICOM (at most 16 characters, no backslash or "
          + "control characters). Fix ORTHANC_AET in .env and restart Orthanc.");
    } else if (!SAFE_AE_TITLE.matcher(aeTitle).matches()) {
      warnings.add("The AE title \"" + aeTitle + "\" is valid, but some scanners mishandle lower-case letters, "
          + "spaces or punctuation. Prefer capitals, digits and _ (ORTHANC_AET in .env).");
    }
    if (s.getHostName() != null) {
      if (resolved.isEmpty()) {
        warnings.add(s.getHostName() + " does not resolve from the server. Scanners should use the IP address.");
      } else if (s.getHostIp() != null && !resolved.contains(s.getHostIp())) {
        warnings.add(s.getHostName() + " points to " + String.join(", ", resolved) + ", not " + s.getHostIp()
            + ". Fix the DNS record or the IP address here; scanners should use the IP.");
      }
    }

    String updatedBy = s.getUpdatedBy() == null ? null
        : users.findById(s.getUpdatedBy()).map(User::getUsername).orElse(null);
    return new PacsConnectionDto(aeTitle, s.getHostIp(), s.getHostName(), publishedPort, SERVICES, onNetwork,
        resolved, List.copyOf(warnings), s.getNote(), s.getUpdatedBy() == null ? null : s.getUpdatedAt(), updatedBy);
  }

  @Transactional
  public PacsConnectionDto update(UpdatePacsConnectionRequest req, UUID userId) {
    String ip = blankToNull(req.hostIp());
    String host = blankToNull(req.hostName());
    if (ip != null) {
      if (!IPV4.matcher(ip).matches()) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Not a valid IPv4 address: " + ip);
      }
      if (ip.startsWith("127.") || ip.equals("0.0.0.0") || ip.equals("255.255.255.255")) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
            ip + " cannot be reached by a scanner. Enter the server's address on the hospital network.");
      }
    }
    if (host != null) {
      host = host.toLowerCase(Locale.ROOT);
      if (!HOST_NAME.matcher(host).matches() || IPV4.matcher(host).matches()) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Not a valid host name: " + host);
      }
      if (host.equals("localhost")) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "localhost cannot be reached by a scanner");
      }
    }

    PacsConnectionSettings s = repo.findById(PacsConnectionSettings.SINGLETON_ID).orElseGet(PacsConnectionSettings::new);
    s.setHostIp(ip);
    s.setHostName(host);
    s.setNote(blankToNull(req.note()));
    s.setUpdatedAt(Instant.now());
    s.setUpdatedBy(userId);
    repo.save(s);
    audit.log("PACS_CONNECTION_UPDATED", "SUCCESS", userId, "pacs_connection",
        (ip == null ? "-" : ip) + " " + (host == null ? "-" : host), null, null);
    log.info("PACS connection settings changed: ip={} host={}", ip, host);
    return get();
  }

  /** Before an admin saves anything: the host from APP_BASE_URL, if it names this server. */
  private PacsConnectionSettings defaults() {
    PacsConnectionSettings s = new PacsConnectionSettings();
    String host = hostOf(appBaseUrl);
    if (host != null && !host.equals("localhost") && !host.startsWith("127.")) {
      if (IPV4.matcher(host).matches()) {
        s.setHostIp(host);
      } else if (HOST_NAME.matcher(host).matches()) {
        s.setHostName(host);
      }
    }
    return s;
  }

  private static String hostOf(String url) {
    try {
      String h = url == null || url.isBlank() ? null : URI.create(url.trim()).getHost();
      return h == null ? null : h.toLowerCase(Locale.ROOT);
    } catch (IllegalArgumentException e) {
      return null;
    }
  }

  private static String blankToNull(String v) {
    return v == null || v.isBlank() ? null : v.trim();
  }
}
