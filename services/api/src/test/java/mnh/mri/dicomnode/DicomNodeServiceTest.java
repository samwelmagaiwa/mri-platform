package mnh.mri.dicomnode;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import mnh.mri.audit.AuditService;
import mnh.mri.dicomnode.dto.RemoteStudyQuery;
import mnh.mri.dicomnode.dto.SaveDicomNodeRequest;
import mnh.mri.study.entity.Study;
import mnh.mri.study.repository.StudyRepository;
import mnh.mri.webhook.OrthancClient;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.InOrder;
import org.springframework.web.server.ResponseStatusException;

class DicomNodeServiceTest {

  private OrthancClient orthanc;
  private DicomNodeMetadataRepository metaRepo;
  private StudyRepository studyRepo;
  private AuditService audit;
  private DicomNodeService service;
  private final UUID admin = UUID.randomUUID();

  @BeforeEach
  void setUp() {
    orthanc = mock(OrthancClient.class);
    metaRepo = mock(DicomNodeMetadataRepository.class);
    studyRepo = mock(StudyRepository.class);
    audit = mock(AuditService.class);
    service = new DicomNodeService(orthanc, metaRepo, studyRepo, audit);
    when(metaRepo.findById(anyString())).thenReturn(Optional.empty());
  }

  private static SaveDicomNodeRequest req(String name, DicomNodeType type, Boolean allowFind) {
    return new SaveDicomNodeRequest(name, "SIEMENS_MR1", "10.0.5.30", 104, "Siemens Vida", type,
        null, null, allowFind, null, null, null, null, null);
  }

  private static DicomNodeMetadata stored(String name, DicomNodeType type, String location, boolean autoSearch) {
    DicomNodeMetadata m = new DicomNodeMetadata();
    m.setName(name);
    m.setNodeType(type);
    m.setLocation(location);
    m.setAutoSearch(autoSearch);
    return m;
  }

  @Test
  void retrieveSourcesAreOnlyRemoteNodesWithoutNetworkDetails() {
    when(orthanc.listModalities()).thenReturn(List.of("CLV", "MR1", "UNTYPED"));
    when(metaRepo.findById("CLV")).thenReturn(Optional.of(stored("CLV", DicomNodeType.REMOTE_PACS, "MLG", false)));
    when(metaRepo.findById("MR1")).thenReturn(Optional.of(stored("MR1", DicomNodeType.SCANNER, "MLG", true)));

    assertThat(service.listRetrieveSources())
        .containsExactly(new mnh.mri.dicomnode.dto.RetrieveSourceDto("CLV", "MLG", false));
  }

  @Test
  void sendDestinationsAreEveryNodeButPrinters() {
    when(orthanc.listModalities()).thenReturn(List.of("CLV", "MR1", "FILM", "UNTYPED"));
    when(metaRepo.findById("CLV")).thenReturn(Optional.of(stored("CLV", DicomNodeType.REMOTE_PACS, "MLG", false)));
    when(metaRepo.findById("MR1")).thenReturn(Optional.of(stored("MR1", DicomNodeType.MRI_SCANNER, null, true)));
    when(metaRepo.findById("FILM")).thenReturn(Optional.of(stored("FILM", DicomNodeType.PRINTER, "MLG", true)));

    assertThat(service.listSendDestinations()).containsExactly(
        new mnh.mri.dicomnode.dto.SendDestinationDto("CLV", "MLG"),
        new mnh.mri.dicomnode.dto.SendDestinationDto("MR1", null),
        new mnh.mri.dicomnode.dto.SendDestinationDto("UNTYPED", null));
  }

  @Test
  void onlyARegisteredNodeThatCanReceiveIsASendTarget() {
    when(orthanc.listModalities()).thenReturn(List.of("CLV", "FILM"));
    when(metaRepo.findById("FILM")).thenReturn(Optional.of(stored("FILM", DicomNodeType.PRINTER, null, true)));

    service.requireSendDestination("CLV");
    assertThatThrownBy(() -> service.requireSendDestination("FILM")).hasMessageContaining("400");
    for (String name : new String[] {"NOPE", "clv", "", "../tools/reset#", "CLV/../FILM"}) {
      assertThatThrownBy(() -> service.requireSendDestination(name)).as(name).hasMessageContaining("404");
    }
  }

  @Test
  void aSaveWithoutLocationKeepsItAlsoAcrossARename() {
    when(metaRepo.findById("OLD")).thenReturn(Optional.of(stored("OLD", DicomNodeType.REMOTE_PACS, "MLG", false)));

    var dto = service.save("OLD", req("NEW", DicomNodeType.REMOTE_PACS, null), admin);

    assertThat(dto.location()).isEqualTo("MLG");
    assertThat(dto.autoSearch()).isFalse();
  }

  @Test
  @SuppressWarnings("unchecked")
  void scannerGetsLeastPrivilegeExplicitlyAndAValidOrthancManufacturer() {
    service.save(null, req("MR1", DicomNodeType.SCANNER, null), admin);

    ArgumentCaptor<Map<String, Object>> flags = ArgumentCaptor.forClass(Map.class);
    verify(orthanc).putModality(eq("MR1"), eq("SIEMENS_MR1"), eq("10.0.5.30"), eq(104),
        eq("Generic"), flags.capture());
    assertThat(flags.getValue())
        .containsEntry("AllowEcho", true).containsEntry("AllowStore", true)
        .containsEntry("AllowFindWorklist", true).containsEntry("AllowNAction", true)
        .containsEntry("AllowFind", false).containsEntry("AllowMove", false).containsEntry("AllowGet", false);
    verify(metaRepo).save(any(DicomNodeMetadata.class));
    verify(audit).log(eq("DICOM_NODE_SAVED"), eq("SUCCESS"), eq(admin), eq("dicom_node"), eq("MR1"), any(), any());
  }

