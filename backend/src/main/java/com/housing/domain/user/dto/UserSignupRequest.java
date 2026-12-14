/** 회원 회원가입 요청 데이터를 전달합니다. */
package com.housing.domain.user.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record UserSignupRequest(
        @NotBlank @Pattern(regexp = "[a-zA-Z0-9_-]{3,40}") String loginId,
        @Email @NotBlank String email,
        @NotBlank @Size(min = 8, max = 72) String password,
        @NotBlank @Size(max = 50) String nickname,
        @Size(max = 20) String phoneNumber
) {
}
