package mnh.mri.worklist;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/worklist")
@Tag(name = "Worklist")
@SecurityRequirement(name = "bearerAuth")
public class WorklistModalityController {

    private final WorklistModalityService service;

    public WorklistModalityController(WorklistModalityService service) {
        this.service = service;
    }

    @GetMapping("/modality-counts")
    @Operation(summary = "Badge counts of pending studies grouped by imaging modality")
    @ApiResponse(responseCode = "200", description = "Modality badge counts")
    public ResponseEntity<List<ModalityCountDto>> modalityCounts() {
        return ResponseEntity.ok(service.getCounts());
    }
}
