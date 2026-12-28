package mnh.mri.fhir.order;

import ca.uhn.fhir.context.FhirContext;
import ca.uhn.fhir.parser.IParser;
import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.UUID;
import org.hl7.fhir.r4.model.ServiceRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@Tag(name = "FHIR Orders", description = "FHIR ServiceRequest order intake and matching")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/fhir-orders")
public class FhirOrderController {

  private final FhirOrderService orderService;
  private final FhirContext fhirCtx;

  public FhirOrderController(FhirOrderService orderService, FhirContext fhirCtx) {
    this.orderService = orderService;
    this.fhirCtx = fhirCtx;
  }

  @Operation(summary = "List all FHIR orders")
  @GetMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN')")
  public ResponseEntity<List<FhirOrder>> listAll() {
    return ResponseEntity.ok(orderService.listAll());
  }

  @Operation(summary = "List pending (unmatched) FHIR orders")
  @GetMapping("/pending")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGIST', 'RADIOLOGY_HOD', 'TECHNICIAN')")
  public ResponseEntity<List<FhirOrder>> listPending() {
    return ResponseEntity.ok(orderService.listPending());
  }

  @Operation(summary = "Ingest a FHIR ServiceRequest (JSON or XML)",
      description = "Accepts a FHIR R4 ServiceRequest and creates an order. Auto-matches by accession number.")
  @ApiResponses({
    @ApiResponse(responseCode = "201", description = "Order ingested"),
    @ApiResponse(responseCode = "409", description = "Order already ingested"),
  })
  @PostMapping(consumes = {MediaType.APPLICATION_JSON_VALUE, "application/fhir+json",
      "application/fhir+xml", MediaType.APPLICATION_XML_VALUE})
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<FhirOrder> ingest(@RequestBody String body, @RequestHeader("Content-Type") String ct) {
    IParser parser = ct.contains("xml") ? fhirCtx.newXmlParser() : fhirCtx.newJsonParser();
    ServiceRequest sr = parser.parseResource(ServiceRequest.class, body);
    return ResponseEntity.status(HttpStatus.CREATED).body(orderService.ingest(sr));
  }

  @Operation(summary = "Manually match order to study")
  @PatchMapping("/{orderId}/match")
  @PreAuthorize("hasAnyRole('ADMIN', 'TECHNICIAN')")
  public ResponseEntity<FhirOrder> match(@PathVariable UUID orderId, @RequestParam UUID studyId) {
    return ResponseEntity.ok(orderService.match(orderId, studyId));
  }
}
