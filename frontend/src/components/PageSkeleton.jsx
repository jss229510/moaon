// 화면 코드나 저장한 정보를 기다리는 동안, 곧 열릴 화면과 같은 배치의 틀을 보여 줍니다.
// 숫자는 실제 화면에서 잰 크기입니다. 화면 배치를 바꾸면 여기 해당 화면도 함께 맞춰 주세요.
import React from "react";
import MyPageSkeleton from "./MyPageSkeleton";
import { Bar, Box, CompareHome, ContractRowSkeleton, FoundHome, Line, PolicyRow } from "./Skeleton";
import { wantsDirectListings } from "../features/journey/directListingCriteria";
import { pageLayout } from "../utils/pageLayout";
import "./PageSkeleton.css";

const times = (count, render) => Array.from({ length: count }, (_, index) => render(index));
// 둥근 선택 버튼 줄. active면 첫 버튼이 선택된 모양(진한 색)입니다.
const pills = (widths, h, active = false) => widths.map((w, index) => (active && index === 0
  ? <Bar key={index} w={w} h={h} r={999} strong /> : <Box key={index} w={w} h={h} r={999} text={w * 0.56} />));

// ── 공통 조각
// 페이지 제목 + 설명. children은 제목 아래 추가 줄입니다.
function Head({ w, sub, children }) {
  return <div className="pgsk-head"><div className="pgsk-h1"><Bar w={w} h={25} strong /></div>
    <Line w={sub} mt={8} /><Line w="24%" className="pgsk-narrow" />
    {children && <div className="pgsk-extra">{children}</div>}</div>;
}
const Field = ({ label = 56, h = 47, soft }) => <div className="pgsk-field"><Line w={label} lh={18} fs={12} /><Box h={h} r={9} text={68} left soft={soft} className={h > 80 ? "is-area" : ""} /></div>;
// 서류 단계 1~4와 전체 준비율
const DocStages = () => <div className="pgsk-stages"><div className="sk-between sk-inline"><Bar w={143} h={14} /><Bar w={87} h={16} /></div>
  <div>{times(4, index => <div key={index}><span><Bar w={27} h={27} r="50%" strong={index === 0} /><Bar w={52} h={13} /><Bar w={30} h={12} /></span><Bar h={5} r={3} /></div>)}</div></div>;
const UploadZone = () => <div className="pgsk-upload"><Bar w={42} h={42} r={10} /><Bar w={220} h={17} strong /><Bar w={180} h={12} /><Box w={224} h={34} text={112} left /><Bar w={86} h={38} strong /><Bar w={210} h={11} /></div>;

// ── 로그인·회원가입: 어두운 곡면 + 카드
function Auth({ signup }) {
  return <div className={`pgsk-auth${signup ? " is-signup" : ""}`}>
    <div className="pgsk-auth-copy sk-dark"><div><Bar w={signup ? 200 : 190} h={36} /><Line w={190} lh={27} fs={14} mt={16} className="pgsk-wide" /><Line w={150} lh={27} fs={14} className="pgsk-wide" /><span className="pgsk-auth-switch"><Bar w={74} h={12} /></span></div></div>
    <div className="pgsk-auth-wrap"><div className="pgsk-auth-card">
      <Line w={82} lh={26} fs={18} strong /><Line w={signup ? 96 : 78} lh={44} fs={25} mt={14} strong />
      {signup ? <><Field soft /><div className="pgsk-verify"><Field label={84} soft /><Box w={108} h={47} text={72} /><Box w={82} h={47} text={46} /></div>{times(4, index => <Field key={index} soft />)}<Line w={170} mt={14} /><Bar h={48} r={9} strong style={{ marginTop: 22 }} /></>
        : <><Field soft /><Field soft /><div className="sk-inline sk-between" style={{ minHeight: 23, marginTop: 15 }}><Bar w={200} h={12} /><Bar w={78} h={12} /></div>
          <Bar h={48} r={9} strong style={{ marginTop: 23 }} /><Line w={150} lh={21} fs={11} mt={18} className="is-center" />
          <div className="pgsk-socials">{[130, 66, 66, 70].map((w, index) => <Box key={index} h={45} text={w} />)}</div><Line w="82%" mt={13} /></>}
      <Line w={190} lh={23} mt={16} className="is-center" />
    </div></div>
  </div>;
}

