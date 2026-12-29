package mnh.mri.admin;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import mnh.mri.admin.dto.FeaturePermissionDto;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** The caller's own part of the access matrix, which decides the pages their menu shows. It grants no access. */
@RestController
@RequestMapping("/api/v1/me/feature-permissions")
@Tag(name = "My menu", description = "The signed-in user's part of the role-feature permission matrix")
@SecurityRequirement(name = "bearerAuth")
public class MyFeaturePermissionController {

    private static final String ROLE_PREFIX = "ROLE_";

    private final FeaturePermissionService service;

    public MyFeaturePermissionController(FeaturePermissionService service) {
        this.service = service;
    }

    @GetMapping
    @PreAuthorize("isAuthenticated()")
    @Operation(summary = "Get the permission entries of my own roles",
        description = "Used to build the menu. Entries of roles the caller does not hold are never returned; "
            + "what a role may actually do is enforced on each endpoint, not by this list.")
    @ApiResponses({
        @ApiResponse(responseCode = "200", description = "Entries for the caller's roles"),
        @ApiResponse(responseCode = "401", description = "Not signed in")
    })
    public List<FeaturePermissionDto> mine(Authentication authentication) {
        return service.getForRoles(authentication.getAuthorities().stream()
            .map(GrantedAuthority::getAuthority)
            .filter(authority -> authority.startsWith(ROLE_PREFIX))
            .map(authority -> authority.substring(ROLE_PREFIX.length()))
            .toList());
    }
}
