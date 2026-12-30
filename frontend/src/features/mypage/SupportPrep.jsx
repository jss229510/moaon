// "이사 일정·현황"의 지역 주거지원 카드 안에 넣는 지원 정책 신청 준비와 지역 변경 안내입니다.
import React from "react";
import "./SupportPrep.css";

const policies = [
  ["청년 월세 지원", "서류 확인 전"],
  ["LH·SH 청약", "공고 확인 필요"],
  ["지역 청년 이사 지원", "지역별 상이"],
];

export default function SupportPrep({ currentResidence, desiredArea }) {
  return (
    <div className="support-prep">
      <h3>지원 정책 신청 준비</h3>
      <ul>
        {policies.map(([name, status]) => <li key={name}><b>{name}</b><span>{status}</span></li>)}
      </ul>
      <h3>지역 변경 안내</h3>
      <p>
        {currentResidence}에서 {desiredArea}로 이사 준비 중이에요. 전입신고와 지역 정책 항목은 이사 지역에 따라 자동으로 달라질 수 있어요.
      </p>
    </div>
  );
}