// ── 기본 정보 입력: 상단 진행 바 + 질문 하나
const Onboarding = () => <div className="pgsk-onboarding">
  <div className="pgsk-onboarding-top"><Bar w={87} h={18} strong /><Bar w={96} h={13} /></div><div className="pgsk-progress"><Bar w="10%" h={4} r={0} strong /></div>
  <div className="pgsk-question"><Line w={54} lh={20} /><Line w={260} lh={38} fs={26} mt={8} strong /><Line w="80%" lh={24} fs={14} mt={12} />
    <div className="pgsk-birth"><Box h={56} r={10} text={48} /><Box h={56} r={10} text={30} /><Box h={56} r={10} text={26} /></div><Bar h={48} className="pgsk-next" strong /></div>
</div>;

// ── 홈: 왼쪽 문구 + 오른쪽 마루
const Landing = () => <div className="pgsk-landing">
  <div className="pgsk-landing-copy"><Bar w={103} h={34} /><Line w="82%" lh={64} fs={46} mt={14} strong /><Line w="92%" lh={64} fs={46} strong /><Line w={440} lh={26} fs={14} mt={30} /><Line w={320} lh={26} fs={14} /><Bar w={183} h={56} strong style={{ marginTop: 28 }} /></div>
  <div className="pgsk-landing-maru"><Bar w={230} h={290} r="48% 48% 40% 40%" /><div className="pgsk-card"><Bar w={32} h={32} /><div><Line w={130} lh={29} fs={17} strong /><Line lh={23} mt={6} /><Line w="80%" lh={23} /></div></div></div>
</div>;

// ── 이사 여정
const JourneyHome = () => <div className="pgsk-agent"><span className="sk-inline pgsk-agent-toggle"><Bar w={18} h={16} r={4} /><Bar w={54} h={13} /></span>
  <div><Bar className="pgsk-maru" r="46% 46% 38% 38%" /><div className="pgsk-agent-title"><Bar w={500} h={34} strong /></div><Line w={410} lh={25} fs={14} mt={8} className="is-center" />
    <div className="pgsk-ask"><Bar w={16} h={16} r="50%" /><Bar w={150} h={14} /><Bar w={44} h={44} r={12} strong /></div>
    <Line w={142} lh={25} fs={16} strong /><div className="pgsk-agent-cards">{times(3, index => <div key={index}><Bar w={35} h={35} r={10} /><div><Line w={118} lh={26} fs={17} strong /><Line w="72%" lh={21} fs={13} mt={6} /></div></div>)}</div></div></div>;

const Switcher = ({ active = 0 }) => <div className="pgsk-switcher"><div>{times(3, index => <div key={index} className={index === active ? "is-active" : ""}><Bar w={28} h={28} r={8} /><Bar w={92} h={14} strong={index === active} /><Bar w={16} h={12} className="pgsk-wide" /></div>)}</div></div>;
const Residence = () => <div className="pgsk-residence"><div><Line w={60} lh={19} fs={11} /><span className="sk-inline"><Line w={74} lh={28} fs={16} strong className="is-fit" /><Bar w={124} h={11} /></span></div>
  <div className="pgsk-residence-facts">{[92, 39].map(w => <div key={w}><Line w={w * 0.7} lh={19} fs={11} /><Line w={w} lh={24} fs={14} strong /></div>)}</div><Box w={93} h={40} text={58} /></div>;

const DirectSearch = () => <div className="pgsk-chat"><div className="pgsk-panel"><div className="pgsk-chat-top"><Bar w={42} h={46} r={12} /><div><Line w={64} lh={18} fs={11} /><Line w={150} lh={25} fs={17} strong /></div></div>
  <div className="pgsk-thread"><Box w={110} h={44} r={14} text={70} soft className="is-mine" /><Box w="82%" h={44} r={14} text="84%" left soft /><Box w="58%" h={44} r={14} text="80%" left soft /></div>
  <div className="pgsk-composer"><Box h={46} r={10} text={190} left /><Bar w={62} h={42} strong /></div></div>
  <div className="pgsk-panel pgsk-stage"><Line w={130} lh={30} fs={17} strong /><Bar className="pgsk-map" r={12} /><Box h={118} r={12} soft className="is-lines" text="60%" /><Box h={150} r={12} soft text="60%" /></div></div>;

