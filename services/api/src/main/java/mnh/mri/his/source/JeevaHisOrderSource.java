package mnh.mri.his.source;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Base64;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;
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
    public List<HisOrderDto> ordersFor(LocalDate day) {
        // Jeeva answers one row per exam: an order with several exams has several rows under one number
        Map<String, List<JeevaWorklistItem>> orders = fetchOrders(day.format(DATE_FMT)).stream()
            .filter(item -> "R".equalsIgnoreCase(item.orderType()) && item.orderNumber() != null)
            .collect(Collectors.groupingBy(JeevaWorklistItem::orderNumber, LinkedHashMap::new, Collectors.toList()));
        return orders.values().stream().map(rows -> toDto(rows, day)).toList();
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

    /** The order these rows describe. It is cancelled (status C) only when every exam on it is. */
    private HisOrderDto toDto(List<JeevaWorklistItem> rows, LocalDate day) {
        Optional<JeevaWorklistItem> live = rows.stream()
            .filter(row -> !"C".equalsIgnoreCase(row.orderStatus()))
            .reduce((earlier, later) -> later);
        JeevaWorklistItem item = live.orElse(rows.get(rows.size() - 1));
        return new HisOrderDto(
            item.orderNumber(),
            item.medicalRecordNumber(),
            ExternalWorklistItemDto.from(item).patientName(),
            ExternalWorklistItemDto.inferModality(item.subGroupName(), item.serviceName()),
            parseDate(item.orderDate(), day),
            item.orderNumber(),  // use orderNumber as accession number
            live.isEmpty()
        );
    }

    private static LocalDate parseDate(String raw, LocalDate fallback) {
        if (raw == null || raw.length() != 8) return fallback;
        try { return LocalDate.parse(raw, DATE_FMT); } catch (Exception e) { return fallback; }
    }
}
