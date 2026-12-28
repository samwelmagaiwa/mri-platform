package mnh.mri.his.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import mnh.mri.his.source.JeevaHisOrderSource;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

class HisDayRangeReaderTest {

    private static final LocalDate FIRST = LocalDate.of(2026, 12, 1);

    private static List<LocalDate> days(int count) {
        return FIRST.datesUntil(FIRST.plusDays(count)).toList();
    }

    @Test
    void springCanBuildTheReaderAndTheController() {
        try (var context = new AnnotationConfigApplicationContext(
                HisDayRangeReader.class, ExternalWorklistController.class)) {
            assertThat(context.getBean(ExternalWorklistController.class)).isNotNull();
        }
    }

    @Test
    void concurrentRequestsTogetherNeverExceedTheLimitOnTheHis() {
        var running = new AtomicInteger();
        var peak = new AtomicInteger();
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders(anyString())).thenAnswer(call -> {
            peak.accumulateAndGet(running.incrementAndGet(), Math::max);
            Thread.sleep(20);
            running.decrementAndGet();
            return List.of();
        });
        var reader = new HisDayRangeReader();
        try {
            var one = CompletableFuture.supplyAsync(() -> reader.read(jeeva, days(12)));
            var two = CompletableFuture.supplyAsync(() -> reader.read(jeeva, days(12)));

            assertThat(one.join().failedDays()).isEmpty();
            assertThat(two.join().failedDays()).isEmpty();
            assertThat(peak.get()).isLessThanOrEqualTo(HisDayRangeReader.PARALLEL_DAYS);
        } finally {
            reader.close();
        }
    }

    @Test
    void daysNotReadByTheDeadlineAreReportedRatherThanWaitedFor() {
        var release = new CountDownLatch(1);
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders("20261201")).thenReturn(List.of());
        when(jeeva.fetchOrders("20261202")).thenAnswer(call -> {
            release.await(10, TimeUnit.SECONDS);
            return List.of();
        });
        var reader = new HisDayRangeReader(Duration.ofMillis(300));
        try {
            var result = reader.read(jeeva, days(2));

            assertThat(result.failedDays()).containsExactly(FIRST.plusDays(1));
        } finally {
            release.countDown();
            reader.close();
        }
    }
}
