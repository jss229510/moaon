package com.housing.domain.admin.controller;

import com.housing.domain.admin.service.AdminInquiryService;
import com.housing.domain.inquiry.dto.InquiryResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.data.web.PagedModel;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/admin/inquiries")
@RequiredArgsConstructor
public class AdminInquiryController {
    private final AdminInquiryService adminInquiryService;

    @GetMapping
    public PagedModel<InquiryResponse> getInquiries(
            @RequestParam("status") String status,
            @RequestParam(name = "page", defaultValue = "0") int page,
            @RequestParam(name = "size", defaultValue = "20") int size) {
        return new PagedModel<>(adminInquiryService.getInquiries(status, page, size));
    }
}
