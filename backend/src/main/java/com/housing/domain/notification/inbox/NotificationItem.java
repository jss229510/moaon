/** 화면에 보여줄 알림 한 건입니다. */
package com.housing.domain.notification.inbox;

/**
 * id는 같은 대상이라도 단계(7일 전·하루 전·당일)가 바뀌면 달라져, 읽은 알림도 다음 단계에서 다시 알려줍니다.
 * type은 schedule·policy·document 중 하나이고, policyId는 정책 알림에만 있습니다.
 */
public record NotificationItem(String id, String type, String title, String message, String policyId, boolean read) {
    NotificationItem asRead() {
        return new NotificationItem(id, type, title, message, policyId, true);
    }
}
