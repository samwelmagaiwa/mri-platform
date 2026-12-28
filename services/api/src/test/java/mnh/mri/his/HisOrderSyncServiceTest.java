package mnh.mri.his;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.Optional;
import mnh.mri.his.dto.HisOrderDto;
import mnh.mri.his.source.HisOrderSource;
import mnh.mri.settings.SystemSettings;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.DataIntegrityViolationException;

class HisOrderSyncServiceTest {

    private static final String ZONE = "Africa/Dar_es_Salaam";

    private final LocalDate today = LocalDate.now(ZoneId.of(ZONE));
    private final HisOrderSource source = mock(HisOrderSource.class);
    private final HisOrderRepository repository = mock(HisOrderRepository.class);
    private final HisOrderSyncService service =
        new HisOrderSyncService(source, repository, SystemSettings.defaults(), ZONE);

    private HisOrderDto order(String id, boolean cancelled) {
        return new HisOrderDto(id, "MNH-1", "Juma Asha", "MR", today, id, cancelled);
    }

    private HisOrder held(String id, HisOrderStatus status) {
        HisOrder order = new HisOrder();
        order.setExternalOrderId(id);
        order.setStatus(status);
        when(repository.findByExternalOrderId(id)).thenReturn(Optional.of(order));
        return order;
    }

    @Test
    void cancellationsAndRestorationsFollowTheHis() {
        HisOrder cancelled = held("A", HisOrderStatus.SCHEDULED);
        HisOrder restored = held("B", HisOrderStatus.CANCELLED);
        HisOrder done = held("C", HisOrderStatus.COMPLETED);
        when(source.ordersFor(today)).thenReturn(List.of(order("A", true), order("B", false), order("C", true)));

        service.sync();

        assertThat(cancelled.getStatus()).isEqualTo(HisOrderStatus.CANCELLED);
        assertThat(restored.getStatus()).isEqualTo(HisOrderStatus.SCHEDULED);
        assertThat(done.getStatus()).isEqualTo(HisOrderStatus.COMPLETED);
    }

    @Test
    void anOrderFirstSeenCancelledIsStoredAsCancelled() {
        when(source.ordersFor(today)).thenReturn(List.of(order("NEW", true)));

        service.sync();

        var saved = ArgumentCaptor.forClass(HisOrder.class);
        verify(repository).save(saved.capture());
        assertThat(saved.getValue().getStatus()).isEqualTo(HisOrderStatus.CANCELLED);
    }

    @Test
    void earlierDaysThatCanStillHaveAWaitingExamAreReadAgain() {
        service.sync(); // exams expire after 36 hours by default

        verify(source).ordersFor(today);
        verify(source).ordersFor(today.minusDays(1));
        verify(source).ordersFor(today.minusDays(2));
        verify(source, times(3)).ordersFor(any());
    }

    @Test
    void oneUnansweredDayDoesNotStopTheOthers() {
        HisOrder cancelled = held("A", HisOrderStatus.SCHEDULED);
        when(source.ordersFor(today)).thenThrow(new IllegalStateException("timeout"));
        when(source.ordersFor(today.minusDays(1))).thenReturn(List.of(order("A", true)));

        service.sync();

        assertThat(cancelled.getStatus()).isEqualTo(HisOrderStatus.CANCELLED);
    }

    @Test
    void aHisThatIsDownIsNotAskedForEveryDay() {
        when(source.ordersFor(any())).thenThrow(new IllegalStateException("connection refused"));

        service.sync();

        verify(source, times(2)).ordersFor(any());
    }

    @Test
    void oneOrderTheDatabaseRefusesDoesNotStopTheRest() {
        when(source.ordersFor(today)).thenReturn(List.of(order("BAD", false), order("GOOD", false)));
        when(repository.save(any())).thenThrow(new DataIntegrityViolationException("too long")).thenReturn(null);

        service.sync();

        verify(repository, times(2)).save(any());
    }
}