// 마루 첫 인사: 문과 마루 + 인사 카드
const MaruWelcome = () => <div className="pgsk-welcome"><div className="pgsk-door"><span /><Bar r="46% 46% 38% 38%" /></div>
  <div className="pgsk-card"><Line w={30} lh={20} fs={11} /><Line w={320} lh={46} fs={32} mt={8} strong /><Line w="76%" mt={12} /><Line w="92%" mt={7} /><Bar w={134} h={32} strong style={{ marginTop: 18 }} /></div></div>;
const MaruChat = () => <div className="pgsk-chat"><div className="pgsk-panel"><div className="pgsk-chat-top"><Bar w={42} h={46} r={14} /><div><span className="sk-inline sk-between"><Line w={138} lh={25} fs={16} strong /><Bar w={72} h={12} /></span><Bar h={5} r={3} /></div></div>
  <div className="pgsk-thread"><div className="pgsk-bubble"><Line w="92%" lh={26} /><Line w="30%" lh={26} /></div><div className="pgsk-bubble is-short"><Line w="50%" lh={26} fs={16} strong /><Line w="96%" lh={26} /></div><Box w={500} h={46} r={12} text={230} left soft /></div>
  <div className="pgsk-composer is-round"><Bar w={180} h={14} /><Bar w={42} h={42} r="50%" strong /></div><div className="pgsk-restart"><Box w={85} h={32} r={999} text={52} /></div></div>
  <div className="pgsk-panel pgsk-stage"><Line w={101} lh={88} fs={16} strong className="pgsk-stage-title" /><Box className="pgsk-map" r={14} text={230} /><div className="pgsk-conditions"><Line w={180} lh={28} fs={16} strong /><Line w={204} lh={25} /><Line w={130} lh={34} fs={12} mt={12} /></div></div></div>;

const journeyViews = {
  1: () => <div className="pgsk-found"><div><Bar w={178} h={44} strong /></div><div><span><Line w={92} lh={20} fs={12} /><Line w={260} lh={36} fs={21} mt={6} strong /><Line w={210} lh={24} mt={14} /></span><Box w={132} h={44} text={92} /></div>
    <Line w={150} lh={69} fs={18} strong /><div className="pgsk-two"><FoundHome /><FoundHome /></div></div>,
  2: () => <div className="pgsk-explore"><div><div className="pgsk-explore-head"><Bar w={138} h={13} strong /><Bar w={72} h={11} /></div><div className="pgsk-explore-basis"><Bar w={150} h={12} /></div><div className="pgsk-explore-home"><CompareHome /></div></div><Bar h="100%" r={0} /></div>,
  3: () => <div className="pgsk-review"><DocStages /><div><div className="pgsk-original"><div className="sk-inline sk-between"><Bar w={88} h={14} strong /><Bar w={106} h={11} /></div><div><Bar w={250} h={17} /><Bar w={230} h={12} /><Box w={86} h={40} text={56} /></div></div>
    <div className="pgsk-review-side"><Line w={76} lh={30} fs={16} strong /><UploadZone /><Line w="92%" mt={14} /><Line w="40%" className="is-center" /><Line w={96} lh={30} fs={14} mt={22} strong /></div></div></div>,
  6: () => <div className="pgsk-policy-start"><Line w={172} lh={30} fs={18} strong /><Line w={60} lh={26} mt={8} /><Bar w={229} h={42} strong /></div>,
};
function Journey({ view }) {
  return <><Switcher active={{ 3: 2, 6: 1 }[view]} /><div className={`pgsk-journey is-view-${view}`}>
    {(view === 1 || view === 2) && <div className="pgsk-tabs">{[62, 78].map((w, index) => <span className={view === index + 1 ? "is-active" : ""} key={w}><Bar w={w} h={14} strong={view === index + 1} /></span>)}</div>}
    <Residence /><div className="pgsk-journey-body">{(journeyViews[view] ?? journeyViews[1])()}</div>
    <div className="pgsk-journey-foot"><Box w={121} h={44} text={72} />{view < 3 && <Box w={view === 1 ? 139 : 101} h={44} text={view === 1 ? 92 : 62} />}{view > 1 && <Bar w={view === 2 ? 220 : 200} h={44} strong className="is-end" />}</div>
    {view === 2 && <div className="pgsk-journey-links pgsk-wide">{[113, 83, 105].map(w => <Box key={w} w={w} h={42} text={w - 30} />)}</div>}
  </div></>;
}

