package mnh.mri.his.external;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import mnh.mri.his.source.JeevaHisOrderSource;
import org.junit.jupiter.api.Test;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;

class JeevaWorklistResponseTest {

    private final JsonMapper json = JsonMapper.builder().build();

    private JeevaWorklistResponse read(String body) {
        return json.readValue(body, JeevaWorklistResponse.class);
    }

    @Test
    void readsTheListOfOrders() {
        var reply = read("""
            {"status":200,"total":2,"data":[
              {"orderNumber":"A-1","orderType":"R","somethingNew":1},
              {"orderNumber":"A-2","orderType":"L"}]}""");

        assertThat(reply.data()).extracting(JeevaWorklistItem::orderNumber).containsExactly("A-1", "A-2");
    }

    @Test
    void aDayWithoutOrdersIsAnEmptyList() {
        var reply = read("""
            {"status":201,"total":0,"data":{"consStatus":"Worklist Not Found","status":"Failure"}}""");

        assertThat(reply.data()).isEmpty();
    }

    @Test
    void anyOtherReplyInPlaceOfTheListIsAnError() {
        // Shown as a day that could not be read, never as a day without patients.
        assertThatThrownBy(() -> read("""
            {"status":500,"total":0,"data":{"consStatus":"Database error","status":"Failure"}}"""))
            .isInstanceOf(JacksonException.class);
        assertThatThrownBy(() -> read("""
            {"status":200,"total":0,"data":"oops"}"""))
            .isInstanceOf(JacksonException.class);
    }

    @Test
    void theHttpClientReadsBothShapesTheSameWay() throws IOException {
        HttpServer his = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        his.createContext("/", exchange -> {
            String body = exchange.getRequestURI().getPath().endsWith("/20261206")
                ? "{\"status\":201,\"total\":0,\"data\":{\"consStatus\":\"Worklist Not Found\",\"status\":\"Failure\"}}"
                : "{\"status\":200,\"total\":1,\"data\":[{\"orderNumber\":\"A-1\"}]}";
            byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().add("Content-Type", "application/json");
            exchange.sendResponseHeaders(200, bytes.length);
            exchange.getResponseBody().write(bytes);
            exchange.close();
        });
        his.start();
        try {
            var source = new JeevaHisOrderSource(
                "http://" + his.getAddress().getHostString() + ":" + his.getAddress().getPort(), "", "");

            assertThat(source.fetchOrders("20261206")).isEmpty();
            assertThat(source.fetchOrders("20261207")).extracting(JeevaWorklistItem::orderNumber).containsExactly("A-1");
        } finally {
            his.stop(0);
        }
    }
}
