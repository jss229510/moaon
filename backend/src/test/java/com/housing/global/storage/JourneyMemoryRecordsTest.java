package com.housing.global.storage;

import com.housing.domain.user.entity.UserEntity;
import com.housing.domain.user.repository.UserRepository;
import com.housing.global.auth.LocalAuthService;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class JourneyMemoryRecordsTest {
    @Mock private LocalStateStore legacy;
    @Mock private LocalAuthService auth;
    @Mock private UserRepository users;
    @Mock private UserStateRepository states;
    @Mock private CatalogStateSyncService catalog;
    @Spy private ObjectMapper mapper = new ObjectMapper();
    @InjectMocks private LocalStateController controller;

    private UserEntity user() {
        when(auth.requireUser("test")).thenReturn(new LocalAuthService.AuthenticatedUser("sample", "sample@example.test", "Sample", "test"));
        var user = mock(UserEntity.class);
        when(users.findByLoginId("sample")).thenReturn(Optional.of(user));
        when(user.getId()).thenReturn(42L);
        return user;
    }

    @Test void legacyOnlyIsNotProofOfCompletion() {
        user();
        assertTrue(controller.memoryRecords("Bearer test").get("homes").isEmpty());
        verifyNoInteractions(legacy);
    }

    @Test void onlySelectedHomeWithMatchingItemCanConfirmTheTask() {
        user();
        String journey = """
            {"regions":{"A":{"selectedId":"x","homeTaskReceipts":{"task":"removed"},
            "homes":[{"id":"x","title":"X","deposit":100,"rent":5,"private":"ignored"},{"id":"old","title":"Old"}]}}}
            """;
        when(states.find(42L, "journey")).thenReturn(Optional.of(journey));
        var homes = controller.memoryRecords("Bearer test").get("homes");
        assertEquals(1, homes.size());
        assertTrue(homes.get(0).get("receiptIds").isEmpty());
        assertFalse(homes.get(0).has("private"));
        when(states.find(42L, "journey")).thenReturn(Optional.of(journey.replace("\"task\":\"removed\"", "\"task\":\"x\"")));
        assertEquals("task", controller.memoryRecords("Bearer test").get("homes").get(0).get("receiptIds").get(0).asString());
        verifyNoInteractions(legacy);
    }

    @Test void appendPreservesBookmarksAndIsIdempotent() {
        var user = user();
        when(users.lockByLoginId("sample")).thenReturn(Optional.of(user));
        when(states.find(42L, "savedPolicies")).thenReturn(Optional.of("[\"p1\",\"p2\"]"));
        var merged = controller.appendSavedPolicies("Bearer test", mapper.readTree("[\"p2\",\"p3\"]"));
        assertEquals(mapper.readTree("[\"p1\",\"p2\",\"p3\"]"), merged);
        verify(states).save(42L, "savedPolicies", merged.toString());
        verify(catalog).syncSavedPolicies(42L, merged);
    }
}
