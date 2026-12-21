package mnh.mri.report.template;

import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** Server-side guard for text that ends up in reports and PDFs. */
final class TemplateText {

  private TemplateText() {}

  /**
   * Rejects control characters (other than tab / line breaks) and the Unicode bidirectional
   * override characters, which can make text read differently from how it is stored.
   */
  static String requireClean(String value, String field) {
    if (value == null) return null;
    for (int i = 0; i < value.length(); i++) {
      char c = value.charAt(i);
      boolean control = (c < 0x20 && c != '\n' && c != '\r' && c != '\t') || c == 0x7F;
      boolean bidi = (c >= 0x202A && c <= 0x202E) || (c >= 0x2066 && c <= 0x2069);
      if (control || bidi) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, field + " contains characters that are not allowed");
      }
    }
    return value;
  }
}
