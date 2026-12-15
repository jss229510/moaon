package com.housing.domain.document.dto;

/** 확인이 필요한 내용과 그 근거가 되는 문서 원문. */
public record WarningDto(String message, String evidence) {}
