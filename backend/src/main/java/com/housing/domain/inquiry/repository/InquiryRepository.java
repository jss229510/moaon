/** 문의 데이터를 조회하고 저장합니다. */
package com.housing.domain.inquiry.repository;
import com.housing.domain.inquiry.entity.InquiryEntity;
import java.util.List;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
public interface InquiryRepository extends JpaRepository<InquiryEntity, Long> {
    List<InquiryEntity> findAllByUserIdOrderByCreatedAtDesc(Long userId);
    Page<InquiryEntity> findAllByStatusOrderByCreatedAtDescIdDesc(String status, Pageable pageable);
    boolean existsByUserIdAndClientInquiryId(Long userId, String clientInquiryId);
}
