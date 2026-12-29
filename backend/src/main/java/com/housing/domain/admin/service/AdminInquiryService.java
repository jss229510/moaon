package com.housing.domain.admin.service;

import com.housing.domain.inquiry.dto.InquiryResponse;
import com.housing.domain.inquiry.repository.InquiryRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class AdminInquiryService {
    private static final int MAX_PAGE_SIZE = 100;

    private final InquiryRepository inquiryRepository;

    public Page<InquiryResponse> getInquiries(String status, int page, int size) {
        if (!"RECEIVED".equals(status) && !"ANSWERED".equals(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "문의 상태는 RECEIVED 또는 ANSWERED여야 합니다.");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "페이지 크기는 1~" + MAX_PAGE_SIZE + " 사이여야 합니다.");
        }
        if (page < 0 || (long) page * size > Integer.MAX_VALUE) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "페이지 번호가 조회 가능한 범위를 벗어났습니다.");
        }

        return inquiryRepository.findAllByStatusOrderByCreatedAtDescIdDesc(status, PageRequest.of(page, size))
                .map(InquiryResponse::from);
    }
}
