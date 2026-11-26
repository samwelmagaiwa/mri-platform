package mnh.mri.report.pdf;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.EncodeHintType;
import com.google.zxing.MultiFormatWriter;
import com.google.zxing.WriterException;
import com.google.zxing.client.j2se.MatrixToImageWriter;
import com.google.zxing.common.BitMatrix;
import com.lowagie.text.*;
import com.lowagie.text.Font;
import com.lowagie.text.Image;
import com.lowagie.text.Rectangle;
import com.lowagie.text.pdf.*;
import com.lowagie.text.pdf.draw.LineSeparator;
import java.awt.Color;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.format.DateTimeFormatter;
import java.util.EnumMap;
import java.util.Map;
import mnh.mri.report.entity.Addendum;
import mnh.mri.report.entity.Report;
import mnh.mri.report.verify.ReportFingerprint;
import mnh.mri.settings.SettingKey;
import mnh.mri.settings.SystemSettings;
import mnh.mri.study.entity.Study;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

/**
 * Generates a signed radiology report as a PDF with:
 * - Muhimbili National Hospital letterhead
 * - Patient demographics and study metadata
 * - Findings and impression sections
 * - Radiologist signature block
 * - QR code linking to the report verification URL
 */
@Service
public class PdfReportService {

  private static final DateTimeFormatter DATE_FMT = DateTimeFormatter.ofPattern("dd MMM yyyy");
  private static final DateTimeFormatter DATETIME_FMT = DateTimeFormatter.ofPattern("dd MMM yyyy HH:mm");
  private static final Color BRAND_COLOR = new Color(0x5c, 0x6b, 0xc0);  // indigo-500
  private static final Color LIGHT_GRAY  = new Color(0xf5, 0xf5, 0xf5);

  @Value("${app.base-url:http://localhost:4200}")
  private String baseUrl;

  /** Report header: hospital name, department, address (System Settings, read live). */
  private final SystemSettings settings;

  public PdfReportService(SystemSettings settings) {
    this.settings = settings;
  }

  public byte[] generate(Report report, java.util.List<Addendum> addenda) {
    try (var baos = new ByteArrayOutputStream()) {
      Document doc = new Document(PageSize.A4, 50, 50, 70, 70);
      PdfWriter writer = PdfWriter.getInstance(doc, baos);
      writer.setPageEvent(new HeaderFooterEvent());
      doc.open();

      Study study = report.getStudy();

      addLetterhead(doc);
      addPatientBlock(doc, study, report);
      addDivider(doc);
      addSection(doc, "FINDINGS", report.getContent());
      if (report.getImpression() != null && !report.getImpression().isBlank()) {
        addSection(doc, "IMPRESSION", report.getImpression());
      }
      addDivider(doc);
      addSignatureBlock(doc, report, addenda.size());
      if (!addenda.isEmpty()) {
        addAddenda(doc, addenda);
      }
      addQrCode(doc, report);

      doc.close();
      return baos.toByteArray();
    } catch (DocumentException | IOException | WriterException e) {
      throw new RuntimeException("PDF generation failed", e);
    }
  }

  // ── Letterhead ──────────────────────────────────────────────────────────────

  private void addLetterhead(Document doc) throws DocumentException {
    Font nameFont = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 16, BRAND_COLOR);
    Font subFont  = FontFactory.getFont(FontFactory.HELVETICA, 10, Color.DARK_GRAY);

    Paragraph name = new Paragraph(settings.text(SettingKey.HOSPITAL_NAME), nameFont);
    name.setAlignment(Element.ALIGN_CENTER);
    doc.add(name);

    Paragraph dept = new Paragraph(settings.text(SettingKey.HOSPITAL_DEPARTMENT), subFont);
    dept.setAlignment(Element.ALIGN_CENTER);
    doc.add(dept);

    Paragraph addr = new Paragraph(settings.text(SettingKey.HOSPITAL_ADDRESS), subFont);
    addr.setAlignment(Element.ALIGN_CENTER);
    addr.setSpacingAfter(10);
    doc.add(addr);

    addDivider(doc);