// ── 매물 검색
const MapSearch = () => <><Head w={106} sub={350}><div className="sk-inline pgsk-wide-flex">{pills([91, 173, 116], 28)}</div></Head>
  <div className="pgsk-search"><Bar w={18} h={18} r="50%" /><Bar w={230} h={15} /><Bar w={89} h={46} strong className="is-end" /></div>
  <div className="pgsk-chips"><Bar w={30} h={13} />{pills([92, 62, 62, 91], 38)}</div><div className="pgsk-notice"><Bar w={220} h={12} /></div>
  <div className="pgsk-chips is-wrap">{pills([93, 108, 93, 93, 93], 42)}</div><div className="pgsk-notice is-plain"><Bar w={62} h={20} r={5} /><Bar w={410} h={12} /></div>
  <div className="pgsk-map-layout"><div className="pgsk-card pgsk-filters"><div className="pgsk-switch">{times(3, index => <Box key={index} h={44} r={9} text={52} soft={index > 0} />)}</div><div className="sk-inline sk-between"><Bar w={74} h={17} strong /><Bar w={40} h={12} /></div>
    <Field h={46} />{[[64, 58, 58], [54, 54, 54], [54, 54, 60, 54]].map((group, index) => <div key={index}><Line w={62} lh={20} fs={12} /><div className="pgsk-chips is-wrap">{pills(group, 34)}</div></div>)}<Bar h={48} strong /></div><Bar className="pgsk-map" r={20} /></div></>;

// ── 주거지원 정책
const Policies = () => <><Head w={140} sub={400} />
  <div className="pgsk-card pgsk-policy-search"><div><Bar w={20} h={20} r="50%" /><Bar w={400} h={15} /><Bar w={134} h={48} strong className="is-end" /></div><div><Bar w={76} h={14} className="pgsk-wide" />{times(3, index => <Field key={index} label={56} h={39} />)}<Bar w={58} h={14} /></div></div>
  <div className="pgsk-library"><div><Line w={64} lh={24} fs={15} strong className="pgsk-wide" /><div className="pgsk-types">{times(6, index => <div key={index}><Bar w={17} h={17} r={5} /><Bar w={index ? 68 : 58} h={14} strong={!index} /><Bar w={12} h={12} /></div>)}</div><Line w={172} lh={24} fs={14} /><div className="pgsk-sources pgsk-wide">{times(3, index => <span className="sk-inline sk-between" key={index}><Bar w={64} h={12} /><Bar w={38} h={12} /></span>)}</div></div>
    <div><div className="sk-inline sk-between"><div><Line w={173} lh={35} fs={20} strong /><Line w={92} mt={4} /></div><Box w={115} h={41} text={78} /></div><div className="sk-inline sk-between pgsk-sort"><Bar w={178} h={13} /><Box w={105} h={35} text={66} /></div>
      <div className="pgsk-table-head"><Bar w={96} h={12} /><Bar w={50} h={12} /><Bar w={50} h={12} /><Bar w={24} h={12} /></div>{times(4, index => <PolicyRow key={index} />)}</div></div></>;

// ── 서류 검토 · 계약서
const Documents = () => <><Head w={106} sub={400}><DocStages /></Head>
  <div className="pgsk-docs"><div className="pgsk-card"><Line w={104} lh={32} fs={19} strong /><UploadZone /><Line w="96%" lh={20} fs={11} mt={14} /><Line w="56%" lh={20} fs={11} className="is-center" /><div className="pgsk-files"><Line w={120} lh={24} fs={15} strong /><Line w={180} lh={22} mt={12} /></div></div>
    <div className="pgsk-card"><div className="sk-inline sk-between"><Line w={150} lh={32} fs={19} strong /><Bar w={68} h={13} /></div><Bar h={9} r={5} style={{ margin: "9px 0 21px" }} /><Line w="98%" /><Line w="30%" /><div className="pgsk-checks">{[70, 78, 104, 142, 118].map(w => <span className="sk-inline" key={w}><Box w={18} h={18} r={4} /><Bar w={w} h={14} /></span>)}</div></div></div><div className="pgsk-card pgsk-next-card"><Line w={87} lh={32} fs={18} strong /><Line w="52%" mt={14} /></div></>;
