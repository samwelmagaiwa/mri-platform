package mnh.mri.burn.agent;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.media.Content;
import io.swagger.v3.oas.annotations.media.Schema;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import mnh.mri.burn.BurnerProperties;
import mnh.mri.burn.agent.AgentDtos.AgentHello;
import mnh.mri.burn.agent.AgentDtos.AgentInstruction;
import mnh.mri.burn.agent.AgentDtos.AgentReport;
import mnh.mri.burn.agent.AgentDtos.AgentTaskDto;
import mnh.mri.burn.agent.BurnAgentHub.Instruction;
import mnh.mri.burn.agent.BurnAgentHub.Phase;
import mnh.mri.burn.agent.BurnAgentHub.Task;
import mnh.mri.burn.device.BurnSpec;
import mnh.mri.burn.device.DiscPrompts;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.StreamingResponseBody;

/**
 * Endpoints for burn stations (the Windows burn agent), not for browsers. Authenticated by
 * the shared key in {@value #KEY_HEADER} (BURN_AGENT_KEY), compared in constant time; the
 * station name in the path must be one of {@code burner.drives}. Only active with
 * {@code burner.mode=agent}.
 */
@Tag(name = "Burn Agent", description = "Burn station (Windows PC with the disc drive) ↔ API")
@RestController
@RequestMapping("/api/v1/burn-agent/{drive}")
@ConditionalOnProperty(name = "burner.mode", havingValue = "agent")
public class BurnAgentController {

  static final String KEY_HEADER = "X-Burn-Agent-Key";

  private final BurnAgentHub hub;
  private final List<String> drives;
  private final byte[] key;

  public BurnAgentController(BurnAgentHub hub, BurnerProperties props) {
    this.hub = hub;
    this.drives = props.drives();
    this.key = props.agent().key().getBytes(StandardCharsets.UTF_8);
  }

  @Operation(summary = "Burn station poll",
      description = "Called every few seconds by the burn agent. Marks the station online and returns the disc "
          + "to burn, if any. Requires the " + KEY_HEADER + " header.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "A disc to burn",
          content = @Content(schema = @Schema(implementation = AgentTaskDto.class))),
      @ApiResponse(responseCode = "204", description = "Nothing to burn"),
      @ApiResponse(responseCode = "401", description = "Missing or wrong agent key"),
      @ApiResponse(responseCode = "404", description = "Unknown burn station name"),
  })
  @PostMapping("/poll")
  public ResponseEntity<AgentTaskDto> poll(
      @Parameter(description = "Burn station name from BURNER_DRIVES") @PathVariable String drive,
      @RequestHeader(value = KEY_HEADER, required = false) String providedKey,
      @Valid @RequestBody AgentHello hello) {
    authorize(drive, providedKey);
    return hub.poll(drive, hello.recorder(), hello.testDrive())
        .map(t -> ResponseEntity.ok(toDto(drive, t)))
        .orElseGet(() -> ResponseEntity.noContent().build());
  }

  @Operation(summary = "Burn station progress report",
      description = "Phase and progress of the station's current disc. The answer tells the station to stop "
          + "(job cancelled) or to check the drive again now (operator pressed Retry).")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "Instruction for the station",
          content = @Content(schema = @Schema(implementation = AgentInstruction.class))),
      @ApiResponse(responseCode = "400", description = "Invalid report"),
      @ApiResponse(responseCode = "401", description = "Missing or wrong agent key"),
      @ApiResponse(responseCode = "404", description = "Unknown burn station name"),
  })
  @PostMapping("/jobs/{jobId}/report")
  public AgentInstruction report(
      @PathVariable String drive, @PathVariable UUID jobId,
      @RequestHeader(value = KEY_HEADER, required = false) String providedKey,
      @Valid @RequestBody AgentReport report) {
    authorize(drive, providedKey);
    if (!Phase.REPORTABLE.contains(report.phase())) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Phase " + report.phase() + " cannot be reported");
    }
    Instruction i = hub.report(drive, jobId, report.phase(), report.fraction(), report.message(),
        report.media() == null ? null : report.media().toState());
    return new AgentInstruction(i.cancel(), i.recheck());
  }

  @Operation(summary = "Download the prepared disc",
      description = "The disc contents (DICOMDIR, images, REPORT.PDF, README.TXT, viewer) as a ZIP, streamed. "
          + "Only for the station's current job.")
  @ApiResponses({
      @ApiResponse(responseCode = "200", description = "ZIP stream"),
      @ApiResponse(responseCode = "401", description = "Missing or wrong agent key"),
      @ApiResponse(responseCode = "404", description = "Not this station's current job"),
  })
  @GetMapping(value = "/jobs/{jobId}/disc.zip", produces = "application/zip")
  public ResponseEntity<StreamingResponseBody> download(
      @PathVariable String drive, @PathVariable UUID jobId,
      @RequestHeader(value = KEY_HEADER, required = false) String providedKey) {
    authorize(drive, providedKey);
    Path root = hub.discSource(drive, jobId)
        .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Not this station's current job"));
    StreamingResponseBody body = out -> zip(root, out);
    return ResponseEntity.ok()
        .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"disc.zip\"")
        .contentType(MediaType.parseMediaType("application/zip"))
        .body(body);
  }

  /** Stored, not compressed: DICOM barely compresses and the station is on the LAN. */
  static void zip(Path root, OutputStream out) throws IOException {
    try (ZipOutputStream zip = new ZipOutputStream(out); Stream<Path> walk = Files.walk(root)) {
      zip.setLevel(Deflater.NO_COMPRESSION);
      for (Path p : walk.filter(Files::isRegularFile).sorted().toList()) {
        zip.putNextEntry(new ZipEntry(root.relativize(p).toString().replace('\\', '/')));
        try (InputStream in = Files.newInputStream(p)) {
          in.transferTo(zip);
        }
        zip.closeEntry();
      }
    }
  }

  private AgentTaskDto toDto(String drive, Task t) {
    BurnSpec spec = t.spec();
    return new AgentTaskDto(spec.jobId(), spec.volumeId(), spec.media(), DiscPrompts.mediaWord(spec.media()),
        spec.footprintBytes(), spec.contentBytes(),
        "/api/v1/burn-agent/" + drive + "/jobs/" + spec.jobId() + "/disc.zip", t.files(), t.cancelRequested());
  }

  private void authorize(String drive, String providedKey) {
    if (providedKey == null
        || !MessageDigest.isEqual(key, providedKey.getBytes(StandardCharsets.UTF_8))) {
      throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Missing or wrong burn agent key");
    }
    if (!drives.contains(drive)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Unknown burn station");
    }
  }
}
