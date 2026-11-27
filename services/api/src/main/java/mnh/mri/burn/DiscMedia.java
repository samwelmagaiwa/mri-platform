package mnh.mri.burn;

/** Recordable media the platform burns, with their usable data capacity. */
public enum DiscMedia {
  /** 80-minute CD-R: 360,000 sectors of 2,048 bytes. */
  CD("CD-R 700 MB", 737_280_000L),
  /** Single-layer DVD±R: 2,295,104 sectors of 2,048 bytes. */
  DVD("DVD±R 4.7 GB", 4_700_372_992L);

  private final String label;
  private final long capacityBytes;

  DiscMedia(String label, long capacityBytes) {
    this.label = label;
    this.capacityBytes = capacityBytes;
  }

  public String label() {
    return label;
  }

  public long capacityBytes() {
    return capacityBytes;
  }
}
