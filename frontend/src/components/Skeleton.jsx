// 내용을 불러오는 동안, 곧 들어올 내용과 같은 모양의 회색 막대를 보여 주는 공용 스켈레톤입니다.
import React from "react";
import "./Skeleton.css";

const times = (count, render) => Array.from({ length: count }, (_, index) => render(index));

// 네모 하나. 버튼·입력칸·아이콘처럼 크기가 정해진 자리에 씁니다.
export function Bar({ w = "100%", h = 14, r, strong = false, className = "", style }) {
  return <i className={`sk-bar${strong ? " sk-strong" : ""}${className ? ` ${className}` : ""}`}
    style={{ width: w, height: h, ...(r != null && { borderRadius: r }), ...style }} />;
}

// 흰 바탕에 테두리만 있는 버튼·입력칸. text는 안쪽 글자의 너비, soft는 테두리 없이 연하게 채운 칸입니다.
export function Box({ w = "100%", h = 40, r = 8, text, left = false, soft = false, className = "", style }) {
  return <span className={`sk-box${left ? " is-left" : ""}${soft ? " is-soft" : ""}${className ? ` ${className}` : ""}`}
    style={{ width: w, height: h, borderRadius: r, ...style }}>{text && <Bar w={text} h={11} r={6} />}</span>;
}

// 글자 한 줄. lh는 실제 글자의 줄 높이, fs는 글자 크기라서 줄 간격까지 실제 화면과 맞습니다.
export function Line({ w = "100%", lh = 21, fs = 13, mt, className = "", strong = false }) {
  return <span className={`sk-line${className ? ` ${className}` : ""}`} style={{ height: lh, marginTop: mt }}><Bar w={w} h={fs} r={6} strong={strong} /></span>;
}

export const PolicyRow = () => (
  <div className="sk-policy">
    <div>
      <span className="sk-inline"><Bar w={58} h={20} r={5} /><Bar w={52} h={11} /></span>
      <Line w="46%" lh={28} fs={16} mt={6} strong /><Line w="70%" lh={22} fs={12} mt={5} /><Line w={150} lh={20} fs={11} mt={9} />
    </div>
    <Bar w={52} h={12} className="sk-policy-region" />
    <span className="sk-policy-status"><Box w={52} h={26} r={6} text={32} /><Bar w={46} h={11} /></span>
    <Box w={33} h={35} text={11} className="sk-policy-mark" />
  </div>
);

const FileRow = () => (
  <div className="sk-file"><Bar w={32} h={38} /><div><Line w="60%" lh={20} fs={13} strong /><Line w="38%" lh={17} fs={11} /></div>
    <Box w={74} h={32} text={46} /><Box w={48} h={32} text={22} /></div>
);
export const ContractRowSkeleton = () => (
  <div className="sk-contract"><span className="sk-inline"><Bar w={34} h={34} r={9} /><div><Line w="min(220px, 100%)" lh={20} fs={13} strong /><Line w="min(140px, 70%)" lh={17} fs={11} /></div></span>
    <Bar w={74} h={24} r={999} className="sk-wide" /><Box w={112} h={36} r={11} text={62} className="sk-wide" /><Bar w={16} h={6} style={{ justifySelf: "center" }} /></div>
);
const facts = (count, className) => <div className={className}>{times(count, index => <div key={index}><Line w={64} lh={18} fs={11} /><Line w={96} lh={26} fs={16} mt={6} strong /></div>)}</div>;
export const FoundHome = () => (
  <div className="sk-found"><Line w="38%" lh={31} fs={19} strong /><Line w="78%" mt={10} /><Line w="46%" mt={10} />{facts(4, "sk-facts sk-ruled")}</div>
);
export const CompareHome = () => (
  <div className="sk-compare"><span className="sk-inline"><Bar w={16} h={16} r="50%" /><Bar w={72} h={13} /></span><Line w="34%" lh={30} fs={19} mt={14} strong /><Line w="80%" mt={8} />
    {facts(4, "sk-facts sk-ruled")}<span className="sk-inline sk-ruled"><Box w={78} h={38} text={46} /><Box w={104} h={38} text={70} /></span></div>
);

