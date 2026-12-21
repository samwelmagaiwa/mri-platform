package mnh.mri.his.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Optional;
import mnh.mri.his.source.JeevaHisOrderSource;
import org.junit.jupiter.api.Test;

class ExternalWorklistControllerTest {

    private static JeevaWorklistItem item(String number, String type, String status) {
        return new JeevaWorklistItem(null, number, "20261221", "09:26:34", type, "R1", "G01-11-12", "ABDALLAH A MTILA",
            "68.02.01", "M", status, null, "T1", "1", "S1", "CT CHEST", status, null, null, "Radiology", "MLG CT", null);
    }

    @Test
    void notConfiguredIsReportedAsUnavailable() {
        var page = new ExternalWorklistController(Optional.empty()).getExternalWorklist(null).getBody();
        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isFalse();
        assertThat(page.content()).isEmpty();
    }

    @Test
    void returnsOnlyRadiologyOrders() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders("20261221")).thenReturn(List.of(item("O1", "R", "P"), item("O2", "L", "P")));

        var page = new ExternalWorklistController(Optional.of(jeeva)).getExternalWorklist("20261221").getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        assertThat(page.content()).extracting(ExternalWorklistItemDto::orderNumber).containsExactly("O1");
        assertThat(page.content().get(0).modality()).isEqualTo("CT");
    }

    @Test
    void anEmptyDayIsStillAvailable() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of());

        var page = new ExternalWorklistController(Optional.of(jeeva)).getExternalWorklist("20261221").getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isTrue();
        assertThat(page.total()).isZero();
    }

    @Test
    void aFailingHisIsReportedAsUnavailableNotAsNoOrders() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders(anyString())).thenThrow(new IllegalStateException("connection refused"));

        var page = new ExternalWorklistController(Optional.of(jeeva)).getExternalWorklist("20261221").getBody();

        assertThat(page).isNotNull();
        assertThat(page.hisAvailable()).isFalse();
        assertThat(page.content()).isEmpty();
    }

    @Test
    void aMalformedDateFallsBackToTodayInsteadOfReachingTheHis() {
        var jeeva = mock(JeevaHisOrderSource.class);
        when(jeeva.fetchOrders(anyString())).thenReturn(List.of());

        new ExternalWorklistController(Optional.of(jeeva)).getExternalWorklist("../../etc");

        org.mockito.Mockito.verify(jeeva).fetchOrders(org.mockito.ArgumentMatchers.matches("\\d{8}"));
    }
}
