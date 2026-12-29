package mnh.mri.his.external;

import java.util.ArrayList;
import java.util.List;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ValueDeserializer;

/**
 * Reads Jeeva's {@code data} field. It is the list of orders, except on a day with no orders, when Jeeva sends an
 * object saying "Worklist Not Found" instead of an empty list.
 *
 * <p>Only that exact reply counts as "no orders": anything else that is not a list is an error, so that a fault in the
 * HIS is never shown to staff as a day without patients.
 */
class JeevaOrderListDeserializer extends ValueDeserializer<List<JeevaWorklistItem>> {

    private static final String NO_ORDERS = "Worklist Not Found";

    @Override
    public List<JeevaWorklistItem> deserialize(JsonParser parser, DeserializationContext context) {
        if (parser.currentToken() == JsonToken.START_ARRAY) {
            List<JeevaWorklistItem> orders = new ArrayList<>();
            while (parser.nextToken() != JsonToken.END_ARRAY) {
                orders.add(context.readValue(parser, JeevaWorklistItem.class));
            }
            return orders;
        }
        JsonNode other = context.readTree(parser);
        if (NO_ORDERS.equalsIgnoreCase(other.path("consStatus").asString(""))) {
            return List.of();
        }
        // The reply itself is not quoted: it may hold patient data.
        return context.reportInputMismatch(List.class, "Jeeva sent neither a list of orders nor \"" + NO_ORDERS + "\"");
    }
}
