package mnh.mri.his.report;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Pattern;
import mnh.mri.audit.AuditService;
import mnh.mri.common.ClientInfo;
import mnh.mri.study.access.StudyAccessPolicy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * The report of one HIS order, for the worklist's Orders tab.
 *
 * <p>The same rules as for this platform's own reports apply: a referring doctor reads only signed reports, and a
 * doctor limited to their own patients gets nothing about anybody else. Both are decided from what the HIS says about
 * the report, never from what the caller sends.
 */
@RestController
@RequestMapping("/api/v1/worklist/external/report")
@Tag(name = "Worklist", description = "External HIS worklist integration")
@SecurityRequirement(name = "bearerAuth")
public class HisReportController {

    /** What an order number or test code may hold, so that neither can change the address a source asks. */
    private static final Pattern IDENTIFIER = Pattern.compile("[A-Za-z0-9._-]{1,40}");
    private static final Logger log = LoggerFactory.getLogger(HisReportController.class);

    private final Optional<HisReportSource> source;
    private final StudyAccessPolicy access;
    private final AuditService audit;

    public HisReportController(Optional<HisReportSource> source, StudyAccessPolicy access, AuditService audit) {
        this.source = source;
        this.access = access;
        this.audit = audit;
    }

    @Operation(
        summary = "Get the HIS report of an order",
        description = "Always 200 for a well-formed request; state says what there is. AVAILABLE carries the report. "
            + "NOT_CONNECTED: the HIS report service is not set up yet. NOT_FOUND: no report for this order, or not "
            + "one of the signed-in doctor's patients. NOT_VERIFIED: a doctor asked for a report that is not signed "
            + "off yet. UNREACHABLE: the HIS could not be read. Every report handed out is recorded in the audit log.")
    @ApiResponses({
        @ApiResponse(responseCode = "200", description = "State of the report, with the report when there is one"),
        @ApiResponse(responseCode = "400", description = "Missing or invalid order number, test code or date"),
        @ApiResponse(responseCode = "401", description = "Unauthenticated"),
    })
    @GetMapping
    public HisReportDto getReport(
            @Parameter(description = "HIS order number") @RequestParam String orderNumber,
            @Parameter(description = "Which test of the order") @RequestParam(required = false) String testCode,
            @Parameter(description = "Day of the order, YYYYMMDD") @RequestParam(required = false) String orderDate,
            HttpServletRequest request) {

        requireIdentifier("orderNumber", orderNumber);
        if (testCode != null) {
            requireIdentifier("testCode", testCode);
        }
        LocalDate day = parseDay(orderDate);

        if (source.isEmpty()) {
            return HisReportDto.of(HisReportDto.State.NOT_CONNECTED);
        }
        Optional<HisReport> found;
        try {
            found = source.get().find(orderNumber, testCode, day);
        } catch (RuntimeException e) {
            log.warn("HIS report could not be read: {}", e.getMessage());
            return HisReportDto.of(HisReportDto.State.UNREACHABLE);
        }

        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        // Not the caller's patient is answered like "no report", so it cannot be used to find out who has one.
        if (found.isEmpty() || !access.mayViewPatient(auth, found.get().medicalRecordNumber())) {
            return HisReportDto.of(HisReportDto.State.NOT_FOUND);
        }
        HisReport report = found.get();
        if (access.isDoctor(auth) && !report.verified()) {
            return HisReportDto.of(HisReportDto.State.NOT_VERIFIED);
        }
        audit.log("HIS_REPORT_VIEWED", "SUCCESS", (UUID) auth.getPrincipal(), "his_order", orderNumber,
            ClientInfo.ip(request), ClientInfo.userAgent(request));
        return HisReportDto.available(report);
    }

    private static void requireIdentifier(String name, String value) {
        if (!IDENTIFIER.matcher(value).matches()) {
            throw badRequest(name + " is not valid");
        }
    }

    private static LocalDate parseDay(String raw) {
        if (raw == null) {
            return null;
        }
        if (raw.matches("\\d{8}")) {
            try {
                return LocalDate.parse(raw, DateTimeFormatter.BASIC_ISO_DATE);
            } catch (DateTimeParseException e) {
                // Eight digits that are not a calendar date: reported below.
            }
        }
        throw badRequest("orderDate must be a date as YYYYMMDD");
    }

    private static ResponseStatusException badRequest(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }
}
