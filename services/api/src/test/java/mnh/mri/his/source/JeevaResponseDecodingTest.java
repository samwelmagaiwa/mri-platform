package mnh.mri.his.source;

import static org.assertj.core.api.Assertions.assertThat;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * Reads real HTTP answers, so the JSON settings the application really uses are the ones under test. The counters
 * around the order list are of no use to us and must never cost us the orders.
 */
class JeevaResponseDecodingTest {

    private static final String ROWS = "\"data\":[{\"orderNumber\":\"A-1\",\"orderType\":\"R\"}]";

    private HttpServer jeeva;

    private JeevaHisOrderSource answering(String json) throws IOException {
        jeeva = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        jeeva.createContext("/", exchange -> {
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        jeeva.start();
        String host = jeeva.getAddress().getAddress().getHostAddress();
        String authority = host.contains(":") ? "[" + host + "]" : host;
        return new JeevaHisOrderSource("http://" + authority + ":" + jeeva.getAddress().getPort(), "", "");
    }

    @AfterEach
    void stop() {
        if (jeeva != null) jeeva.stop(0);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "{\"status\":200,\"total\":1," + ROWS + "}",
        "{\"total\":1," + ROWS + "}",
        "{\"status\":null,\"total\":null," + ROWS + "}",
        "{" + ROWS + "}",
    })
    void theOrdersAreReadWhateverElseTheAnswerHolds(String json) throws IOException {
        assertThat(answering(json).fetchOrders("20270104")).singleElement()
            .satisfies(row -> assertThat(row.orderNumber()).isEqualTo("A-1"));
    }

    @Test
    void anAnswerWithoutAnOrderListIsNoOrders() throws IOException {
        assertThat(answering("{\"status\":200}").fetchOrders("20270104")).isEmpty();
    }
}
