package mnh.mri.common;

import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.validation.FieldError;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;

/**
 * One JSON error shape for the whole API. The base class gives Spring MVC's own errors (wrong method, unsupported
 * media type, unreadable body, unknown path…) their proper status, which the catch-all below would turn into 500.
 */
@RestControllerAdvice
public class GlobalExceptionHandler extends ResponseEntityExceptionHandler {

  private static final Logger log = LoggerFactory.getLogger(GlobalExceptionHandler.class);
  private static final String INTERNAL_ERROR = "An internal error occurred";

  @ExceptionHandler(ResponseStatusException.class)
  public ResponseEntity<Map<String, Object>> handleResponseStatus(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(errorBody(ex.getStatusCode().value(), ex.getReason()));
  }

  @Override
  protected ResponseEntity<Object> handleMethodArgumentNotValid(
      MethodArgumentNotValidException ex, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
    Map<String, String> fieldErrors =
        ex.getBindingResult().getFieldErrors().stream()
            .collect(Collectors.toMap(FieldError::getField,
                // Constraint messages are written for users (e.g. "must be M, F or O"), not internal detail
                e -> e.getDefaultMessage() != null ? e.getDefaultMessage() : "invalid", (a, b) -> a));
    return ResponseEntity.badRequest()
        .body(Map.of(
            "status", 400,
            "error", "Validation failed",
            "fields", fieldErrors,
            "timestamp", Instant.now().toString()));
  }

  /** Where the base class ends up for every other Spring MVC error. */
  @Override
  protected ResponseEntity<Object> handleExceptionInternal(
      Exception ex, Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
    if (status.is5xxServerError()) {
      log.error("Request failed", ex);
    }
    HttpHeaders responseHeaders = new HttpHeaders();
    responseHeaders.putAll(headers); // Allow on a 405, Accept on a 415
    responseHeaders.setContentType(MediaType.APPLICATION_JSON); // even when the client asked for something else
    // Spring's own body is discarded: it quotes the request and names classes
    return super.handleExceptionInternal(
        ex, errorBody(status.value(), messageFor(status)), responseHeaders, status, request);
  }

  @ExceptionHandler(AccessDeniedException.class)
  public ResponseEntity<Map<String, Object>> handleAccessDenied(AccessDeniedException ex) {
    return ResponseEntity.status(HttpStatus.FORBIDDEN).body(errorBody(403, "Access denied"));
  }

  @ExceptionHandler(Exception.class)
  public ResponseEntity<Map<String, Object>> handleAll(Exception ex) {
    // Never expose internal details — log them server-side only
    log.error("Unhandled exception", ex);
    return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR)
        .body(errorBody(500, INTERNAL_ERROR));
  }

  /** "Method not allowed", "Bad request"…: from the status alone, never from the exception. */
  private static String messageFor(HttpStatusCode status) {
    HttpStatus known = HttpStatus.resolve(status.value());
    if (known == null || known == HttpStatus.INTERNAL_SERVER_ERROR) {
      return INTERNAL_ERROR;
    }
    String phrase = known.getReasonPhrase();
    return phrase.charAt(0) + phrase.substring(1).toLowerCase(Locale.ROOT);
  }

  private Map<String, Object> errorBody(int status, String error) {
    return Map.of(
        "status", status,
        "error", error == null ? "Error" : error,
        "timestamp", Instant.now().toString());
  }
}
