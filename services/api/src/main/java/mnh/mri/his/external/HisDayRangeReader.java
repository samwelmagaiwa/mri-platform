package mnh.mri.his.external;

import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import mnh.mri.his.source.JeevaHisOrderSource;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * Reads several days of orders from Jeeva, which answers for only one day per call.
 *
 * <p>One small pool is shared by all requests, so however many users ask for a range at once, Jeeva never gets more
 * than {@value #PARALLEL_DAYS} of these calls at a time. A request stops waiting at its deadline and reports the days
 * still unread, so a slow HIS cannot hold request threads for long.
 */
@Component
public class HisDayRangeReader {

    static final int PARALLEL_DAYS = 4;
    private static final Duration DEADLINE = Duration.ofSeconds(45);
    private static final Logger log = LoggerFactory.getLogger(HisDayRangeReader.class);

    private final Duration deadline;
    private final ExecutorService pool = Executors.newFixedThreadPool(
        PARALLEL_DAYS, Thread.ofPlatform().name("his-range-", 0).daemon().factory());

    public HisDayRangeReader() {
        this(DEADLINE);
    }

    HisDayRangeReader(Duration deadline) {
        this.deadline = deadline;
    }

    /** What was read, and which days Jeeva did not answer for. */
    public record Result(List<JeevaWorklistItem> items, List<LocalDate> failedDays) {}

    public Result read(JeevaHisOrderSource source, List<LocalDate> days) {
        List<Callable<List<JeevaWorklistItem>>> calls = days.stream()
            .<Callable<List<JeevaWorklistItem>>>map(
                day -> () -> source.fetchOrders(day.format(DateTimeFormatter.BASIC_ISO_DATE)))
            .toList();

        List<Future<List<JeevaWorklistItem>>> answers;
        try {
            // Returns when every call has finished, or cancels the unfinished ones at the deadline.
            answers = pool.invokeAll(calls, deadline.toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new Result(List.of(), days);
        }

        List<JeevaWorklistItem> items = new ArrayList<>();
        List<LocalDate> failedDays = new ArrayList<>();
        String reason = null;
        for (int i = 0; i < days.size(); i++) {
            Future<List<JeevaWorklistItem>> answer = answers.get(i);
            if (answer.state() == Future.State.SUCCESS) {
                items.addAll(answer.resultNow());
            } else {
                failedDays.add(days.get(i));
                reason = answer.state() == Future.State.FAILED
                    ? answer.exceptionNow().getMessage()
                    : "no answer in time";
            }
        }
        if (!failedDays.isEmpty()) {
            log.warn("Jeeva HIS did not answer for {} of {} days: {}", failedDays.size(), days.size(), reason);
        }
        return new Result(items, failedDays);
    }

    @PreDestroy
    void close() {
        pool.shutdownNow();
    }
}
