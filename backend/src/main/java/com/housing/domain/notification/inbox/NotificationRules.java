/** 저장된 일정·관심 정책·서류에서 지금 알려줄 내용을 고르는 규칙입니다. DB나 시계에 접근하지 않습니다. */
package com.housing.domain.notification.inbox;

import com.housing.domain.policy.dto.PolicyLibraryResponse;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.DateTimeException;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import tools.jackson.databind.JsonNode;

final class NotificationRules {
    private static final int DAYS_AHEAD = 7;
    private static final Duration DOCUMENT_WINDOW = Duration.ofDays(7);
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("M월 d일 (E)", Locale.KOREAN);
    private static final Pattern RANGE = Pattern.compile("^([\\d./-]+)\\s*[~∼～]\\s*([\\d./-]+)$");
    private static final Pattern UNTIL = Pattern.compile("^([\\d./-]+)\\s*까지$");
    private static final Pattern DATE = Pattern.compile("^(\\d{4})(?:(\\d{2})(\\d{2})|[./-](\\d{1,2})[./-](\\d{1,2}))$");

    /** 분석이 끝난 서류. finishedAt은 분석이 끝난 시각입니다. */
    record FinishedDocument(String fileId, String name, Instant finishedAt) {}

    private record Due(long daysLeft, String time, NotificationItem item) {}

    private NotificationRules() {}

    /** 설정을 저장한 적이 없으면 켜진 것으로 봅니다. */
    static boolean enabled(JsonNode settings, String type) {
        return settings.path("types").path(type).asBoolean(true);
    }

    static List<NotificationItem> collect(JsonNode journey, Collection<PolicyLibraryResponse.Item> savedPolicies,
            Collection<FinishedDocument> documents, JsonNode settings, LocalDate today, Instant now) {
        List<Due> dues = new ArrayList<>();
        Set<String> onCalendar = new HashSet<>();
        if (enabled(settings, "schedule")) {
            boolean moveOnCalendar = false;
            for (JsonNode schedule : journey.path("schedules")) {
                String id = schedule.path("id").asString("");
                String title = schedule.path("title").asString("").strip();
                boolean move = "move".equals(schedule.path("kind").asString(""));
                moveOnCalendar |= move;
                var date = date(schedule.path("date").asString(""));
                if (id.isBlank() || title.isBlank() || date.isEmpty()) continue;
                onCalendar.add(id);
                due("schedule", id, title, date.get(), schedule.path("time").asString(""), null, today).ifPresent(dues::add);
            }
            // 일정표가 생기기 전에 저장한 입주 예정일은 일정 목록에 없을 수 있습니다.
            if (!moveOnCalendar) {
                date(journey.path("dates").path("move").asString(""))
                        .flatMap(date -> due("schedule", "move", "입주 예정일", date, "", null, today)).ifPresent(dues::add);
            }
        }
        if (enabled(settings, "policy")) {
            for (var policy : savedPolicies) {
                if ("마감".equals(policy.status())) continue;
                deadlines(policy.period()).stream().filter(date -> !date.isBefore(today)).findFirst()
                        // 마감일을 일정표에 담았다면 일정 알림으로 이미 알려줍니다. 화면의 일정 ID 규칙과 같습니다.
                        .filter(date -> !onCalendar.contains("policy-deadline:" + policy.id() + ":" + date))
                        .flatMap(date -> due("policy", policy.id(), policy.title().strip() + " 신청 마감", date, "", policy.id(), today))
                        .ifPresent(dues::add);
            }
        }
        dues.sort(Comparator.comparingLong(Due::daysLeft).thenComparing(Due::time));

        Stream<NotificationItem> finished = !enabled(settings, "document") ? Stream.empty() : documents.stream()
                .filter(file -> !file.finishedAt().isBefore(now.minus(DOCUMENT_WINDOW)))
                .sorted(Comparator.comparing(FinishedDocument::finishedAt).reversed())
                .map(file -> new NotificationItem("document:" + file.fileId() + ":" + file.finishedAt().toEpochMilli(),
                        "document", "계약서 요약이 준비됐어요", file.name(), null, false));
        return Stream.concat(dues.stream().map(Due::item), finished).toList();
    }

    private static Optional<Due> due(String type, String key, String title, LocalDate date, String time, String policyId,
            LocalDate today) {
        long left = ChronoUnit.DAYS.between(today, date);
        if (left < 0 || left > DAYS_AHEAD) return Optional.empty();
        String stage = left == 0 ? "today" : left == 1 ? "tomorrow" : "week";
        String when = left == 0 ? "오늘이에요" : left == 1 ? "내일이에요" : left + "일 남았어요";
        String message = when + " · " + DAY.format(date) + (time.isBlank() ? "" : " " + time);
        return Optional.of(new Due(left, time, new NotificationItem(
                type + ":" + key + ":" + date + ":" + stage, type, title, message, policyId, false)));
    }

    /** 신청 마감일이 분명한 날짜만 이른 순으로 돌려줍니다. 화면의 policyDeadlines와 같은 규칙입니다. */
    static List<LocalDate> deadlines(String period) {
        if (period == null) return List.of();
        return Pattern.compile("\\r?\\n|[,;]").splitAsStream(period.strip()).map(String::strip)
                .flatMap(line -> deadline(line).stream()).distinct().sorted().toList();
    }

    private static Optional<LocalDate> deadline(String line) {
        Matcher range = RANGE.matcher(line);
        if (range.matches()) {
            var start = date(range.group(1));
            return date(range.group(2)).filter(end -> start.isPresent() && !start.get().isAfter(end));
        }
        Matcher until = UNTIL.matcher(line);
        return until.matches() ? date(until.group(1)) : Optional.empty();
    }

    private static Optional<LocalDate> date(String value) {
        Matcher parts = DATE.matcher(value);
        if (!parts.matches()) return Optional.empty();
        boolean compact = parts.group(2) != null;
        try {
            return Optional.of(LocalDate.of(Integer.parseInt(parts.group(1)),
                    Integer.parseInt(parts.group(compact ? 2 : 4)), Integer.parseInt(parts.group(compact ? 3 : 5))));
        } catch (DateTimeException invalid) {
            return Optional.empty();
        }
    }
}
