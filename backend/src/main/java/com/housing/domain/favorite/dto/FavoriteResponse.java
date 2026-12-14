/** 관심 응답 데이터를 전달합니다. */
package com.housing.domain.favorite.dto;

import java.time.OffsetDateTime;

public record FavoriteResponse(Long favoriteId, Long regionId, String regionName, OffsetDateTime createdAt) {
}