// 종류마다 실제 목록과 같은 틀을 씁니다. 화면의 클래스를 그대로 쓰는 항목은 그 화면의 카드·간격 스타일을 함께 받습니다.
const lists = {
  policy: count => <div>{times(count, index => <PolicyRow key={index} />)}</div>,
  file: count => <div>{times(count, index => <FileRow key={index} />)}</div>,
  contract: count => <div>{times(count, index => <ContractRowSkeleton key={index} />)}</div>,
  found: count => <div className="journey-found-list">{times(count, index => <FoundHome key={index} />)}</div>,
  compare: count => <div className="sk-stack">{times(count, index => <CompareHome key={index} />)}</div>,
  listing: count => <ul className="selected-facility-cards">{times(count, index => <li key={index}><div className="sk-listing">
    <Line w="58%" lh={20} fs={14} strong /><Line w="82%" lh={18} fs={12} mt={3} /><Line w="64%" lh={18} fs={12} mt={3} /></div></li>)}</ul>,
  direct: count => <div>{times(count, index => <div className="sk-direct" key={index}>
    <div><Line w="52%" lh={22} fs={15} strong /><Line w="74%" lh={19} fs={12} mt={3} /><Line w="58%" lh={19} fs={12} mt={3} /></div>
    <div><Line w={96} lh={22} fs={15} strong /><Line w={84} lh={19} fs={12} mt={3} /></div></div>)}</div>,
  market: count => <div className="sk-market">{times(count, index => <article className="market-card" key={index}>
    <Bar w={62} h={20} r={6} style={{ marginBottom: 10 }} /><span className="sk-inline sk-between"><Bar w="46%" h={15} strong /><Bar w={38} h={20} r={999} /></span>
    <Line w={120} lh={17} fs={11} mt={10} /><Line w={150} lh={32} fs={24} mt={4} strong /><Bar w={58} h={22} r={6} style={{ marginTop: 12 }} /><Line w={48} lh={16} fs={10} mt={6} />
    <Bar h={122} r={10} style={{ margin: "10px 0" }} /><Line w={64} lh={16} fs={11} /></article>)}</div>,
  // 마루: 추천 생활권 / 생활권 매물
  area: count => <ol className="mcf-areas">{times(count, index => <li className="mcf-area" key={index}>
    <header><Bar w={56} h={26} r={999} /><Bar w={96} h={20} strong /><small><Bar w={84} h={12} /></small></header>
    <div className="mcf-area-chips"><Bar w={96} h={16} /><Bar w={110} h={16} /><Bar w={80} h={16} /></div>
    <div className="mcf-area-foot"><Bar w="58%" h={13} /><Bar w={84} h={38} strong /></div></li>)}</ol>,
  areaListing: count => <ol className="mcf-listings">{times(count, index => <li className="mcf-listing" key={index}>
    <Bar h={84} r={10} /><div className="mcf-listing-body"><header><Bar w="52%" h={16} strong /><Bar w={58} h={20} r={999} /></header>
      <div className="mcf-facts"><Bar w={92} h={24} /><Bar w={74} h={24} /><Bar w={82} h={24} /></div><Bar w="86%" h={12} /></div><Bar w={18} h={18} r={4} /></li>)}</ol>,
  // 동네 비교표: 동네 | 생활환경 점수 막대 | 통근 | 시세
  candidate: count => <div>{times(count + 1, index => <div className="sk-candidate" key={index}>{index === 0
    ? times(4, cell => <Bar w={44} h={11} key={cell} />)
    : <><Bar w="80%" h={15} strong /><Bar w="90%" h={10} r={999} /><Bar w={36} h={13} /><Bar w="80%" h={13} /></>}</div>)}</div>,
  choice: count => <div className="sk-stack">{times(count, index => <div className="sk-choice" key={index}><Line w="36%" lh={20} fs={14} strong /><Line w="58%" lh={18} fs={12} mt={3} /></div>)}</div>,
  policyCard: count => <div>{times(count, index => <div className="jpa-policy" key={index}>
    <div className="jpa-policy-meta"><Bar w={64} h={12} /><Bar w={84} h={12} /></div>
    <div className="jpa-policy-title"><Bar w="42%" h={18} strong /><Bar w="26%" h={15} /></div>
    <Line w="96%" lh={24} /><Line w="70%" lh={24} /><span className="sk-inline sk-between" style={{ marginTop: 16 }}><Bar w={112} h={14} /><Bar w={96} h={36} /></span></div>)}</div>,
  conversation: count => <div>{times(count, index => <div className="sk-conversation" key={index}><Bar w={16} h={16} /><div><Line w={52} lh={17} fs={11} /><Line w="76%" lh={21} fs={14} mt={4} strong /></div></div>)}</div>,
  inquiry: count => <div>{times(count + 1, index => <div className="sk-inquiry" key={index}><Bar w={index ? 104 : 48} h={12} /><Bar w={index ? 62 : 28} h={12} /><Bar w={index ? "72%" : 52} h={12} /></div>)}</div>,
  fill: () => <Bar h="100%" r={0} />,
};

// label은 스크린리더에 읽어 줍니다. 오래 걸리는 작업은 showLabel로 화면에도 보여 줍니다.
export default function Skeleton({ label = "불러오고 있어요.", variant, count = 3, showLabel = false, className = "" }) {
  return (
    <div className={`sk${variant === "fill" ? " sk-fill" : ""}${className ? ` ${className}` : ""}`} role="status">
      <p className={showLabel ? "sk-note" : "sk-label"}>{label}</p>
      <div className="sk-body" aria-hidden="true">{lists[variant](count)}</div>
    </div>
  );
}

// 문장이나 표 칸 안에 들어가는 한 줄짜리 스켈레톤입니다.
export function SkeletonText({ width = "5em", label = "불러오는 중" }) {
  return (
    <span className="sk-text" style={{ width }}>
      <span className="sk-label">{label}</span>
      <span className="sk-bar" aria-hidden="true" />
    </span>
  );
}
