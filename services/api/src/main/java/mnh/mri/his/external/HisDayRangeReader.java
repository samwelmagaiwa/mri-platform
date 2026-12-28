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
 * than {@value #PARALLEL_DAYS} of these calls at a time. A day Jeeva refuses is asked for again. A request stops
 * waiting at its deadline and reports the days still unread, so a slow HIS cannot hold request threads for long.
 */
@Component
public class HisDayRangeReader {

    static final int PARALLEL_DAYS = 4;
    /** The most times one day is asked for, the first included. */
    static final int ATTEMPTS = 3;
    /** Room for the longest range, and still inside the desktop client's 60 s wait for an answer. */
    private static final Duration DEADLINE = Duration.ofSeconds(50);
    private static final Duration RETRY_PAUSE = Duration.ofMillis(500);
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
        long stopAt = System.nanoTime() + deadline.toNanos();
        List<JeevaWorklistItem> items = new ArrayList<>();
        Pass pass = readOnce(source, days, stopAt, items);
        // Jeeva refuses the odd call (401, 404) and answers it when asked again. When not one of many days was read it
        // is down or refuses the login, and asking again would only add to that.
        for (int attempt = 2; attempt <= ATTEMPTS && !pass.unread().isEmpty()
                && (pass.unread().size() < days.size() || days.size() <= PARALLEL_DAYS)
                && pauseBefore(stopAt); attempt++) {
            pass = readOnce(source, pass.unread(), stopAt, items);
        }
        if (!pass.unread().isEmpty()) {
            log.warn("Jeeva HIS did not answer for {} of {} days {}: {}",
                pass.unread().size(), days.size(), pass.unread(), pass.reason());
        }
        return new Result(items, pass.unread());
    }

    /** The days one round of calls could not read, and why the last of them failed. */
    private record Pass(List<LocalDate> unread, String reason) {}

    /** Asks for each of the days once, adding what was answered to {@code into}. */
    private Pass readOnce(
            JeevaHisOrderSource source, List<LocalDate> days, long stopAt, List<JeevaWorklistItem> into) {
        List<Callable<List<JeevaWorklistItem>>> calls = days.stream()
            .<Callable<List<JeevaWorklistItem>>>map(
                day -> () -> source.fetchOrders(day.format(DateTimeFormatter.BASIC_ISO_DATE)))
            .toList();

        List<Future<List<JeevaWorklistItem>>> answers;
        try {
            // Returns when every call has finished, or cancels the unfinished ones at the deadline.
            answers = pool.invokeAll(calls, Math.max(0, stopAt - System.nanoTime()), TimeUnit.NANOSECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new Pass(days, "interrupted");
        }

        List<LocalDate> failedDays = new ArrayList<>();
        String reason = null;
        for (int i = 0; i < days.size(); i++) {
            Future<List<JeevaWorklistItem>> answer = answers.get(i);
            if (answer.state() == Future.State.SUCCESS) {
                into.addAll(answer.resultNow());
            } else {
                failedDays.add(days.get(i));
                reason = answer.state() == Future.State.FAILED
                    ? answer.exceptionNow().getMessage()
                    : "no answer in time";
            }
        }
        return new Pass(failedDays, reason);
    }

    /** Waits a moment before asking again; false when the deadline leaves no time for it. */
    private boolean pauseBefore(long stopAt) {
        if (stopAt - System.nanoTime() <= RETRY_PAUSE.toNanos()) {
            return false;
        }
        try {
            Thread.sleep(RETRY_PAUSE);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    @PreDestroy
    void close() {
        pool.shutdownNow();
    }
}
