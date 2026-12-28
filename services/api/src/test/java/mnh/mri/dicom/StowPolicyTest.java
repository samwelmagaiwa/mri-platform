package mnh.mri.dicom;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

class StowPolicyTest {

  @Test
  void acceptsOnlyAStudyLevelStowPath() {
    assertThat(StowPolicy.studyUid("/studies/1.2.826.0.1.3680043.8.498.2")).isEqualTo("1.2.826.0.1.3680043.8.498.2");
    assertThat(StowPolicy.studyUid("/studies/1.2.3/")).isEqualTo("1.2.3");
    assertThat(StowPolicy.studyUid("/studies")).isNull();
    assertThat(StowPolicy.studyUid("/studies/1.2.3/series")).isNull();
    assertThat(StowPolicy.studyUid("/studies/1.2.3/series/4.5/instances/6")).isNull();
    assertThat(StowPolicy.studyUid("/instances")).isNull();
    assertThat(StowPolicy.studyUid("/studies/abc")).isNull();
    assertThat(StowPolicy.studyUid("/studies/1..2")).isNull();
    assertThat(StowPolicy.studyUid("/studies/" + "1".repeat(65))).isNull();
    assertThat(StowPolicy.studyUid(null)).isNull();
  }

  @Test
  void cliniciansAndAnonymousCannotWrite() {
    assertThat(StowPolicy.mayWrite(List.of(new SimpleGrantedAuthority("ROLE_RADIOLOGIST")))).isTrue();
    assertThat(StowPolicy.mayWrite(List.of(new SimpleGrantedAuthority("ROLE_TECHNICIAN")))).isTrue();
    assertThat(StowPolicy.mayWrite(List.of(new SimpleGrantedAuthority("ROLE_RADIOLOGY_HOD")))).isTrue();
    assertThat(StowPolicy.mayWrite(List.of(new SimpleGrantedAuthority("ROLE_ADMIN")))).isTrue();
    assertThat(StowPolicy.mayWrite(List.of(new SimpleGrantedAuthority("ROLE_CLINICIAN")))).isFalse();
    assertThat(StowPolicy.mayWrite(List.of())).isFalse();
    assertThat(StowPolicy.mayWrite(null)).isFalse();
  }

  @Test
  void requiresMultipartRelated() {
    assertThat(StowPolicy.isMultipartRelated("multipart/related; type=\"application/dicom\"; boundary=x")).isTrue();
    assertThat(StowPolicy.isMultipartRelated("Multipart/Related; boundary=x")).isTrue();
    assertThat(StowPolicy.isMultipartRelated("application/json")).isFalse();
    assertThat(StowPolicy.isMultipartRelated("multipart/form-data; boundary=x")).isFalse();
    assertThat(StowPolicy.isMultipartRelated(null)).isFalse();
  }
}