  @Test
  void overridesApplyOnTopOfTypeDefaults() {
    var dto = service.save(null, req("MR1", DicomNodeType.SCANNER, true), admin);
    assertThat(dto.permissions().find()).isTrue();
    assertThat(dto.permissions().move()).isFalse();
  }

  @Test
  void renameWritesTheNewNodeBeforeRemovingTheOld() {
    service.save("OLD", req("NEW", DicomNodeType.REMOTE_PACS, null), admin);

    InOrder order = inOrder(orthanc);
    order.verify(orthanc).putModality(eq("NEW"), anyString(), anyString(), anyInt(), anyString(), anyMap());
    order.verify(orthanc).deleteModality("OLD");
  }

  @Test
  void aRejectedSaveKeepsTheOldNodeAndExplainsWhy() {
    doThrow(new RuntimeException("Failed", new RuntimeException("Unknown modality manufacturer")))
        .when(orthanc).putModality(anyString(), anyString(), anyString(), anyInt(), anyString(), anyMap());

    assertThatThrownBy(() -> service.save("OLD", req("NEW", DicomNodeType.SCANNER, null), admin))
        .isInstanceOf(ResponseStatusException.class)
        .hasMessageContaining("Unknown modality manufacturer");
    verify(orthanc, never()).deleteModality(anyString());
    verify(metaRepo, never()).save(any());
  }

  @Test
  void manufacturerMapping() {
    assertThat(DicomNodeService.orthancManufacturer(null)).isEqualTo("Generic");
    assertThat(DicomNodeService.orthancManufacturer("Siemens Vida")).isEqualTo("Generic");
    assertThat(DicomNodeService.orthancManufacturer("GE Signa")).isEqualTo("GE");
    assertThat(DicomNodeService.orthancManufacturer("Vital Vitrea")).isEqualTo("Vitrea");
  }

  @Test
  void missingOrthancFlagsAreReadAsAllowedSoLegacyNodesShowTheirRealAccess() {
    var p = DicomNodePermissions.fromOrthanc(Map.of("AllowFind", false));
    assertThat(p.find()).isFalse();
    assertThat(p.move()).isTrue();
  }

  @Test
  void remoteSearchNeedsCriteriaAndARemoteNode() {
    when(orthanc.getModality("MR1")).thenReturn(Map.of("AET", "SIEMENS_MR1"));
    DicomNodeMetadata scanner = new DicomNodeMetadata();
    scanner.setNodeType(DicomNodeType.SCANNER);
    when(metaRepo.findById("MR1")).thenReturn(Optional.of(scanner));
    var anything = new RemoteStudyQuery("P1", null, null, null, null);
    assertThatThrownBy(() -> service.queryRemote("MR1", anything, admin))
        .hasMessageContaining("REMOTE_PACS or WORKSTATION");

    when(orthanc.getModality("PACS")).thenReturn(Map.of("AET", "AGFA"));
    DicomNodeMetadata pacs = new DicomNodeMetadata();
    pacs.setNodeType(DicomNodeType.REMOTE_PACS);
    when(metaRepo.findById("PACS")).thenReturn(Optional.of(pacs));
    var nothing = new RemoteStudyQuery(null, "*", "", null, null);
    assertThatThrownBy(() -> service.queryRemote("PACS", nothing, admin))
        .hasMessageContaining("at least one search criterion");
    verify(orthanc, never()).queryStudies(anyString(), anyMap());
  }

  @Test
  void remoteSearchFlagsStudiesWeAlreadyHoldAndIsAudited() {
    when(orthanc.getModality("PACS")).thenReturn(Map.of("AET", "AGFA"));
    DicomNodeMetadata pacs = new DicomNodeMetadata();
    pacs.setNodeType(DicomNodeType.REMOTE_PACS);
    when(metaRepo.findById("PACS")).thenReturn(Optional.of(pacs));
    when(orthanc.queryStudies(eq("PACS"), anyMap())).thenReturn(List.of(
        Map.of("StudyInstanceUID", "1.2.3", "PatientName", "JUMA^ASHA"),
        Map.of("StudyInstanceUID", "1.2.4", "PatientName", "JUMA^ALI")));
    when(studyRepo.findFirstByStudyInstanceUidAndDeletedAtIsNull("1.2.3")).thenReturn(Optional.of(new Study()));
    when(studyRepo.findFirstByStudyInstanceUidAndDeletedAtIsNull("1.2.4")).thenReturn(Optional.empty());

    var results = service.queryRemote("PACS", new RemoteStudyQuery(null, "JUMA*", null, null, null), admin);

    assertThat(results).extracting("alreadyInPacs").containsExactly(true, false);
    verify(audit).log(eq("DICOM_REMOTE_QUERY"), any(), eq(admin), any(), eq("PACS"), any(), any());
  }

  @Test
  void retrieveRejectsMalformedUids() {
    when(orthanc.getModality("PACS")).thenReturn(Map.of("AET", "AGFA"));
    DicomNodeMetadata pacs = new DicomNodeMetadata();
    pacs.setNodeType(DicomNodeType.REMOTE_PACS);
    when(metaRepo.findById("PACS")).thenReturn(Optional.of(pacs));

    assertThatThrownBy(() -> service.retrieve("PACS", "1.2.3\\*", admin))
        .hasMessageContaining("Invalid StudyInstanceUID");
    verify(orthanc, never()).retrieveStudy(anyString(), anyString(), anyString());
  }
}
