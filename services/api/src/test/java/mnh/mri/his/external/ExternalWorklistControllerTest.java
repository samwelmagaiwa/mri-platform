package mnh.mri.his.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import mnh.mri.his.HisOrder;
import mnh.mri.his.HisOrderRepository;
import mnh.mri.his.HisOrderStatus;
import mnh.mri.his.source.JeevaHisOrderSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

class ExternalWorklistControllerTest {

    private final HisDayRangeReader reader = new HisDayRangeReader();
    private final JeevaHisOrderSource jeeva = mock(JeevaHisOrderSource.class);
    private final HisOrderRepository savedOrders = mock(HisOrderRepository.class);

    @AfterEach
    void stopReader() {
        reader.close();
    }

    private ExternalWorklistController controller() {
        return new ExternalWorklistController(Optional.of(jeeva), reader, savedOrders);
    }

    private ExternalWorklistController unconfigured() {
        return new ExternalWorklistController(Optional.empty(), reader, savedOrders);
    }

    private static JeevaWorklistItem item(String number, String type, String status) {
        return item(number, type, status, "20261221", "09:26:34", "1");
    }

    private static JeevaWorklistItem item(
            String number, String type, String status, String date, String time, String sequence) {
        return new JeevaWorklistItem(null, number, date, time, type, "R1", "TEST-1", "TEST PATIENT",
            "68.02.01", "M", status, null, "T1", sequence, "S1", "CT CHEST", status, null, null,
            "Radiology", "MLG CT", null);
    }

    private static HisOrder saved(String number, String date, HisOrderStatus status) {
        HisOrder order = new HisOrder();
        order.setExternalOrderId(number);
        order.setPatientId("TEST-1");
        order.setPatientName("TEST PATIENT");
        order.setOrderedModality("CT");
        order.setScheduledDate(LocalDate.parse(date));
        order.setStatus(status);
        return order;
    }

    @Test
    void aDayTheHisCannotReturnIsFilledFromTheSavedCopy() {
        when(jeeva.fetchOrders("20261202")).thenReturn(List.of(item("LIVE", "R", "P", "20261202", "08:00:00", "1")));
        when(jeeva.fetchOrders("20261201")).thenThrow(new IllegalStateException("404"));
        when(savedOrders.findByScheduledDateIn(List.of(LocalDate.of(2026, 12, 1)))).thenReturn(List.of(
            saved("KEPT", "2026-12-01", HisOrderStatus.SCHEDULED),
            saved("GONE", "2026-12-01", HisOrderStatus.CANCELLED)));

        var page = controller().getExternalWorklist(null, "20261201", "20261202").getBody();

        assertThat(page).isNotNull();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("LIVE", "KEPT");
        assertThat(page.content()).extracting(ExternalWorklistItemDto::saved).containsExactly(false, true);
        assertThat(page.content().get(1).orderStatusLabel()).isEqualTo("SAVED");
        assertThat(page.content().get(1).patientName()).isEqualTo("Test Patient");
        assertThat(page.failedDays()).containsExactly(LocalDate.of(2026, 12, 1));
        assertThat(page.hisAvailable()).isTrue();
    }

    @Test
    void oneDayTheHisCannotReturnShowsTheSavedCopyAndStaysUnavailable() {
        when(jeeva.fetchOrders("20261201")).thenThrow(new IllegalStateException("404"));
        when(savedOrders.findByScheduledDateIn(List.of(LocalDate.of(2026, 12, 1))))
            .thenReturn(List.of(saved("KEPT", "2026-12-01", HisOrderStatus.SCHEDULED)));

        var page = controller().getExternalWorklist("20261201", null, null).getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isFalse();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("KEPT");
    }

    @Test
    void theSavedCopyIsNotReadWhenTheHisAnswers() {
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of());

        controller().getExternalWorklist(null, "20261201", "20261202");

