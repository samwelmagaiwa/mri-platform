package mnh.mri.webhook;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Map;
import org.junit.jupiter.api.Test;

/** Orthanc answers POST /instances with an ID both for a new instance and for one it already held. */
class OrthancUploadAnswerTest {

  @Test
  void anInstanceOrthancAlreadyHeldHasNoNewId() {
    assertThat(OrthancClient.idOfNewInstance(Map.of("ID", "abc", "Status", "AlreadyStored"))).isNull();
  }

  @Test
  void aNewInstanceKeepsItsId() {
    assertThat(OrthancClient.idOfNewInstance(Map.of("ID", "abc", "Status", "Success"))).isEqualTo("abc");
    assertThat(OrthancClient.idOfNewInstance(Map.of("ID", "abc"))).isEqualTo("abc");
  }
}
