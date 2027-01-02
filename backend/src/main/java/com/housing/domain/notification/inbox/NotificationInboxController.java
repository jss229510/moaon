/** 상단 종 아이콘의 알림 목록 조회와 읽음 처리 요청을 받습니다. */
package com.housing.domain.notification.inbox;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.security.Principal;
import java.util.List;
import java.util.Set;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** notification.controller 패키지는 YouthHousingApplication에서 등록 제외되므로 여기에 둡니다. */
@RestController
@RequestMapping("/api/my/notifications")
@RequiredArgsConstructor
public class NotificationInboxController {
    private final NotificationInboxService inbox;

    public record ReadRequest(@NotNull @Size(max = 200) Set<String> ids) {}

    public record Inbox(List<NotificationItem> items) {}

    @GetMapping
    public ResponseEntity<Inbox> list(Principal principal) {
        if (principal == null) return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        return respond(inbox.list(principal.getName()));
    }

    @PostMapping("/read")
    public ResponseEntity<Inbox> read(@Valid @RequestBody ReadRequest request, Principal principal) {
        if (principal == null) return ResponseEntity.status(HttpStatus.UNAUTHORIZED).build();
        return respond(inbox.markRead(principal.getName(), request.ids()));
    }

    private static ResponseEntity<Inbox> respond(List<NotificationItem> items) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(new Inbox(items));
    }
}
