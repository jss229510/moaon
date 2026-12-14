// 이사 여정 시작 컴포넌트를 표시합니다.
import React, { useEffect, useId, useRef, useState } from "react";
import { FiArrowRight, FiCalendar, FiHome, FiMapPin } from "react-icons/fi";
import { prefersReducedMotion } from "../onboarding/OnboardingShell";
import MaruWalker from "./MaruWalker";

// 이사 여정 환영 화면: 환영 카드 + 마루(3D) + 마루 발밑에서 새집으로 이어지는 점선 경로.

// 640×640 장면 좌표. 마루 발 옆에서 출발해 오른쪽 위 집 아래에서 끝난다.
const ROUTE = "M300 604C420 612 560 590 572 500C584 410 470 392 486 300C498 232 560 214 560 152";
const HOME = { x: 560, y: 108 };
// 점선이 그려지는 시간(CSS)이 끝난 뒤 점이 출발한다.
const TRAVEL = { begin: "1.6s", dur: "4.8s", repeatCount: "indefinite" };
const ARRIVE_TIMES = "0;0.72;0.8;1"; // 점이 집에 닿는 0.75 무렵 집이 빛난다
const LAUNCH_MS = 420;

function useReducedMotion() {
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

function WelcomeRoute({ animated }) {
  const uid = useId().replace(/[^\w-]/g, "");
  const pathId = `journey-route-path-${uid}`;
  const maskId = `journey-route-mask-${uid}`;
  const glowId = `journey-route-glow-${uid}`;

  return (
    <svg className="journey-route" viewBox="0 0 640 640" aria-hidden="true" focusable="false">
      <defs>
        <path id={pathId} d={ROUTE} />
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="640" height="640">
          <path className="journey-route-reveal" d={ROUTE} pathLength="100" />
        </mask>
        <radialGradient id={glowId}>
          <stop offset="0" stopColor="#60a5fa" stopOpacity="0.55" />
          <stop offset="1" stopColor="#60a5fa" stopOpacity="0" />
        </radialGradient>
      </defs>

      <circle className="journey-route-start" cx="300" cy="604" r="7" />
      <path className="journey-route-line" d={ROUTE} mask={`url(#${maskId})`} />

      <g transform={`translate(${HOME.x} ${HOME.y})`}>
        <circle className="journey-route-home-glow" r="60" fill={`url(#${glowId})`} opacity="0">
          {animated && <animate attributeName="opacity" values="0;0;1;0" keyTimes={ARRIVE_TIMES} {...TRAVEL} />}
        </circle>
        <circle className="journey-route-home-glow-launch" r="60" fill={`url(#${glowId})`} />
        <g>
          {animated && <animateTransform attributeName="transform" type="scale" values="1;1;1.08;1" keyTimes={ARRIVE_TIMES} {...TRAVEL} />}
          <circle className="journey-route-home-base" r="36" />
          <path className="journey-route-home-icon" d="M-16 2 0-12 16 2M-11-2v16h22V-2M-3.5 14V6h7v8" />
        </g>
      </g>

      {animated && (
        <g className="journey-route-traveler" opacity="0">
          <circle className="journey-route-traveler-halo" r="15" />
          <circle className="journey-route-traveler-dot" r="7.5" />
          <animateMotion keyPoints="0;1;1" keyTimes="0;0.75;1" calcMode="linear" {...TRAVEL}>
            <mpath href={`#${pathId}`} />
          </animateMotion>
          <animate attributeName="opacity" values="0;1;1;0;0" keyTimes="0;0.06;0.7;0.78;1" {...TRAVEL} />
        </g>
      )}
    </svg>
  );
}

/**
 * @param {object} props
 * @param {() => void} props.onStart        [시작] 버튼
 * @param {React.ReactNode} props.fallback  3D 마루를 띄우지 못할 때 보여줄 마루
 */
export default function JourneyWelcome({ onStart, fallback }) {
  const reducedMotion = useReducedMotion();
  const [launching, setLaunching] = useState(false);
  const launchTimer = useRef(undefined);

  useEffect(() => () => window.clearTimeout(launchTimer.current), []);

  // 카드와 경로를 짧게 강조한 뒤 다음 단계로 넘어간다.
  const start = () => {
    if (launching) return;
    if (reducedMotion) { onStart(); return; }
    setLaunching(true);
    launchTimer.current = window.setTimeout(() => onStart(), LAUNCH_MS);
  };

  return (
    <section className={`journey journey-intro${launching ? " is-launching" : ""}`} aria-labelledby="journey-welcome">
      <div className="journey-welcome-card">
        <strong>이사 여정 시작하기</strong>
        <h1 id="journey-welcome">안녕하세요, 마루예요!</h1>
        <p>새 직장 근처에서 살 동네를 찾고 계신가요? 마루와 함께 통근과 예산에 맞는 동네를 찾아봐요.</p>
        <p>관심 있는 집을 비교하고, 계약과 보증 확인부터 이사 예약과 입주 후 할 일까지 한 곳에서 챙길 수 있어요. 지역의 청년 월세·이사비 지원과 LH 공공임대 공고도 필요한 때에 살펴봐요.</p>
        <div className="journey-actions">
          <button className="journey-primary journey-start" type="button" onClick={start}>
            자, 그럼 시작해볼까요?
            <FiArrowRight className="journey-start-arrow" aria-hidden="true" />
          </button>
        </div>
        <small className="journey-welcome-note">동네 찾기부터 입주 준비까지 한곳에서</small>
        <div className="journey-welcome-steps" aria-label="이사 여정 단계">
          <span><FiMapPin aria-hidden="true" /> 동네 찾기</span>
          <span><FiHome aria-hidden="true" /> 집 비교하기</span>
          <span><FiCalendar aria-hidden="true" /> 이사 준비하기</span>
        </div>
      </div>
      <div className="journey-maru-stage">
        <div className="journey-maru-scene">
          <WelcomeRoute animated={!reducedMotion} />
          <MaruWalker fallback={fallback} />
        </div>
      </div>
    </section>
  );
}
