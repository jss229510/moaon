/** 주거 정책 데이터를 조회하고 저장합니다. */
package com.housing.domain.policy.repository;

import com.housing.domain.policy.entity.HousingPolicyEntity;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface HousingPolicyRepository extends JpaRepository<HousingPolicyEntity, Long> {
    List<HousingPolicyEntity> findAllByStatusOrderByEndDateAsc(String status);
    List<HousingPolicyEntity> findAllByExternalPolicyId(String externalPolicyId);

    interface BookmarkTitle {
        String getBookmarkId();
        String getTitle();
    }

    // 마이페이지가 사용하는 공개 공고 ID로 저장된 제목만 읽는다. 정책 수집은 실행하지 않는다.
    @Query(value = """
            select bookmark_id as "bookmarkId", title from (
                select case source_code
                    when 'youth' then 'youth-' || external_policy_id
                    when 'lh' then 'lh-' || external_policy_id || '-' || coalesce(raw_payload->>'AIS_TP_CD', '') || '-' || trim(raw_payload->>'PAN_NM')
                    else external_policy_id end as bookmark_id, title
                from housing_policies
            ) saved where bookmark_id in (:ids)
            """, nativeQuery = true)
    List<BookmarkTitle> bookmarkTitles(@Param("ids") List<String> ids);

    interface BookmarkPayload {
        String getSourceCode();
        String getPayload();
    }

    // 관심 정책의 신청 마감일을 알리기 위해 저장된 공고 원본만 읽는다. 정책 수집은 실행하지 않는다.
    @Query(value = """
            select source_code as "sourceCode", cast(raw_payload as text) as payload from (
                select source_code, raw_payload, case source_code
                    when 'youth' then 'youth-' || external_policy_id
                    else 'lh-' || external_policy_id || '-' || coalesce(raw_payload->>'AIS_TP_CD', '') || '-' || trim(raw_payload->>'PAN_NM')
                    end as bookmark_id
                from housing_policies
                where source_code in ('youth', 'lh') and raw_payload is not null
            ) saved where bookmark_id in (:ids)
            """, nativeQuery = true)
    List<BookmarkPayload> bookmarkPayloads(@Param("ids") List<String> ids);
}
