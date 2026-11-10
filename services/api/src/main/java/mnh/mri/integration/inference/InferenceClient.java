package mnh.mri.integration.inference;

import java.time.Duration;
import java.util.Optional;
import mnh.mri.integration.inference.dto.InferJobResult;
import mnh.mri.integration.inference.dto.InferRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatusCode;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientRequestException;
import reactor.core.publisher.Mono;

@Component
public class InferenceClient {

  private static final Logger log = LoggerFactory.getLogger(InferenceClient.class);
  private static final Duration TIMEOUT = Duration.ofSeconds(30);

  private final WebClient webClient;

  public InferenceClient(@Value("${inference.base-url}") String baseUrl) {
    this.webClient = WebClient.builder()
        .baseUrl(baseUrl)
        .build();
  }

  /**
   * Submit an inference job. Returns the initial job result (status=QUEUED or RUNNING).
   * Throws {@link InferenceUnavailableException} when the service is unreachable (T3-11).
   */
  public InferJobResult submitJob(InferRequest request) {
    try {
      return webClient.post()
          .uri("/infer")
          .bodyValue(request)
          .retrieve()
          .onStatus(HttpStatusCode::isError, resp ->
              resp.bodyToMono(String.class)
                  .flatMap(body -> Mono.error(
                      new InferenceUnavailableException("Inference error " + resp.statusCode() + ": " + body))))
          .bodyToMono(InferJobResult.class)
          .timeout(TIMEOUT)
          .block();
    } catch (WebClientRequestException ex) {
      log.warn("Inference service unreachable: {}", ex.getMessage());
      throw new InferenceUnavailableException("Inference service is unreachable", ex);
    }
  }

  /**
   * Poll the status of an existing job. Returns empty when the job is not found (404).
   * Throws {@link InferenceUnavailableException} on network errors (T3-11).
   */
  public Optional<InferJobResult> pollJob(String inferenceJobId) {
    try {
      InferJobResult result = webClient.get()
          .uri("/jobs/{id}", inferenceJobId)
          .retrieve()
          .onStatus(s -> s.value() == 404, resp -> Mono.empty())
          .onStatus(HttpStatusCode::isError, resp ->
              resp.bodyToMono(String.class)
                  .flatMap(body -> Mono.error(
                      new InferenceUnavailableException("Inference poll error " + resp.statusCode()))))
          .bodyToMono(InferJobResult.class)
          .timeout(TIMEOUT)
          .block();
      return Optional.ofNullable(result);
    } catch (WebClientRequestException ex) {
      log.warn("Inference service unreachable during poll: {}", ex.getMessage());
      throw new InferenceUnavailableException("Inference service is unreachable", ex);
    }
  }
}