        verifyNoInteractions(savedOrders);
    }

    @Test
    void aFailingSavedCopyKeepsTheOrdersTheHisReturned() {
        when(jeeva.fetchOrders("20261202")).thenReturn(List.of(item("LIVE", "R", "P", "20261202", "08:00:00", "1")));
        when(jeeva.fetchOrders("20261201")).thenThrow(new IllegalStateException("404"));
        when(savedOrders.findByScheduledDateIn(List.of(LocalDate.of(2026, 12, 1))))
            .thenThrow(new DataAccessResourceFailureException("database down"));

        var page = controller().getExternalWorklist(null, "20261201", "20261202").getBody();

        assertThat(page).isNotNull();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("LIVE");
    }

    @Test
    void notConfiguredIsReportedAsUnavailable() {
        var page = unconfigured().getExternalWorklist(null, null, null).getBody();
        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isFalse();
        assertThat(page.content()).isEmpty();
    }

    @Test
    void returnsOnlyRadiologyOrders() {
        when(jeeva.fetchOrders("20261221")).thenReturn(List.of(item("O1", "R", "P"), item("O2", "L", "P")));

        var page = controller().getExternalWorklist("20261221", null, null).getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("O1");
        assertThat(page.content().get(0).modality()).isEqualTo("CT");
        assertThat(page.failedDays()).isEmpty();
    }

    @Test
    void anEmptyDayIsStillAvailable() {
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of());

        var page = controller().getExternalWorklist("20261221", null, null).getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        assertThat(page.total()).isZero();
    }

    @Test
    void aFailingHisIsReportedAsUnavailableNotAsNoOrders() {
        when(jeeva.fetchOrders(anyString())).thenThrow(new IllegalStateException("connection refused"));

        var page = controller().getExternalWorklist("20261221", null, null).getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isFalse();
        assertThat(page.content()).isEmpty();
    }

    @Test
    void aMalformedDateFallsBackToTodayInsteadOfReachingTheHis() {
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of());

        controller().getExternalWorklist("../../etc", null, null);

        verify(jeeva).fetchOrders(org.mockito.ArgumentMatchers.matches("\\d{8}"));
    }

    @Test
    void anOrderWithoutATimeDoesNotBreakTheList() {
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of(
            item("NO-TIME", "R", "P", "20261221", "", "1"), item("TIMED", "R", "P")));

        var page = controller().getExternalWorklist("20261221", null, null).getBody();

        assertThat(page).isNotNull();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("TIMED", "NO-TIME");
    }

    @Test
    void aRangeReadsEveryDayAndListsTheNewestFirst() {
        when(jeeva.fetchOrders("20261230")).thenReturn(List.of(item("A", "R", "P", "20261230", "09:00:00", "1")));
        when(jeeva.fetchOrders("20261231")).thenReturn(List.of(item("B", "R", "P", "20261231", "11:00:00", "2")));
        when(jeeva.fetchOrders("20270101")).thenReturn(List.of(
            item("D", "R", "P", "20270101", "08:00:00", "2"), item("C", "R", "P", "20270101", "10:00:00", "1"),
            item("LAB", "L", "P", "20270101", "10:00:00", "1")));

        var page = controller().getExternalWorklist(null, "20261230", "20270101").getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("C", "D", "B", "A");
        assertThat(page.total()).isEqualTo(4);
        assertThat(page.failedDays()).isEmpty();
    }

    @Test
    void theLongestAllowedRangeIsReadInFull() {
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of());

        var page = controller().getExternalWorklist(null, "20261201", "20270310").getBody(); // 100 days

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        verify(jeeva, org.mockito.Mockito.times(ExternalWorklistController.MAX_RANGE_DAYS)).fetchOrders(anyString());
    }

    @Test
    void daysTheHisDidNotAnswerForAreNamed() {
        when(jeeva.fetchOrders("20261220")).thenThrow(new IllegalStateException("timeout"));
        when(jeeva.fetchOrders("20261221")).thenReturn(List.of(item("O1", "R", "P")));

        var page = controller().getExternalWorklist(null, "20261220", "20261221").getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("O1");
        assertThat(page.failedDays()).containsExactly(LocalDate.of(2026, 12, 20));
    }

    @Test
    void aRangeWithNoAnswerAtAllIsUnavailable() {
        when(jeeva.fetchOrders(anyString())).thenThrow(new IllegalStateException("connection refused"));

        var page = controller().getExternalWorklist(null, "20261220", "20261221").getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isFalse();
        assertThat(page.failedDays()).hasSize(2);
    }

    @ParameterizedTest
    @CsvSource(nullValues = "null", value = {
        "null,     20261201, null",       // no end
        "null,     null,     20261201",   // no start
        "20261201, 20261201, 20261202",   // date as well as a range
        "null,     20261202, 20261201",   // reversed
        "null,     20261201, 20270311",   // 101 days
        "null,     00010101, 99991231",   // absurdly long
        "null,     20260230, 20260301",   // not a calendar date
        "null,     ../../etc, 20261201",
        "null,     20261201, ''",
    })
    void aBadRangeIsRefusedBeforeTheHisIsAsked(String date, String from, String to) {
        assertThatThrownBy(() -> controller().getExternalWorklist(date, from, to))
            .isInstanceOfSatisfying(ResponseStatusException.class,
                e -> assertThat(e.getStatusCode()).isEqualTo(HttpStatus.BAD_REQUEST));
        verifyNoInteractions(jeeva);
    }
}
