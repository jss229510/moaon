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
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class FavoriteRegionMemoStateTest {
    private static final String KEY = "favoriteRegionMemos";
    @Mock private LocalStateStore legacy;
    @Mock private LocalAuthService auth;
    @Mock private UserRepository users;
    @Mock private UserStateRepository states;
    @Spy private ObjectMapper mapper = new ObjectMapper();
    @InjectMocks private LocalStateController controller;

    private void authenticate() {
        when(auth.requireUser("fixture")).thenReturn(
                new LocalAuthService.AuthenticatedUser("sample", "sample@example.test", "Sample", "fixture"));
    }

    @Test
    void storesAndReadsMemosUnderTheAuthenticatedUser() {
        authenticate();
        var user = mock(UserEntity.class);
        when(user.getId()).thenReturn(42L);
        when(users.findByLoginId("sample")).thenReturn(Optional.of(user));
        var memo = mapper.createObjectNode().put("Sample district", "a".repeat(80));
        assertEquals(memo, controller.save("Bearer fixture", KEY, memo).getBody());
        verify(states).save(42L, KEY, memo.toString());
        when(states.find(42L, KEY)).thenReturn(Optional.of(memo.toString()));
        assertEquals(memo, controller.get("Bearer fixture", KEY));
    }

    @Test
    void rejectsInvalidMemosBeforeWriting() {
        authenticate();
        for (var invalid : java.util.List.of(mapper.createArrayNode(), mapper.createObjectNode().put(" ", "memo"),
                mapper.createObjectNode().put("district", 12), mapper.createObjectNode().put("district", "a".repeat(81)))) {
            var error = assertThrows(ResponseStatusException.class, () -> controller.save("Bearer fixture", KEY, invalid));
            assertEquals(HttpStatus.BAD_REQUEST, error.getStatusCode());
        }
        verifyNoInteractions(states);
    }

    @Test
    void rejectsMissingSessionBeforeReadingOrWriting() {
        assertEquals(HttpStatus.UNAUTHORIZED, assertThrows(ResponseStatusException.class,
                () -> controller.get(null, KEY)).getStatusCode());
        assertEquals(HttpStatus.UNAUTHORIZED, assertThrows(ResponseStatusException.class,
                () -> controller.save(null, KEY, mapper.createObjectNode())).getStatusCode());
        verifyNoInteractions(states);
    }
}
