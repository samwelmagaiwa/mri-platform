package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RateLimitFilterTest {

  private final RateLimitFilter filter = new RateLimitFilter();

  private int call(String method, String uri) throws Exception {
    MockHttpServletRequest req = new MockHttpServletRequest(method, uri);
    req.setRemoteAddr("10.0.0.7");
    MockHttpServletResponse res = new MockHttpServletResponse();
    FilterChain chain = (r, s) -> { };
    filter.doFilter(req, res, chain);
    return res.getStatus();
  }

  @Test
  void ordinaryCallsAreLimitedTo300PerMinute() throws Exception {
    for (int i = 0; i < 300; i++) assertThat(call("GET", "/api/v1/studies")).isEqualTo(200);
    assertThat(call("GET", "/api/v1/studies")).isEqualTo(429);
  }

  @Test
  void imageReadsDoNotConsumeTheOrdinaryBudget() throws Exception {
    for (int i = 0; i < 1500; i++) assertThat(call("GET", "/api/v1/dicomweb/studies/1.2/series/3/instances/4/frames/1")).isEqualTo(200);
    assertThat(call("GET", "/api/v1/studies")).isEqualTo(200);
  }

  @Test
  void imageReadsAreStillBounded() throws Exception {
    for (int i = 0; i < RateLimitFilter.IMAGING_TOKENS_PER_MINUTE; i++) call("GET", "/api/v1/dicomweb/studies/1.2");
    assertThat(call("GET", "/api/v1/dicomweb/studies/1.2")).isEqualTo(429);
    assertThat(call("GET", "/api/v1/studies")).isEqualTo(200);
  }

  @Test
  void onlyPlainDicomwebReadsGetTheLargeBudget() {
    assertThat(RateLimitFilter.isImagingRead(new MockHttpServletRequest("GET", "/api/v1/dicomweb/studies"))).isTrue();
    assertThat(RateLimitFilter.isImagingRead(new MockHttpServletRequest("POST", "/api/v1/dicomweb/studies"))).isFalse();
    assertThat(RateLimitFilter.isImagingRead(new MockHttpServletRequest("GET", "/api/v1/patients"))).isFalse();
    assertThat(RateLimitFilter.isImagingRead(new MockHttpServletRequest("GET", "/api/v1/dicomweb/../patients"))).isFalse();
    assertThat(RateLimitFilter.isImagingRead(new MockHttpServletRequest("GET", "/api/v1/dicomweb/%2e%2e/patients"))).isFalse();
    assertThat(RateLimitFilter.isImagingRead(new MockHttpServletRequest("GET", "/api/v1/dicomweb//x"))).isFalse();
  }
}
