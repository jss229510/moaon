/** 정책 목록 비즈니스 로직을 처리합니다. */
package com.housing.domain.policy.service;

import com.housing.domain.policy.dto.PolicyLibraryResponse;
import com.housing.domain.policy.dto.PolicyLibraryResponse.Item;
import com.housing.domain.policy.dto.PolicyLibraryResponse.Source;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.function.Function;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

@Service
public class PolicyLibraryService {
        private final JdbcTemplate jdbcTemplate;
        private final PolicySyncService policySyncService;
        private final ObjectMapper mapper;

        public PolicyLibraryService(
                        ObjectMapper mapper,
                        JdbcTemplate jdbcTemplate,
                        PolicySyncService policySyncService) {
                this.mapper = mapper;
                this.jdbcTemplate = jdbcTemplate;
                this.policySyncService = policySyncService;
        }

        public PolicyLibraryResponse getLibrary() {

                policySyncService.refreshIfNeeded();

                Snapshot youth = loadFromDb(
                                "youth",
                                "온통청년",
                                PolicyLibraryMapper::youth);

                Snapshot lh = loadFromDb(
                                "lh",
                                "LH청약플러스",
                                PolicyLibraryMapper::lh);

                List<Item> items = new ArrayList<>(youth.items());
                items.addAll(lh.items());

                return new PolicyLibraryResponse(
                                List.copyOf(items),
                                List.of(youth.source(), lh.source()));
        }

        private Snapshot loadFromDb(
                        String sourceCode,
                        String sourceName,
                        Function<JsonNode, Item> converter) {
                String runStatus = jdbcTemplate.queryForObject("""
                                SELECT COALESCE(
                                    (
                                        SELECT status
                                        FROM public.policy_sync_runs
                                        WHERE source_code = ?
                                          AND sync_date =
                                              (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Seoul')::date
                                    ),
                                    'UNKNOWN'
                                )
                                """, String.class, sourceCode);

                List<Item> items = jdbcTemplate.query("""
                                SELECT CASE
                                    WHEN source_code = 'lh' AND extracted_requirements IS NOT NULL
                                    THEN raw_payload || jsonb_build_object(
                                        'extracted_requirements', extracted_requirements
                                    )
                                    ELSE raw_payload
                                END::text AS payload
                                FROM public.housing_policies
                                WHERE source_code = ?
                                  AND raw_payload IS NOT NULL
                                """,
                                (rs, rowNum) -> {
                                        JsonNode json = mapper.readTree(rs.getString(1));
                                        return converter.apply(json);
                                },
                                sourceCode);

                Timestamp lastUpdated = jdbcTemplate.queryForObject("""
                                SELECT MAX(updated_at)
                                FROM public.housing_policies
                                WHERE source_code = ?
                                  AND raw_payload IS NOT NULL
                                """, Timestamp.class, sourceCode);

                String status = switch (runStatus) {
                        case "RUNNING" -> "SYNCING";
                        case "FAILED" -> items.isEmpty() ? "ERROR" : "PARTIAL";
                        default -> items.isEmpty() ? "ERROR" : "CONNECTED";
                };

                Source source = new Source(
                                sourceCode,
                                sourceName,
                                status,
                                "DB에 저장된 정책 자료",
                                lastUpdated == null ? null : lastUpdated.toInstant(),
                                items.size(),
                                false);

                return new Snapshot(items, source);
        }

        private record Snapshot(List<Item> items, Source source) {
        }
}