    Font titleFont = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 14, Color.BLACK);
    Paragraph title = new Paragraph("RADIOLOGY REPORT", titleFont);
    title.setAlignment(Element.ALIGN_CENTER);
    title.setSpacingAfter(10);
    doc.add(title);
  }

  // ── Patient / study block ───────────────────────────────────────────────────

  private void addPatientBlock(Document doc, Study study, Report report) throws DocumentException {
    Font labelFont = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 10, Color.BLACK);
    Font valueFont = FontFactory.getFont(FontFactory.HELVETICA, 10, Color.BLACK);

    PdfPTable table = new PdfPTable(4);
    table.setWidthPercentage(100);
    table.setSpacingBefore(6);
    table.setSpacingAfter(6);
    float[] widths = {0.25f, 0.25f, 0.25f, 0.25f};
    table.setWidths(widths);

    addCell(table, "Patient Name:", labelFont, valueFont, study.getPatientName());
    addCell(table, "Patient ID:", labelFont, valueFont, study.getPatientId());
    addCell(table, "Study Date:", labelFont, valueFont,
        study.getStudyDate() != null ? study.getStudyDate().format(DATE_FMT) : "-");
    addCell(table, "Modality:", labelFont, valueFont,
        study.getModality() != null ? study.getModality() : "-");
    addCell(table, "Accession:", labelFont, valueFont,
        study.getAccessionNumber() != null ? study.getAccessionNumber() : "-");
    addCell(table, "Description:", labelFont, valueFont,
        study.getDescription() != null ? study.getDescription() : "-");
    addCell(table, "Report Date:", labelFont, valueFont,
        report.getSignedAt() != null
            ? java.time.ZonedDateTime.ofInstant(report.getSignedAt(), java.time.ZoneId.of("Africa/Dar_es_Salaam"))
                .format(DATETIME_FMT) : "-");
    addCell(table, "Report No:", labelFont, valueFont, report.getId().toString().substring(0, 8).toUpperCase());

    doc.add(table);
  }

  private void addCell(PdfPTable t, String label, Font lf, Font vf, String value) {
    PdfPCell lc = new PdfPCell(new Phrase(label, lf));
    lc.setBorder(Rectangle.NO_BORDER);
    lc.setBackgroundColor(LIGHT_GRAY);
    lc.setPadding(4);
    t.addCell(lc);

    PdfPCell vc = new PdfPCell(new Phrase(value != null ? value : "-", vf));
    vc.setBorder(Rectangle.NO_BORDER);
    vc.setPadding(4);
    t.addCell(vc);
  }

  // ── Report sections ─────────────────────────────────────────────────────────

  private void addSection(Document doc, String heading, String body) throws DocumentException {
    Font headFont = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 11, BRAND_COLOR);
    Font bodyFont = FontFactory.getFont(FontFactory.HELVETICA, 10, Color.BLACK);

    Paragraph h = new Paragraph(heading, headFont);
    h.setSpacingBefore(10);
    h.setSpacingAfter(4);
    doc.add(h);

    Paragraph b = new Paragraph(body != null ? body : "", bodyFont);
    b.setSpacingAfter(6);
    doc.add(b);
  }

  private void addDivider(Document doc) throws DocumentException {
    LineSeparator ls = new LineSeparator(1f, 100, BRAND_COLOR, Element.ALIGN_CENTER, -2);
    Chunk chunk = new Chunk(ls);
    Paragraph p = new Paragraph();
    p.add(chunk);
    p.setSpacingAfter(6);
    doc.add(p);
  }

  // ── Signature block ─────────────────────────────────────────────────────────

  private void addSignatureBlock(Document doc, Report report, int addendaCount) throws DocumentException {
    Font labelFont = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 10, Color.BLACK);
    Font valueFont = FontFactory.getFont(FontFactory.HELVETICA, 10, Color.BLACK);

    String radiologist = report.getAuthor().getUsername();
    String signedAt = report.getSignedAt() != null
        ? java.time.ZonedDateTime.ofInstant(report.getSignedAt(), java.time.ZoneId.of("Africa/Dar_es_Salaam"))
            .format(DATETIME_FMT) + " EAT"
        : "-";

    Paragraph block = new Paragraph();
    block.setSpacingBefore(10);
    block.add(new Chunk("Signed by: ", labelFont));
    block.add(new Chunk(radiologist, valueFont));
    block.add(Chunk.NEWLINE);
    block.add(new Chunk("Signed at: ", labelFont));
    block.add(new Chunk(signedAt, valueFont));
    block.add(Chunk.NEWLINE);
    block.add(new Chunk("Addenda:   ", labelFont));
    block.add(new Chunk(addendaCount == 0 ? "None" : Integer.toString(addendaCount), valueFont));
    doc.add(block);
  }

  // ── Addenda ─────────────────────────────────────────────────────────────────

  private void addAddenda(Document doc, java.util.List<Addendum> addenda) throws DocumentException {
    Font headFont = FontFactory.getFont(FontFactory.HELVETICA_BOLD, 11, BRAND_COLOR);
    Font bodyFont = FontFactory.getFont(FontFactory.HELVETICA, 10, Color.BLACK);

    Paragraph title = new Paragraph("ADDENDA", headFont);
    title.setSpacingBefore(14);
    doc.add(title);

    int n = 1;
    for (Addendum a : addenda) {
      String who = a.getAuthor() != null ? a.getAuthor().getUsername() : "Unknown";
      String when = java.time.ZonedDateTime.ofInstant(a.getCreatedAt(), java.time.ZoneId.of("Africa/Dar_es_Salaam"))
          .format(DATETIME_FMT);
      Paragraph header = new Paragraph("Addendum " + n++ + " — " + who + " (" + when + " EAT)", headFont);
      header.setSpacingBefore(6);
      doc.add(header);
      doc.add(new Paragraph(a.getContent(), bodyFont));
    }
  }

  // ── QR code ─────────────────────────────────────────────────────────────────

  /** QR code + printed code for the public verify page (viewer route /verify/report/:id). */
  private void addQrCode(Document doc, Report report)
      throws WriterException, DocumentException, IOException {
    String code = ReportFingerprint.of(report);
    String verifyUrl = baseUrl + "/verify/report/" + report.getId() + "?code=" + code;
    Map<EncodeHintType, Object> hints = new EnumMap<>(EncodeHintType.class);
    hints.put(EncodeHintType.MARGIN, 1);

    BitMatrix matrix = new MultiFormatWriter().encode(verifyUrl, BarcodeFormat.QR_CODE, 80, 80, hints);
    java.awt.image.BufferedImage qrImage = MatrixToImageWriter.toBufferedImage(matrix);

    java.io.ByteArrayOutputStream imgBaos = new ByteArrayOutputStream();
    javax.imageio.ImageIO.write(qrImage, "PNG", imgBaos);
    Image img = Image.getInstance(imgBaos.toByteArray());
    img.setAbsolutePosition(doc.rightMargin(), doc.bottomMargin() + 10);
    img.scaleToFit(70, 70);

    Font capFont = FontFactory.getFont(FontFactory.HELVETICA, 7, Color.GRAY);
    Paragraph cap = new Paragraph(
        "Scan to verify this report  ·  Verification code: " + code, capFont);
    cap.setAlignment(Element.ALIGN_RIGHT);
    cap.setSpacingBefore(6);
    doc.add(cap);
    doc.add(img);
  }

  // ── Header/Footer ────────────────────────────────────────────────────────────

  private class HeaderFooterEvent extends PdfPageEventHelper {
    @Override
    public void onEndPage(PdfWriter writer, Document document) {
      PdfContentByte cb = writer.getDirectContent();
      Font footFont = FontFactory.getFont(FontFactory.HELVETICA, 8, Color.GRAY);
      Phrase footer = new Phrase("Page " + writer.getPageNumber() + " — CONFIDENTIAL — " + settings.text(SettingKey.HOSPITAL_NAME), footFont);
      ColumnText.showTextAligned(cb, Element.ALIGN_CENTER, footer,
          (document.left() + document.right()) / 2, document.bottom() - 10, 0);
    }
  }
}
