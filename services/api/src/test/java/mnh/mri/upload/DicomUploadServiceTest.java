package mnh.mri.upload;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import mnh.mri.upload.dto.UploadResultDto;
import mnh.mri.webhook.OrthancClient;
import mnh.mri.webhook.OrthancClient.OrthancUploadException;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockMultipartFile;

/** What the upload endpoint tells the desktop's Batch Import about each file it was given. */
class DicomUploadServiceTest {

  private final OrthancClient orthanc = mock(OrthancClient.class);
  private final DicomUploadService service = new DicomUploadService(orthanc);

  private static byte[] dicom() {
    byte[] b = new byte[200];
    b[128] = 'D'; b[129] = 'I'; b[130] = 'C'; b[131] = 'M';
    return b;
  }

  private static MockMultipartFile file(String name, byte[] bytes) {
    return new MockMultipartFile("files", name, "application/dicom", bytes);
  }

  @Test
  void aNewInstanceIsCountedAsUploaded() throws Exception {
    when(orthanc.uploadInstance(any())).thenReturn("orthanc-id");
    assertThat(service.uploadBatch(List.of(file("f0.dcm", dicom())))).isEqualTo(new UploadResultDto(1, 0, 0, List.of()));
  }

  @Test
  void anInstanceThePacsAlreadyHoldsIsCountedAsADuplicate() throws Exception {
    when(orthanc.uploadInstance(any())).thenReturn(null);
    assertThat(service.uploadBatch(List.of(file("f0.dcm", dicom()), file("f1.dcm", dicom()))))
        .isEqualTo(new UploadResultDto(0, 2, 0, List.of()));
  }

  @Test
  void aFileThatIsNotDicomIsRejectedByNameAndNeverSentToThePacs() throws Exception {
    var result = service.uploadBatch(List.of(file("f0.dcm", new byte[300])));

    assertThat(result.invalid()).isEqualTo(1);
    assertThat(result.errors()).singleElement().asString().startsWith("f0.dcm: ");
    verify(orthanc, never()).uploadInstance(any());
  }

  @Test
  void aFileTheOrthancRefusesIsRejectedByNameAndTheRestStillGoThrough() throws Exception {
    when(orthanc.uploadInstance(any())).thenReturn("id").thenThrow(new OrthancUploadException("bad dataset")).thenReturn("id");

    var result = service.uploadBatch(List.of(file("f0.dcm", dicom()), file("f1.dcm", dicom()), file("f2.dcm", dicom())));

    assertThat(result.uploaded()).isEqualTo(2);
    assertThat(result.invalid()).isEqualTo(1);
    assertThat(result.errors()).containsExactly("f1.dcm: bad dataset");
  }
}
