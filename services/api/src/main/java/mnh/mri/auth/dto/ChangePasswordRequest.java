package mnh.mri.auth.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import mnh.mri.auth.PasswordPolicy;

public record ChangePasswordRequest(
    @NotBlank String currentPassword,
    @NotBlank @Size(min = PasswordPolicy.MIN_LENGTH, max = PasswordPolicy.MAX_BYTES) String newPassword) {}
