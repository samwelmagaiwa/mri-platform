package mnh.mri.his.external;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.HisOrderStatus;
import mnh.mri.his.source.JeevaHisOrderSource;
import mnh.mri.study.access.StudyAccessPolicy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Exposes a live radiology worklist sourced from the Jeeva HIS API.
 *
 * GET /api/v1/worklist/external?date=YYYYMMDD                 one day (defaults to today)
 * GET /api/v1/worklist/external?from=YYYYMMDD&amp;to=YYYYMMDD  several days, inclusive
 *
 * Only R (Radiology) orders are returned. Within a day, results are sorted by sequenceNumber
 * ascending (lower = do first) then by orderTime; a range lists the newest day first.
 * Who sees which patient's orders is decided by {@link StudyAccessPolicy}.
 */
@RestController
@RequestMapping("/api/v1/worklist/external")
@Tag(name = "Worklist", description = "External HIS worklist integration")
@SecurityRequirement(name = "bearerAuth")
public class ExternalWorklistController {

    /** The most days one request may ask for: each one is a separate call to the HIS. */
    static final int MAX_RANGE_DAYS = 100;

    private static final Logger log = LoggerFactory.getLogger(ExternalWorklistController.class);
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");

    private static final Comparator<ExternalWorklistItemDto> WITHIN_A_DAY = Comparator
        .comparingInt(ExternalWorklistItemDto::sequenceNumber)
        .thenComparing(ExternalWorklistItemDto::orderTime, Comparator.nullsLast(Comparator.naturalOrder()));

    private static final Comparator<ExternalWorklistItemDto> NEWEST_DAY_FIRST = Comparator
        .comparing(ExternalWorklistItemDto::orderDate, Comparator.nullsLast(Comparator.reverseOrder()))
        .thenComparing(WITHIN_A_DAY);

    private final Optional<JeevaHisOrderSource> jeevaSource;
    private final HisDayRangeReader rangeReader;
    private final HisOrderRepository savedOrders;
    private final StudyAccessPolicy access;

    public ExternalWorklistController(
            Optional<JeevaHisOrderSource> jeevaSource, HisDayRangeReader rangeReader, HisOrderRepository savedOrders,
            StudyAccessPolicy access) {
        this.jeevaSource = jeevaSource;
        this.rangeReader = rangeReader;
        this.savedOrders = savedOrders;
        this.access = access;
    }

    @Operation(
        summary = "Get HIS worklist",
        description = "Live radiology orders from the Jeeva HIS API. "
            + "Only orderType=R (Radiology) is returned. "
            + "Ask for one day with date (default today), or for several with from and to (inclusive, at most "
            + "100 days; the HIS is read once per day, and a day it refuses is asked for again). "
            + "Within a day rows are sorted by sequenceNumber (ascending) then orderTime; a range lists the "
            + "newest day first. "
            + "hisAvailable=false means the Jeeva source is not configured or did not answer at all "
            + "(an empty list with hisAvailable=true means no orders). "
            + "For a range, failedDays names the days that could not be read. "
            + "A day the HIS cannot return is filled from the copy the background sync kept, with saved=true and "
            + "status SAVED; such a day may still be incomplete. "
            + "Where the hospital limits doctors to their assigned patients, a doctor gets those patients' orders only.")
    @ApiResponses({
        @ApiResponse(responseCode = "200", description = "Worklist items (hisAvailable=false when Jeeva cannot be read)"),
        @ApiResponse(responseCode = "400", description = "Invalid, reversed or too long date range"),
        @ApiResponse(responseCode = "401", description = "Unauthenticated"),
    })
    @GetMapping
    public ResponseEntity<ExternalWorklistPageDto> getExternalWorklist(
            @Parameter(description = "One day, YYYYMMDD") @RequestParam(required = false) String date,
            @Parameter(description = "First day of a range, YYYYMMDD") @RequestParam(required = false) String from,
            @Parameter(description = "Last day of a range, YYYYMMDD") @RequestParam(required = false) String to) {

        if (from != null || to != null) {
            return range(rangeDays(date, from, to));
        }
        return singleDay(date);
    }