const Contracts = () => <div className="pgsk-flush"><Line w={230} lh={46} fs={29} strong /><Line w={380} lh={20} mt={9} />
  <div className="pgsk-card pgsk-contracts"><div className="pgsk-contracts-head"><div><Line w={160} lh={29} fs={18} strong /><Line w={204} lh={17} fs={11} mt={7} /></div><Bar w={116} h={42} r={12} strong /></div><Box h={41} r={9} text={330} left className="is-note" /><div className="pgsk-contracts-filter"><div className="pgsk-chips">{pills([44, 59, 70, 70], 34)}</div><Box w={74} h={34} text={36} /></div><div className="pgsk-contracts-list">{times(3, index => <ContractRowSkeleton key={index} />)}</div></div></div>;

// ── 알림 · 고객센터 · Q&A
const Notifications = () => <div className="pgsk-flush pgsk-notify"><Line w={128} lh={46} fs={28} strong /><Line w="62%" lh={20} mt={9} />
  <div className="pgsk-card"><Line w={86} lh={27} fs={18} strong /><Line w={146} lh={17} fs={11} mt={7} /><div className="pgsk-toggles">{times(4, index => <div key={index}><div><Bar w={34} h={34} r={9} /><div><Line w={120} lh={20} fs={14} strong /><Line w="min(300px, 90%)" lh={17} fs={11} mt={3} /></div><Bar w={42} h={24} r={999} strong /></div><Box h={36} text={86} /></div>)}</div></div>
  <div className="pgsk-card"><Line w={86} lh={27} fs={18} strong /><Line w={230} lh={17} fs={11} mt={7} /><Bar h={62} r={10} style={{ marginTop: 18 }} /><Bar h={62} r={10} style={{ marginTop: 14 }} /></div>
  <div className="pgsk-savebar"><Box w={82} h={41} text={48} /><Bar w={54} h={41} strong /></div></div>;
const CustomerCenter = () => <><Head w={106} sub={400} /><div className="pgsk-categories">{times(4, index => <div className="pgsk-card" key={index}><Bar w={42} h={42} r="50%" /><Line w="56%" lh={25} fs={16} mt={15} strong /><Line w="80%" lh={17} fs={11} mt={6} /></div>)}</div>
  <div className="pgsk-help"><div className="pgsk-card"><div className="sk-inline sk-between"><Line w={140} lh={34} fs={20} strong /><Box w={68} h={35} r={999} text={38} /></div><div className="pgsk-faq">{[52, 50, 54, 58, 50, 48].map((w, index) => <div key={index}><Bar w={w + "%"} h={13} /><Bar w={12} h={10} r={4} /></div>)}</div></div>
    <div className="pgsk-card"><Line w={112} lh={34} fs={20} strong /><Field h={47} /><Field h={145} /><Bar h={52} strong style={{ marginTop: 14 }} /></div></div>
  <div className="pgsk-card pgsk-next-card is-note"><Line w={210} lh={34} fs={20} strong /></div></>;
const Questions = () => <><Line w={128} lh={24} fs={14} mt={8} /><Head w={106} sub={420}><Bar w={121} h={52} strong className="pgsk-write" /></Head>
  <div className="pgsk-qna-tools"><div className="pgsk-chips is-wrap">{pills([59, 94, 94, 93, 93], 42, true)}</div><div className="sk-inline"><Box w={240} h={35} text={52} left /><Box w={116} h={35} r={999} text={78} /></div></div>
  <div className="pgsk-card pgsk-questions">{[46, 54, 42, 40].map(w => <div key={w}><span className="sk-inline"><Bar w={52} h={20} r={5} /><Bar w={52} h={20} r={5} /></span><Line w={w + "%"} lh={28} fs={16} mt={7} strong /><Line w={w + 14 + "%"} lh={20} fs={12} mt={5} /><Line w={260} lh={20} fs={11} mt={10} /></div>)}</div></>;

