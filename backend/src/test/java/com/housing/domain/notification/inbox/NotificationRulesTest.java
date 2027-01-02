package com.housing.domain.notification.inbox;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import com.housing.domain.notification.inbox.NotificationRules.FinishedDocument;
import com.housing.domain.policy.dto.PolicyLibraryResponse;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

class NotificationRulesTest {
    private static final LocalDate TODAY = LocalDate.parse("2027-01-03");
    private static final Instant NOW = Instant.parse("2027-01-03T03:00:00Z");
    private final ObjectMapper json = new ObjectMapper();

    private List<NotificationItem> collect(String journey, List<PolicyLibraryResponse.Item> policies,
            List<FinishedDocument> documents, String settings) {
        return NotificationRules.collect(json.readTree(journey), policies, documents, json.readTree(settings), TODAY, NOW);
    }

    private List<NotificationItem> schedule(String fields) {
        return collect("{\"schedules\":[{" + fields + "}]}", List.of(), List.of(), "{}");
    }

    private static PolicyLibraryResponse.Item policy(String id, String period, String status) {
        return new PolicyLibraryResponse.Item(id, "청년 월세 지원", "기관", "youth", "월세", "전국", "", "", "", "", "",
                period, status, "", "", "", "");
    }

    @Test
    void schedulesAreAnnouncedFromSevenDaysBeforeUntilTheDay() {
        String fields = "\"id\":\"a\",\"title\":\"견적\",\"time\":\"14:00\",\"date\":";
        assertTrue(schedule(fields + "\"2027-01-11\"").isEmpty());
        assertEquals("7일 남았어요 · 1월 10일 (일) 14:00", schedule(fields + "\"2027-01-10\"").get(0).message());
        assertEquals("2일 남았어요 · 1월 5일 (화) 14:00", schedule(fields + "\"2027-01-05\"").get(0).message());
        assertEquals("내일이에요 · 1월 4일 (월) 14:00", schedule(fields + "\"2027-01-04\"").get(0).message());
        assertEquals("오늘이에요 · 1월 3일 (일) 14:00", schedule(fields + "\"2027-01-03\"").get(0).message());
        assertTrue(schedule(fields + "\"2027-01-02\"").isEmpty());
    }

    @Test
    void idChangesOnlyWhenTheStageOrDateChanges() {
        var week = NotificationRules.collect(json.readTree("{\"schedules\":[{\"id\":\"a\",\"title\":\"견적\",\"date\":\"2027-01-08\"}]}"),
                List.of(), List.of(), json.readTree("{}"), LocalDate.parse("2027-01-04"), NOW).get(0);
        assertEquals("schedule:a:2027-01-08:week", week.id());
        assertEquals("schedule:a:2027-01-08:week", schedule("\"id\":\"a\",\"title\":\"견적\",\"date\":\"2027-01-08\"").get(0).id());
        assertEquals("schedule:a:2027-01-04:tomorrow", schedule("\"id\":\"a\",\"title\":\"견적\",\"date\":\"2027-01-04\"").get(0).id());
    }

    @Test
    void brokenSchedulesAreSkipped() {
        for (String fields : List.of("\"title\":\"견적\",\"date\":\"2027-01-04\"", "\"id\":\"a\",\"date\":\"2027-01-04\"",
                "\"id\":\"a\",\"title\":\"견적\",\"date\":\"2027-02-30\"", "\"id\":\"a\",\"title\":\"견적\",\"date\":null")) {
            assertTrue(schedule(fields).isEmpty(), fields);
        }
        assertTrue(collect("{}", List.of(), List.of(), "{}").isEmpty());
        assertTrue(collect("{\"schedules\":null,\"dates\":null}", List.of(), List.of(), "{}").isEmpty());
    }

    @Test
    void moveDateIsAnnouncedOnceEvenWhenStoredTwice() {
        String dates = "\"dates\":{\"move\":\"2027-01-04\"}";
        var both = collect("{\"schedules\":[{\"id\":\"m\",\"kind\":\"move\",\"title\":\"입주 예정일\",\"date\":\"2027-01-04\"}]," + dates + "}",
                List.of(), List.of(), "{}");
        assertEquals(List.of("schedule:m:2027-01-04:tomorrow"), both.stream().map(NotificationItem::id).toList());
        assertEquals("입주 예정일", collect("{" + dates + "}", List.of(), List.of(), "{}").get(0).title());
    }

