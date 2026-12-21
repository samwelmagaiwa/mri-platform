package mnh.mri.his.source;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.Collections;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;
import mnh.mri.his.external.ExternalWorklistItemDto;
import mnh.mri.his.external.JeevaWorklistItem;
import mnh.mri.his.external.JeevaWorklistResponse;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;

/**
 * Fetches radiology orders from the Jeeva HIS API.
 *
 * URL pattern: {HIS_API_BASE_URL}/{YYYYMMDD}
 *
 * Only orderType=R (Radiology) orders are returned; Laboratory (L) orders are
 * silently skipped since the radiology platform does not handle them.
 */
@Component
@ConditionalOnProperty(name = "his.source", havingValue = "jeeva")
public class JeevaHisOrderSource implements HisOrderSource {

    private static final Logger log = LoggerFactory.getLogger(JeevaHisOrderSource.class);
    private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("yyyyMMdd");
    /** A hung HIS must not hold a request thread (or the sync thread) forever. */
    private static final Duration REQUEST_TIMEOUT = Duration.ofSeconds(20);

    private final WebClient webClient;

    public JeevaHisOrderSource(
            @Value("${his.api.base-url}") String baseUrl,
            @Value("${his.api.username:}") String username,
            @Value("${his.api.password:}") String password) {

        WebClient.Builder builder = WebClient.builder()
            .baseUrl(baseUrl)
            .codecs(c -> c.defaultCodecs().maxInMemorySize(4 * 1024 * 1024));

        if (!username.isBlank()) {
            String token = Base64.getEncoder().encodeToString(
                (username + ":" + password).getBytes(StandardCharsets.UTF_8));
            builder.defaultHeader(HttpHeaders.AUTHORIZATION, "Basic " + token);
        }

        this.webClient = builder.build();
    }

    @Override
    public List<HisOrderDto> fetchNewOrders(Instant since) {
        String dateStr = LocalDate.now().format(DATE_FMT);
        return fetchForDate(dateStr).stream()
            .filter(item -> "R".equalsIgnoreCase(item.orderType()))
            .map(this::toDto)
            .toList();
    }

    /**
     * Fetch all orders for a given date string (YYYYMMDD). Throws when Jeeva cannot be read (unreachable, refused
     * login, timeout), so a caller can tell "no orders today" from "no answer".
     */
    public List<JeevaWorklistItem> fetchOrders(String yyyymmdd) {
        JeevaWorklistResponse resp = webClient.get()
            .uri("/" + yyyymmdd)
            .retrieve()
            .bodyToMono(JeevaWorklistResponse.class)
            .block(REQUEST_TIMEOUT);
        if (resp == null || resp.data() == null) return Collections.emptyList();
        log.debug("Jeeva API returned {} orders for {}", resp.total(), yyyymmdd);
        return resp.data();
    }

    /** Like {@link #fetchOrders}, but a failure is logged and treated as no orders (the background sync just tries again). */
    public List<JeevaWorklistItem> fetchForDate(String yyyymmdd) {
        try {
            return fetchOrders(yyyymmdd);
        } catch (Exception e) {
            log.warn("Jeeva HIS fetch failed for {}: {}", yyyymmdd, e.getMessage());
            return Collections.emptyList();
        }
    }

    private HisOrderDto toDto(JeevaWorklistItem item) {
        return new HisOrderDto(
            item.orderNumber(),
            item.medicalRecordNumber(),
            ExternalWorklistItemDto.from(item).patientName(),
            ExternalWorklistItemDto.inferModality(item.subGroupName(), item.serviceName()),
            parseDate(item.orderDate()),
            item.orderNumber()   // use orderNumber as accession number
        );
    }

    private static LocalDate parseDate(String raw) {
        if (raw == null || raw.length() != 8) return LocalDate.now();
        try { return LocalDate.parse(raw, DATE_FMT); } catch (Exception e) { return LocalDate.now(); }
    }
}
