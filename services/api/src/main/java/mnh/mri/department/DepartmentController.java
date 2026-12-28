package mnh.mri.department;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@Tag(name = "Departments", description = "Hospital department registry for scoping studies and users")
@SecurityRequirement(name = "bearerAuth")
@RestController
@RequestMapping("/api/v1/departments")
public class DepartmentController {

  private final DepartmentRepository repo;

  public DepartmentController(DepartmentRepository repo) {
    this.repo = repo;
  }

  @Operation(summary = "List all departments")
  @GetMapping
  public ResponseEntity<List<Department>> list() {
    return ResponseEntity.ok(repo.findAllByOrderByNameAsc());
  }

  @Operation(summary = "Create department (ADMIN or RADIOLOGY_HOD)")
  @PostMapping
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public ResponseEntity<Department> create(@Valid @RequestBody DeptRequest req) {
    Department d = new Department();
    d.setName(req.name());
    d.setCode(req.code().toUpperCase());
    return ResponseEntity.status(HttpStatus.CREATED).body(repo.save(d));
  }

  @Operation(summary = "Delete department (ADMIN or RADIOLOGY_HOD)")
  @DeleteMapping("/{id}")
  @PreAuthorize("hasAnyRole('ADMIN', 'RADIOLOGY_HOD')")
  public ResponseEntity<Void> delete(@PathVariable UUID id) {
    if (!repo.existsById(id)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Department not found");
    repo.deleteById(id);
    return ResponseEntity.noContent().build();
  }

  public record DeptRequest(
      @NotBlank @Size(max = 100) String name,
      @NotBlank @Size(max = 20) String code) {}
}
