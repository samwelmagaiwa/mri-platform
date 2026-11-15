package mnh.mri.dicomnode;

import java.util.List;
import java.util.Map;

import org.springframework.stereotype.Service;

import mnh.mri.dicomnode.dto.DicomNodeDto;
import mnh.mri.dicomnode.dto.EchoResultDto;
import mnh.mri.dicomnode.dto.SaveDicomNodeRequest;
import mnh.mri.webhook.OrthancClient;

@Service
public class DicomNodeService {

  // Orthanc does not store a free-text node type, so we encode it as a known
  // manufacturer prefix in the name: "TYPE__<name>". This avoids a separate
  // DB table and keeps the data inside Orthanc alongside the connection config.
  private static final String SEP = "__";

  private final OrthancClient orthanc;

  public DicomNodeService(OrthancClient orthanc) {
    this.orthanc = orthanc;
  }

  public List<DicomNodeDto> listAll() {
    return orthanc.listModalities().stream()
        .map(name -> {
          Map<String, Object> cfg = orthanc.getModality(name);
          return toDto(name, cfg);
        })
        .toList();
  }

  public DicomNodeDto get(String name) {
    Map<String, Object> cfg = orthanc.getModality(name);
    if (cfg.isEmpty()) return null;
    return toDto(name, cfg);
  }

  public DicomNodeDto save(SaveDicomNodeRequest req) {
    // Encode nodeType into the manufacturer field using a fixed prefix so we
    // can recover it on read without a separate table.
    String manufacturer = req.nodeType() + SEP + (req.manufacturer() != null ? req.manufacturer() : "");
    orthanc.putModality(req.name(), req.aet(), req.host(), req.port(), manufacturer);
    return new DicomNodeDto(req.name(), req.aet(), req.host(), req.port(),
        req.manufacturer(), req.nodeType());
  }

  public void delete(String name) {
    orthanc.deleteModality(name);
  }

  public EchoResultDto echo(String name) {
    long latency = orthanc.echoModality(name);
    if (latency >= 0) {
      return new EchoResultDto(name, true, latency,
          "C-ECHO succeeded — node is reachable (" + latency + " ms)");
    }
    return new EchoResultDto(name, false, -1,
        "C-ECHO failed — check AE title, IP address, port, and that the remote device is powered on");
  }

  private DicomNodeDto toDto(String name, Map<String, Object> cfg) {
    String aet = (String) cfg.getOrDefault("AET", "");
    String host = (String) cfg.getOrDefault("Host", "");
    int port = cfg.get("Port") instanceof Number n ? n.intValue() : 104;
    String manufacturerRaw = (String) cfg.getOrDefault("Manufacturer", "Generic");

    // Decode nodeType from the encoded manufacturer field
    String nodeType = "SCANNER";
    String manufacturer = manufacturerRaw;
    if (manufacturerRaw != null && manufacturerRaw.contains(SEP)) {
      int idx = manufacturerRaw.indexOf(SEP);
      nodeType = manufacturerRaw.substring(0, idx);
      manufacturer = manufacturerRaw.substring(idx + SEP.length());
      if (manufacturer.isBlank()) manufacturer = null;
    }

    return new DicomNodeDto(name, aet, host, port, manufacturer, nodeType);
  }
}
