package mnh.mri.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.UnsupportedJwtException;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.util.ArrayList;
import java.util.List;
import javax.crypto.spec.SecretKeySpec;
import mnh.mri.MriPlatformApplication;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.MethodParameter;
import org.springframework.core.annotation.AnnotatedElementUtils;
import org.springframework.core.type.filter.AssignableTypeFilter;
import org.springframework.data.web.config.EnableSpringDataWebSupport;
import org.springframework.mock.web.MockServletContext;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.support.AnnotationConfigWebApplicationContext;
import org.springframework.web.method.annotation.ModelAttributeMethodProcessor;
import org.springframework.web.method.support.HandlerMethodArgumentResolver;
import org.springframework.web.servlet.config.annotation.EnableWebMvc;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerAdapter;

/**
 * Some dependency advisories have no free fix on the Spring Boot 3.5 line or in JJWT. They apply only to features this
 * application does not use, and these tests keep it that way. If one fails, assess the advisory it names before
 * changing the test.
 */
class DependencyAdvisoryExposureTest {

  private static AnnotationConfigWebApplicationContext context;
  private static List<HandlerMethodArgumentResolver> resolvers;

  @Configuration
  @EnableWebMvc
  @EnableWebSecurity
  @EnableSpringDataWebSupport
  static class Wiring {}

  /** A handler that does use data binding, to show that the check below would catch one. */
  static class BindingExample {
    record Form(List<String> items) {}

    void search(Form form) {}
  }

  @BeforeAll
  static void start() {
    context = new AnnotationConfigWebApplicationContext();
    context.setServletContext(new MockServletContext());
    context.register(Wiring.class);
    context.refresh();
    resolvers = context.getBean(RequestMappingHandlerAdapter.class).getArgumentResolvers();
  }

  @AfterAll
  static void stop() {
    context.close();
  }

  // GHSA-96vf-qc2m-7q49
  @Test
  void noRequestParameterIsFilledByDataBinding() throws Exception {
    Method example = BindingExample.class.getDeclaredMethod("search", BindingExample.Form.class);
    assertThat(resolverOf(new MethodParameter(example, 0))).isInstanceOf(ModelAttributeMethodProcessor.class);

    int checked = 0;
    List<String> bound = new ArrayList<>();
    for (Class<?> type : applicationClasses()) {
      if (!AnnotatedElementUtils.hasAnnotation(type, RestController.class)) {
        continue;
      }
      for (Method method : type.getDeclaredMethods()) {
        if (!AnnotatedElementUtils.hasAnnotation(method, RequestMapping.class)) {
          continue;
        }
        checked++;
        for (int i = 0; i < method.getParameterCount(); i++) {
          HandlerMethodArgumentResolver resolver = resolverOf(new MethodParameter(method, i));
          if (resolver == null || resolver instanceof ModelAttributeMethodProcessor) {
            bound.add(type.getSimpleName() + "." + method.getName() + " parameter " + i);
          }
        }
      }
    }
    assertThat(checked).isGreaterThan(100);
    assertThat(bound).isEmpty();
  }

  // GHSA-pc63-qcmh-9cmg, GHSA-cqhh-73qg-8434, GHSA-j9f9-w8pj-32f8, GHSA-9qf2-26p9-2q2q
  @Test
  void noViewsAreRenderedAndNoFunctionalEndpointsExist() throws Exception {
    List<String> found = new ArrayList<>();
    for (Class<?> type : applicationClasses()) {
      if (AnnotatedElementUtils.hasAnnotation(type, Controller.class)
          && !AnnotatedElementUtils.hasAnnotation(type, RestController.class)) {
        found.add(type.getSimpleName() + " is a view controller");
      }
      for (Method method : type.getDeclaredMethods()) {
        String returns = method.getGenericReturnType().getTypeName();
        if (returns.matches(".*\\b(RouterFunction|ModelAndView|View|ViewResolver|FragmentsRendering)\\b.*")) {
          found.add(type.getSimpleName() + "." + method.getName() + " returns " + returns);
        }
      }
    }
    assertThat(found).isEmpty();
  }

  // GHSA-j78m-9g88-c867
  @Test
  void encryptedTokensAreRefusedBecauseThereIsNoDecryptionKey() {
    String secret = "test-only-signing-secret-of-32b!";
    var tokens = new JwtTokenProvider(secret, 30, 8);
    KeyPair rsa = Jwts.SIG.RS256.keyPair().build();
    byte[] content = "{\"sub\":\"someone\"}".getBytes(StandardCharsets.UTF_8);

    String publicKeyToken = Jwts.builder()
        .content(content)
        .compressWith(Jwts.ZIP.DEF)
        .encryptWith(rsa.getPublic(), Jwts.KEY.RSA_OAEP, Jwts.ENC.A256GCM)
        .compact();
    String sharedSecretToken = Jwts.builder()
        .content(content)
        .compressWith(Jwts.ZIP.DEF)
        .encryptWith(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "AES"), Jwts.ENC.A256GCM)
        .compact();

    for (String token : List.of(publicKeyToken, sharedSecretToken)) {
      assertThatThrownBy(() -> tokens.validateAndParseClaims(token))
          .isInstanceOf(UnsupportedJwtException.class)
          .hasMessageContaining("unable to locate key");
      assertThat(tokens.tryParse(token)).isNull();
    }
  }

  private static HandlerMethodArgumentResolver resolverOf(MethodParameter parameter) {
    return resolvers.stream().filter(r -> r.supportsParameter(parameter)).findFirst().orElse(null);
  }

  /** The application's own classes, without the test classes that share its packages. */
  private static List<Class<?>> applicationClasses() throws ClassNotFoundException {
    var scanner = new ClassPathScanningCandidateComponentProvider(false);
    scanner.addIncludeFilter(new AssignableTypeFilter(Object.class));
    var main = MriPlatformApplication.class.getProtectionDomain().getCodeSource().getLocation();
    List<Class<?>> classes = new ArrayList<>();
    for (var definition : scanner.findCandidateComponents("mnh.mri")) {
      Class<?> type = Class.forName(definition.getBeanClassName());
      if (main.equals(type.getProtectionDomain().getCodeSource().getLocation())) {
        classes.add(type);
      }
    }
    return classes;
  }
}
