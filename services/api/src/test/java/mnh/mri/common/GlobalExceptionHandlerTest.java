package mnh.mri.common;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

/** Every error keeps one JSON shape, the client's mistakes are 4xx, and nothing internal is revealed. */
class GlobalExceptionHandlerTest {

  record Body(@NotBlank String name) {}

  @RestController
  static class Probe {
    @PostMapping(path = "/items", consumes = MediaType.APPLICATION_JSON_VALUE)
    String create(@Valid @RequestBody Body body) {
      return "ok";
    }

    @GetMapping(path = "/items/{id}", produces = MediaType.APPLICATION_JSON_VALUE)
    String read(@PathVariable UUID id, @RequestParam String view) {
      return "ok";
    }

    @GetMapping("/fails/{how}")
    String fail(@PathVariable String how) throws Exception {
      throw switch (how) {
        case "status" -> new ResponseStatusException(HttpStatus.CONFLICT, "Already booked");
        case "denied" -> new AccessDeniedException("secret rule");
        case "missing" -> new NoResourceFoundException(HttpMethod.GET, "nothing", "nothing");
        default -> new IllegalStateException("jdbc password is hunter2");
      };
    }
  }

  private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new Probe())
      .setControllerAdvice(new GlobalExceptionHandler())
      .build();

  private ResultActions expectError(MockHttpServletRequestBuilder request, int status, String error)
      throws Exception {
    return mvc.perform(request)
        .andExpect(status().is(status))
        .andExpect(content().contentType(MediaType.APPLICATION_JSON))
        .andExpect(jsonPath("$.status").value(status))
        .andExpect(jsonPath("$.error").value(error))
        .andExpect(jsonPath("$.timestamp").exists())
        .andExpect(jsonPath("$.length()").value(3));
  }

  @Test
  void theWrongMethodIs405AndNamesTheAllowedOne() throws Exception {
    expectError(get("/items"), 405, "Method not allowed")
        .andExpect(header().string(HttpHeaders.ALLOW, "POST"));
  }

  @Test
  void anUnsupportedMediaTypeIs415() throws Exception {
    expectError(post("/items").contentType(MediaType.TEXT_PLAIN).content("x"), 415, "Unsupported media type");
  }

  @Test
  void anAnswerTheClientWillNotAcceptIs406() throws Exception {
    expectError(get("/items/{id}", UUID.randomUUID()).param("view", "full").accept(MediaType.APPLICATION_XML),
        406, "Not acceptable");
  }

  @Test
  void anUnreadableBodyIs400() throws Exception {
    expectError(post("/items").contentType(MediaType.APPLICATION_JSON).content("{\"name\":"), 400, "Bad request");
    expectError(post("/items").contentType(MediaType.APPLICATION_JSON), 400, "Bad request");
  }

  @Test
  void aMissingOrMistypedParameterIs400() throws Exception {
    expectError(get("/items/{id}", UUID.randomUUID()), 400, "Bad request");
    expectError(get("/items/not-a-uuid").param("view", "full"), 400, "Bad request");
  }

  @Test
  void anUnknownPathIs404() throws Exception {
    expectError(get("/nowhere"), 404, "Not found");
    expectError(get("/fails/missing"), 404, "Not found");
  }

  @Test
  void validationFailuresStillNameTheFields() throws Exception {
    mvc.perform(post("/items").contentType(MediaType.APPLICATION_JSON).content("{\"name\":\"\"}"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.status").value(400))
        .andExpect(jsonPath("$.error").value("Validation failed"))
        .andExpect(jsonPath("$.fields.name").exists());
  }

  @Test
  void applicationErrorsKeepTheirStatusAndReason() throws Exception {
    expectError(get("/fails/status"), 409, "Already booked");
    expectError(get("/fails/denied"), 403, "Access denied");
  }

  @Test
  void anUnexpectedFailureIs500WithNoDetail() throws Exception {
    expectError(get("/fails/anything-else"), 500, "An internal error occurred");
  }
}
