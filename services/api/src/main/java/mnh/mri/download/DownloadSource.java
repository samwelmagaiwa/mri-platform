package mnh.mri.download;

import java.io.IOException;
import java.io.OutputStream;

/** Writes a download's bytes to the HTTP response as they are produced. */
@FunctionalInterface
public interface DownloadSource {
  void writeTo(OutputStream out) throws IOException;
}