    @Test
    void policyUsesNearestUpcomingDeadlineAndSkipsClosedOnes() {
        var found = collect("{}", List.of(policy("youth-1", "1순위\n2026.12.01 ~ 2026.12.31\n2순위\n2027.01.02 ~ 2027.01.06", "공고 확인"),
                policy("youth-2", "20261201 ~ 20270104", "마감"), policy("youth-3", "상시", "상시")), List.of(), "{}");
        assertEquals(1, found.size());
        assertEquals("youth-1", found.get(0).policyId());
        assertEquals("청년 월세 지원 신청 마감", found.get(0).title());
        assertEquals("3일 남았어요 · 1월 6일 (수)", found.get(0).message());
    }

    @Test
    void policyDeadlineOnCalendarIsNotAnnouncedTwice() {
        String journey = "{\"schedules\":[{\"id\":\"policy-deadline:youth-1:2027-01-06\",\"title\":\"청년 월세 지원 신청 마감\",\"date\":\"2027-01-06\"}]}";
        var policies = List.of(policy("youth-1", "20261201 ~ 20270106", "접수중"));
        assertEquals(List.of("schedule"), collect(journey, policies, List.of(), "{}").stream().map(NotificationItem::type).toList());
        // 일정 알림을 꺼 두었다면 정책 알림은 그대로 나와야 합니다.
        assertEquals(List.of("policy"), collect(journey, policies, List.of(), "{\"types\":{\"schedule\":false}}").stream()
                .map(NotificationItem::type).toList());
    }

    @Test
    void readsOnlyClearDeadlines() {
        assertEquals(List.of(LocalDate.parse("2027-01-06")), NotificationRules.deadlines("20261201 ~ 20270106"));
        assertEquals(List.of(LocalDate.parse("2027-01-06")), NotificationRules.deadlines("2027-1-6 까지"));
        for (String period : List.of("", "상시", "2027.01.06 ~ 2026.12.01", "2027년 1월 중", "20270106", "20261301 ~ 20270106")) {
            assertTrue(NotificationRules.deadlines(period).isEmpty(), period);
        }
        assertTrue(NotificationRules.deadlines(null).isEmpty());
    }

    @Test
    void finishedDocumentsAreAnnouncedForAWeekAfterDatedItems() {
        var documents = List.of(new FinishedDocument("new.pdf", "임대차계약서_a.pdf", NOW.minusSeconds(60)),
                new FinishedDocument("old.pdf", "임대차계약서_b.pdf", NOW.minusSeconds(8 * 86400)));
        var found = collect("{\"dates\":{\"move\":\"2027-01-10\"}}", List.of(), documents, "{}");
        assertEquals(List.of("schedule", "document"), found.stream().map(NotificationItem::type).toList());
        assertEquals("임대차계약서_a.pdf", found.get(found.size() - 1).message());
    }

    @Test
    void sortsByNearestDateThenTime() {
        var found = collect("""
                {"schedules":[{"id":"late","title":"나중","date":"2027-01-09"},
                {"id":"pm","title":"오후","date":"2027-01-04","time":"15:00"},
                {"id":"am","title":"오전","date":"2027-01-04","time":"09:00"}]}""", List.of(), List.of(), "{}");
        assertEquals(List.of("오전", "오후", "나중"), found.stream().map(NotificationItem::title).toList());
    }

    @Test
    void disabledTypesAreNotAnnounced() {
        String journey = "{\"dates\":{\"move\":\"2027-01-04\"}}";
        var policies = List.of(policy("youth-1", "20261201 ~ 20270106", "접수중"));
        var documents = List.of(new FinishedDocument("a.pdf", "a", NOW));
        assertEquals(3, collect(journey, policies, documents, "{}").size());
        assertTrue(collect(journey, policies, documents,
                "{\"types\":{\"schedule\":false,\"policy\":false,\"document\":false}}").isEmpty());
        assertFalse(NotificationRules.enabled(json.readTree("{\"types\":{\"policy\":false}}"), "policy"));
    }
}
