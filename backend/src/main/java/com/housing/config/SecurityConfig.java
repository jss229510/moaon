/** 보안 기능을 설정합니다. */
package com.housing.config;

import com.housing.domain.admin.service.AdminAuthService;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.server.ResponseStatusException;

@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    public SecurityFilterChain securityFilterChain(HttpSecurity http, LocalAuthService authService,
                                                   AdminAuthService adminAuthService, UserRepository userRepository) throws Exception {
        return http
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .addFilterBefore(new OncePerRequestFilter() {
                    @Override
                    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                                    FilterChain chain) throws ServletException, IOException {
                        String path = request.getServletPath();
                        boolean adminPath = path.startsWith("/api/admin/") && !path.equals("/api/admin/login");
                        boolean maruChatPath = path.equals("/api/maru/chat/stream")
                                && HttpMethod.POST.matches(request.getMethod());
                        boolean userResourcePath = path.matches("/api/users/\\d+/.*");
                        if (!adminPath && !maruChatPath && !path.startsWith("/api/my/") && !path.equals("/api/users/me")
                                && !path.startsWith("/api/users/me/") && !userResourcePath) {
                            chain.doFilter(request, response);
                            return;
                        }
                        String authorization = request.getHeader("Authorization");
                        if (authorization == null || !authorization.startsWith("Bearer ")) {
                            response.sendError(HttpServletResponse.SC_UNAUTHORIZED);
                            return;
                        }
                        String userId;
                        try {
                            userId = adminPath
                                    ? adminAuthService.requireAdmin(authorization.substring(7))
                                    : authService.requireUser(authorization.substring(7)).userId();
                        } catch (ResponseStatusException exception) {
                            response.sendError(HttpServletResponse.SC_UNAUTHORIZED);
                            return;
                        }
                        if (userResourcePath) {
                            String resourceId = path.substring("/api/users/".length()).split("/", 2)[0];
                            boolean ownsResource = userRepository.findByLoginId(userId)
                                    .map(user -> resourceId.equals(user.getId().toString()))
                                    .orElse(false);
                            if (!ownsResource) {
                                response.sendError(HttpServletResponse.SC_FORBIDDEN);
                                return;
                            }
                        }
                        try {
                            SecurityContextHolder.getContext().setAuthentication(
                                    new UsernamePasswordAuthenticationToken(userId, null,
                                            java.util.List.of(new org.springframework.security.core.authority.SimpleGrantedAuthority(
                                                    adminPath ? "ROLE_ADMIN" : "ROLE_USER"))));
                            chain.doFilter(request, response);
                        } finally {
                            SecurityContextHolder.clearContext();
                        }
                    }
                }, UsernamePasswordAuthenticationFilter.class)
                .authorizeHttpRequests(authorize -> authorize
                        .requestMatchers("/api/admin/login").permitAll()
                        .requestMatchers("/api/admin/**").hasRole("ADMIN")
                        .requestMatchers(HttpMethod.POST, "/api/users", "/api/users/login", "/api/users/login/google", "/api/users/login/naver", "/api/users/login/kakao", "/api/users/login/social/link",
                                "/api/users/email-verifications", "/api/users/email-verifications/confirm").permitAll()
                        .requestMatchers("/api/my/**", "/api/users/me", "/api/users/me/**", "/api/users/{userId}/**").authenticated()
                        .anyRequest().permitAll())
                .build();
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }
}
