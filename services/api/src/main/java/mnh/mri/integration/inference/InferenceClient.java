package mnh.mri.integration.inference;

import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import mnh.mri.integration.inference.dto.InferFunction;
import mnh.mri.integration.inference.dto.InferJobResult;
import mnh.mri.integration.inference.dto.InferPlan;
import mnh.mri.integration.inference.dto.InferRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatusCode;
import org.springframework.stereotype.Component;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientRequestException;
import org.springframework.web.reactive.function.client.WebClientResponseException;
import reactor.core.publisher.Mono;

@Component
public class InferenceClient {

  private static final Logger log = LoggerFactory.getLogger(InferenceClient.class);
  private static final Duration TIMEOUT = Duration.ofSeconds(30);
  /** Planning reads every series header of the study from Orthanc. */
  private static final Duration PLAN_TIMEOUT = Duration.ofSeconds(60);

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
          .timeout(TIMEOUT, Mono.error(() -> new InferenceUnavailableException("Inference submit timed out")))
          .block();
    } catch (WebClientRequestException ex) {
      log.warn("Inference service unreachable: {}", ex.getMessage());
      throw new InferenceUnavailableException("Inference service is unreachable", ex);
    }
  }

  /** The inference service's AI function catalogue (GET /functions). */
  public List<InferFunction> listFunctions() {
    try {
      List<InferFunction> result = webClient.get()
          .uri("/functions")
          .retrieve()
          .bodyToFlux(InferFunction.class)
          .collectList()
          .timeout(TIMEOUT, Mono.error(() -> new InferenceUnavailableException("Inference catalogue timed out")))
          .block();
      return result != null ? result : List.of();
    } catch (WebClientRequestException | WebClientResponseException ex) {
      throw new InferenceUnavailableException("Inference service is unreachable", ex);
    }
  }

  /** Which AI functions fit a study, decided from its DICOM tags (POST /plan). */
  public InferPlan plan(String orthancStudyId) {
    try {
      return webClient.post()
          .uri("/plan")
          .bodyValue(Map.of("orthanc_study_id", orthancStudyId))
          .retrieve()
          .bodyToMono(InferPlan.class)
          .timeout(PLAN_TIMEOUT, Mono.error(() -> new InferenceUnavailableException("Inference plan timed out")))
          .block();
    } catch (WebClientRequestException | WebClientResponseException ex) {
      throw new InferenceUnavailableException("Inference service could not plan the study", ex);
    }
  }

  /**
   * Poll the status of an existing job. Returns empty when the job is not found (404).
   * Throws {@link InferenceUnavailableException} on network errors (T3-11).
   */
  public Optional<InferJobResult> pollJob(String inferenceJobId) {
    try {
      // exchangeToMono so a 404 really yields "no job" — onStatus(…, Mono.empty()) would
      // instead decode the error body as a job result with a null status.
      InferJobResult result = webClient.get()
          .uri("/jobs/{id}", inferenceJobId)
          .exchangeToMono(resp -> {
            if (resp.statusCode().value() == 404) {
              return resp.releaseBody().then(Mono.<InferJobResult>empty());
            }
            if (resp.statusCode().isError()) {
              return resp.releaseBody().then(Mono.<InferJobResult>error(
                  new InferenceUnavailableException("Inference poll error " + resp.statusCode())));
            }
            return resp.bodyToMono(InferJobResult.class);
          })
          .timeout(TIMEOUT, Mono.error(() -> new InferenceUnavailableException("Inference poll timed out")))
          .block();
      return Optional.ofNullable(result);
    } catch (WebClientRequestException ex) {
      log.warn("Inference service unreachable during poll: {}", ex.getMessage());
      throw new InferenceUnavailableException("Inference service is unreachable", ex);
    }
  }
}
