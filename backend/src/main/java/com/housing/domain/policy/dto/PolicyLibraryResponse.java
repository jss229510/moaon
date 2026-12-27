/** 정책 목록 응답 데이터를 전달합니다. */
package com.housing.domain.policy.dto;

import java.time.Instant;
import java.util.List;

import tools.jackson.databind.JsonNode;

public record PolicyLibraryResponse(List<Item> items, List<Source> sources) {
    public record Item(
            String id, String title, String organization, String source, String category,
            String region, String description, String eligibility, String benefit,
            String applicationMethod, String documents, String period, String status,
            String publishedAt, String updatedAt, String originalUrl, String attachments,
            List<ApplicantSummary> applicantSummaries,
            JsonNode lhDisplay) {
        public Item {
            applicantSummaries = applicantSummaries == null
                    ? List.of()
                    : List.copyOf(applicantSummaries);
        }

        public Item(
                String id, String title, String organization, String source, String category,
                String region, String description, String eligibility, String benefit,
                String applicationMethod, String documents, String period, String status,
                String publishedAt, String updatedAt, String originalUrl, String attachments) {
            this(id, title, organization, source, category, region, description,
                    eligibility, benefit, applicationMethod, documents, period, status,
                    publishedAt, updatedAt, originalUrl, attachments, List.of(), null);
        }
    }

    public record ApplicantSummary(
            String applicantGroup,
            String eligibilitySummary,
            String documentsSummary) {
    }

    public record Source(String id, String name, String status, String message, Instant fetchedAt,
            int count, boolean truncated) {
    }
}
