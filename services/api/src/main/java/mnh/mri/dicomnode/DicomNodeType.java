package mnh.mri.dicomnode;

/**
 * Kind of DICOM node, which decides the default DICOM permissions it gets on Orthanc.
 * Least privilege: a scanner may send images and read its worklist but may not query or
 * pull the archive; only PACS and workstations may query and retrieve.
 */
public enum DicomNodeType {
  //                     store  worklist find   move   get    storage-commitment
  SCANNER(               true,  true,    false, false, false, true),
  MRI_SCANNER(           true,  true,    false, false, false, true),
  CT_SCANNER(            true,  true,    false, false, false, true),
  US_SCANNER(            true,  true,    false, false, false, true),
  CR_SCANNER(            true,  true,    false, false, false, true),
  MG_SCANNER(            true,  true,    false, false, false, true),
  XA_SCANNER(            true,  true,    false, false, false, true),
  RF_SCANNER(            true,  true,    false, false, false, true),
  NM_SCANNER(            true,  true,    false, false, false, true),
  REMOTE_PACS(           true,  false,   true,  true,  true,  true),
  WORKSTATION(           true,  false,   true,  true,  true,  false),
  PRINTER(               false, false,   false, false, false, false);

  private final DicomNodePermissions defaults;

  DicomNodeType(boolean store, boolean worklist, boolean find, boolean move, boolean get,
      boolean storageCommitment) {
    this.defaults = new DicomNodePermissions(store, worklist, find, move, get, storageCommitment);
  }

  public DicomNodePermissions defaults() {
    return defaults;
  }
}
