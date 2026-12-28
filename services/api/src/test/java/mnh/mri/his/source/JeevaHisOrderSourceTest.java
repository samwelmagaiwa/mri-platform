package mnh.mri.his.source;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.spy;

import java.time.LocalDate;
import java.util.List;
import mnh.mri.his.dto.HisOrderDto;
import mnh.mri.his.external.JeevaWorklistItem;
import org.junit.jupiter.api.Test;

/** What the background sync takes from a day of Jeeva rows. */
class JeevaHisOrderSourceTest {

    private static final LocalDate DAY = LocalDate.of(2027, 1, 4);

    private static JeevaWorklistItem row(String order, String type, String status, String date) {
        return new JeevaWorklistItem(null, order, date, null, type, null, "MNH-1", "JUMA ASHA", null, "F", status,
            null, null, "1", null, "MRI BRAIN", null, null, null, null, "MLG MRI", null);
    }

    private static List<HisOrderDto> read(JeevaWorklistItem... rows) {
        JeevaHisOrderSource source = spy(new JeevaHisOrderSource("http://jeeva.invalid", "", ""));
        doReturn(List.of(rows)).when(source).fetchOrders("20270104");
        return source.ordersFor(DAY);
    }

    @Test
    void anOrderIsCancelledOnlyWhenEveryExamOnItIs() {
        var orders = read(
            row("PENDING", "R", "P", "20270104"),
            row("CANCELLED", "R", "c", "20270104"),
            row("ONE-OF-TWO", "R", "P", "20270104"),
            row("ONE-OF-TWO", "R", "C", "20270104"),
            row("LAB", "L", "P", "20270104"));

        assertThat(orders).extracting(HisOrderDto::externalOrderId, HisOrderDto::cancelled).containsExactly(
            tuple("PENDING", false), tuple("CANCELLED", true), tuple("ONE-OF-TWO", false));
    }

    @Test
    void anUnreadableOrderDateMeansTheDayAskedForNotToday() {
        assertThat(read(row("A", "R", "P", "?")).get(0).scheduledDate()).isEqualTo(DAY);
    }
}