// ── 매물 상세
const PropertyDetail = () => <><Head w={106} sub={290}><Line w={176} lh={24} fs={14} /><div className="pgsk-chips pgsk-detail-tabs">{pills([119, 89, 89, 132, 89, 119], 46, true)}</div></Head>
  <div className="pgsk-detail"><div className="pgsk-card"><Line w={150} lh={30} fs={18} strong />{times(5, index => <div className="pgsk-detail-row" key={index}><Bar w={32} h={32} r={9} /><Bar w={48} h={12} /><Bar w={66} h={13} /></div>)}</div>
    <div className="pgsk-card"><div className="sk-inline sk-between" style={{ minHeight: 60 }}><Line w="84%" lh={30} fs={18} strong /><Box w={97} h={50} r={999} text={58} /></div><Bar className="pgsk-map" r={12} /></div>
    <div className="pgsk-card"><Line w={230} lh={30} fs={18} strong />{times(5, index => <div className="pgsk-detail-row" key={index}><Bar w={32} h={32} r={9} /><div><Line w={64} lh={20} fs={13} strong /><Line w="70%" lh={17} fs={11} /></div><Bar w={38} h={36} r={9} /></div>)}</div></div>
  <div className="pgsk-card pgsk-detail-cta"><Bar w={46} h={46} r={12} /><div><Line w={290} lh={26} fs={17} strong /><Line w="min(380px, 100%)" lh={19} fs={12} mt={5} /></div><Bar w={163} h={52} strong /></div></>;

// ── 관리자 로그인
const Admin = () => <div className="pgsk-admin"><div><div className="sk-dark"><Bar w={118} h={28} r={4} /><Bar w={104} h={25} style={{ marginTop: 31 }} /><div className="pgsk-wide"><Line w={200} lh={53} fs={34} mt={12} /><Line w={210} lh={53} fs={34} /><Line w={180} lh={27} mt={16} /><Line w={140} lh={27} /></div></div>
  <div><div className="pgsk-admin-form"><Bar w={110} h={24} r={4} /><Line w={190} lh={42} fs={27} strong /><Line w={240} lh={19} /><Field label={36} h={48} /><Field label={48} h={48} /><Bar h={48} r={5} strong /><Line w={210} lh={19} fs={12} className="is-center" /></div></div></div></div>;

const pages = {
  login: () => <Auth />, signup: () => <Auth signup />, onboarding: Onboarding, "conditions-edit": Onboarding, landing: Landing,
  "moving-journey": ({ journeyView }) => (journeyView === -1 ? <JourneyHome /> : <Journey view={journeyView} />),
  "journey-analysis": ({ agentRequest, maruFlow }) => <><Switcher />{wantsDirectListings(agentRequest) ? <DirectSearch /> : maruFlow?.started ? <MaruChat /> : <MaruWelcome />}</>,
  "custom-analysis": ({ maruFlow }) => (maruFlow?.started ? <MaruChat /> : <MaruWelcome />),
  "property-map-search": MapSearch, "property-recommendations": MapSearch, "property-compare": MapSearch, "property-detail": PropertyDetail,
  support: Policies, "journey-support": Policies, documents: Documents, "journey-documents": Documents, contracts: Contracts,
  notifications: Notifications, "customer-center": CustomerCenter, "community-qna": Questions, admin: Admin,
};

// navigation은 App이 들고 있는 화면 상태(step, journeyView, maruFlow, agentRequest)입니다.
export default function PageSkeleton({ navigation, label = "화면을 불러오고 있어요." }) {
  if (navigation.step === "mypage") return <MyPageSkeleton />;
  const Page = pages[navigation.step] ?? Contracts;
  return (
    <div className="pgsk" data-step={navigation.step} role="status">
      <span className="sk-label">{label}</span>
      <div className="pgsk-page" aria-hidden="true">{Page(navigation)}</div>
    </div>
  );
}

// 앱 코드가 도착하기 전(첫 접속·새로고침)에는 상단 메뉴 자리까지 함께 보여 줍니다.
export function AppSkeleton({ navigation }) {
  const { container, standalone } = pageLayout(navigation.step);
  return (
    <div className="housing-app">
      {!standalone && <div className="pgsk-header" aria-hidden="true"><Bar w={88} h={62} r={8} /><Bar w={86} h={38} r={9} />
        <div className="pgsk-header-menu">{[56, 78, 56, 50].map((w, index) => <Bar key={index} w={w} h={13} />)}</div>
        <div className="pgsk-header-user"><Bar w={32} h={32} r="50%" strong /><Bar w={18} h={13} /><Bar w={52} h={13} className="pgsk-wide" /><Bar w={42} h={44} r={10} /></div></div>}
      <main className={container}><PageSkeleton navigation={navigation} /></main>
    </div>
  );
}
