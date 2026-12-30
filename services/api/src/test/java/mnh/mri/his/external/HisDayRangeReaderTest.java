package mnh.mri.his.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.source.JeevaHisOrderSource;
import mnh.mri.study.access.StudyAccessPolicy;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

class HisDayRangeReaderTest {

    private static final LocalDate FIRST = LocalDate.of(2026, 12, 1);

    private static List<LocalDate> days(int count) {
        return FIRST.datesUntil(FIRST.plusDays(count)).toList();
    }

    @Test
    void springCanBuildTheReaderAndTheController() {
        try (var context = new AnnotationConfigApplicationContext()) {
            context.registerBean(HisOrderRepository.class, () -> mock(HisOrderRepository.class));
            context.registerBean(StudyAccessPolicy.class, () -> mock(StudyAccessPolicy.class));
            context.register(HisDayRangeReader.class, ExternalWorklistController.class);
            context.refresh();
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
    void aDayTheHisRefusesOnceIsAskedForAgain() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders("20261201")).thenReturn(List.of());
        when(jeeva.fetchOrders("20261202"))
            .thenThrow(new IllegalStateException("401 Unauthorized"))
            .thenReturn(List.of());
        var reader = new HisDayRangeReader();
        try {
            assertThat(reader.read(jeeva, days(2)).failedDays()).isEmpty();
            verify(jeeva, times(1)).fetchOrders("20261201");
            verify(jeeva, times(2)).fetchOrders("20261202");
        } finally {
            reader.close();
        }
    }

    @Test
    void aSingleDayRefusedOnceIsAskedForAgain() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders("20261201"))
            .thenThrow(new IllegalStateException("401 Unauthorized"))
            .thenReturn(List.of());
        var reader = new HisDayRangeReader();
        try {
            assertThat(reader.read(jeeva, days(1)).failedDays()).isEmpty();
        } finally {
            reader.close();
        }
    }

    @Test
    void aDayThatKeepsFailingIsGivenUpAfterTheLastAttempt() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders("20261201")).thenReturn(List.of());
        when(jeeva.fetchOrders("20261202")).thenThrow(new IllegalStateException("404 Not Found"));
        var reader = new HisDayRangeReader();
        try {
            assertThat(reader.read(jeeva, days(2)).failedDays()).containsExactly(FIRST.plusDays(1));
            verify(jeeva, times(HisDayRangeReader.ATTEMPTS)).fetchOrders("20261202");
        } finally {
            reader.close();
        }
    }

    @Test
    void aHisThatAnswersNothingIsNotAskedAgain() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders(anyString())).thenThrow(new IllegalStateException("401 Unauthorized"));
        var reader = new HisDayRangeReader();
        try {
            assertThat(reader.read(jeeva, days(5)).failedDays()).hasSize(5);
            verify(jeeva, times(5)).fetchOrders(anyString());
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