    private ResponseEntity<ExternalWorklistPageDto> singleDay(String date) {
        if (jeevaSource.isEmpty()) {
            return page(Collections.emptyList(), false, Collections.emptyList());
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
            return page(savedRows(dateStr), false, Collections.emptyList());
        }
        return page(radiologyRows(fetched, WITHIN_A_DAY), true, Collections.emptyList());
    }

    private ResponseEntity<ExternalWorklistPageDto> range(List<LocalDate> days) {
        if (jeevaSource.isEmpty()) {
            return page(Collections.emptyList(), false, days);
        }
        HisDayRangeReader.Result read = rangeReader.read(jeevaSource.get(), days);
        boolean anyDayRead = read.failedDays().size() < days.size();
        List<ExternalWorklistItemDto> rows = new ArrayList<>(radiologyRows(read.items(), NEWEST_DAY_FIRST));
        rows.addAll(savedRows(read.failedDays()));
        rows.sort(NEWEST_DAY_FIRST);
        return page(rows, anyDayRead, read.failedDays());
    }

    private List<ExternalWorklistItemDto> savedRows(String date) {
        try {
            return savedRows(List.of(LocalDate.parse(date, DateTimeFormatter.BASIC_ISO_DATE)));
        } catch (DateTimeParseException e) {
            return List.of();
        }
    }

    /** The copy kept of days the HIS could not return, so that such a day is not simply blank. */
    private List<ExternalWorklistItemDto> savedRows(List<LocalDate> days) {
        if (days.isEmpty()) {
            return List.of();
        }
        try {
            return savedOrders.findByScheduledDateIn(days).stream()
                .filter(o -> o.getStatus() != HisOrderStatus.CANCELLED)
                .map(ExternalWorklistItemDto::saved)
                .toList();
        } catch (DataAccessException e) {
            // Only a fallback: it must never take away the orders the HIS did return.
            log.warn("Saved HIS orders could not be read: {}", e.getClass().getSimpleName());
            return List.of();
        }
    }

    private static List<LocalDate> rangeDays(String date, String from, String to) {
        if (date != null) {
            throw badRequest("Use either date, or from and to");
        }
        if (from == null || to == null) {
            throw badRequest("from and to must be given together");
        }
        LocalDate first = parseDay("from", from);
        LocalDate last = parseDay("to", to);
        if (first.isAfter(last)) {
            throw badRequest("from must not be after to");
        }
        if (ChronoUnit.DAYS.between(first, last) >= MAX_RANGE_DAYS) {
            throw badRequest("A range may cover at most " + MAX_RANGE_DAYS + " days");
        }
        return first.datesUntil(last.plusDays(1)).toList();
    }

    private static LocalDate parseDay(String name, String raw) {
        if (raw.matches("\\d{8}")) {
            try {
                return LocalDate.parse(raw, DateTimeFormatter.BASIC_ISO_DATE);
            } catch (DateTimeParseException e) {
                // Eight digits that are not a calendar date: reported below.
            }
        }
        throw badRequest(name + " must be a date as YYYYMMDD");
    }

    private static ResponseStatusException badRequest(String reason) {
        return new ResponseStatusException(HttpStatus.BAD_REQUEST, reason);
    }

    private static List<ExternalWorklistItemDto> radiologyRows(
            List<JeevaWorklistItem> fetched, Comparator<ExternalWorklistItemDto> order) {
        return fetched
            .stream()
            .filter(i -> "R".equalsIgnoreCase(i.orderType()))
            .map(ExternalWorklistItemDto::from)
            .sorted(order)
            .toList();
    }

    /** Every answer leaves through here, so no path (live, saved copy, range) can skip the patient rule. */
    private ResponseEntity<ExternalWorklistPageDto> page(
            List<ExternalWorklistItemDto> items, boolean hisAvailable, List<LocalDate> failedDays) {
        Predicate<String> mayView = access.patientFilter(SecurityContextHolder.getContext().getAuthentication());
        List<ExternalWorklistItemDto> visible = items.stream()
            .filter(item -> mayView.test(item.medicalRecordNumber()))
            .toList();
        return ResponseEntity.ok(new ExternalWorklistPageDto(visible, visible.size(), hisAvailable, failedDays));
    }

    public record ExternalWorklistPageDto(
        List<ExternalWorklistItemDto> content,
        int total,
        boolean hisAvailable,
        List<LocalDate> failedDays
    ) {}
}
