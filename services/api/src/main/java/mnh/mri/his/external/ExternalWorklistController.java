package mnh.mri.his.external;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import mnh.mri.his.source.JeevaHisOrderSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * Exposes a live radiology worklist sourced from the Jeeva HIS API.
 *
 * GET /api/v1/worklist/external?date=YYYYMMDD  (defaults to today)
 *
 * Only R (Radiology) orders are returned. Results are sorted by sequenceNumber
 * ascending (lower = do first) then by orderTime.
 */
@RestController
@RequestMapping("/api/v1/worklist/external")
@Tag(name = "Worklist", description = "External HIS worklist integration")
@SecurityRequirement(name = "bearerAuth")
public class ExternalWorklistController {

    private static final Logger log = LoggerFactory.getLogger(ExternalWorklistController.class);
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    private final Optional<JeevaHisOrderSource> jeevaSource;

    public ExternalWorklistController(Optional<JeevaHisOrderSource> jeevaSource) {
        this.jeevaSource = jeevaSource;
    }

    @Operation(
        summary = "Get HIS worklist",
        description = "Live radiology orders from the Jeeva HIS API. "
            + "Only orderType=R (Radiology) is returned. "
            + "Sorted by sequenceNumber (ascending) then orderTime. "
            + "If the Jeeva source is not configured or does not answer, returns an empty list "
            + "with hisAvailable=false (an empty list with hisAvailable=true means no orders that day).")
    @ApiResponses({
        @ApiResponse(responseCode = "200", description = "Worklist items (hisAvailable=false when Jeeva cannot be read)"),
        @ApiResponse(responseCode = "401", description = "Unauthenticated"),
        @ApiResponse(responseCode = "403", description = "A doctor (CLINICIAN without a radiology role) may not read the day's orders"),
    })
    @GetMapping
    // Radiology orders list every patient of the day: not for a doctor who only has a few assigned patients.
    @PreAuthorize("!hasRole('CLINICIAN') or hasAnyRole('ADMIN', 'RADIOLOGIST', 'TECHNICIAN', 'RADIOLOGY_HOD')")
    public ResponseEntity<ExternalWorklistPageDto> getExternalWorklist(
            @RequestParam(required = false) String date) {

        if (jeevaSource.isEmpty()) {
            return ResponseEntity.ok(new ExternalWorklistPageDto(Collections.emptyList(), 0, false));
        }

        String dateStr = (date != null && date.matches("\\d{8}"))
            ? date
            : LocalDate.now().format(DATE_FMT);

        List<JeevaWorklistItem> fetched;
        try {
            fetched = jeevaSource.get().fetchOrders(dateStr);
        } catch (RuntimeException e) {
            // Say "not reachable" rather than "no orders": the worklist tells the user which it is.
            log.warn("Jeeva HIS worklist for {} unavailable: {}", dateStr, e.getMessage());
            return ResponseEntity.ok(new ExternalWorklistPageDto(Collections.emptyList(), 0, false));
        }

        List<ExternalWorklistItemDto> items = fetched
            .stream()
            .filter(i -> "R".equalsIgnoreCase(i.orderType()))
            .map(ExternalWorklistItemDto::from)
            .sorted(Comparator
                .comparingInt(ExternalWorklistItemDto::sequenceNumber)
                .thenComparing(Comparator.nullsLast(
                    Comparator.comparing(ExternalWorklistItemDto::orderTime))))
            .toList();

        return ResponseEntity.ok(new ExternalWorklistPageDto(items, items.size(), true));
    }

    public record ExternalWorklistPageDto(
        List<ExternalWorklistItemDto> content,
        int total,
        boolean hisAvailable
    ) {}
}
