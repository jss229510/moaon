// 마이페이지가 준비되는 동안 실제 화면과 같은 틀(사이드바 + 카드)을 회색 막대로 보여 줍니다.
import React from "react";
import "./MyPageSkeleton.css";

const menuWidths = ["58%", "72%", "64%", "80%", "56%", "68%", "60%"];

export default function MyPageSkeleton() {
  return (
    <div className="mypage-skeleton" role="status">
      <span className="mypage-skeleton-label">마이페이지를 불러오고 있어요.</span>
      <div className="mypage-skeleton-side" aria-hidden="true">
        <div className="mypage-skeleton-brand">
          <i className="avatar" />
          <div><i className="line" /><i className="line short" /></div>
        </div>
        <div className="mypage-skeleton-menu">
          {menuWidths.map((width) => <i key={width} style={{ width }} />)}
        </div>
      </div>
      <div className="mypage-skeleton-content" aria-hidden="true">
        <i className="title" />
        <i className="subtitle" />
        <div className="mypage-skeleton-cards"><i /><i /><i /></div>
        <i className="panel" />
        <i className="panel tall" />
      </div>
    </div>
  );
}
