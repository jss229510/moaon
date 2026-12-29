// 메인 화면을 표시합니다.
import React, { useEffect, useRef, useState } from "react";
import MarketPriceSection from "../components/MarketPriceSection";
import maruImage from "../assets/maru-beaver.png";
import maruMotion from "../assets/maru-motion.mp4";
import { formatPrice } from "../utils/marketPrices";
import { useRegionRecommendations } from "../utils/regionRecommendations";

function LandingMaruMotion() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return undefined;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return undefined;
    let stopped = false;
    let frameId;
    const drawFrame = () => {
      if (stopped) return;
      try {
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        const frame = context.getImageData(0, 0, canvas.width, canvas.height);
        const pixels = frame.data;
        for (let index = 0; index < pixels.length; index += 4) {
          const opacity = Math.min(1, Math.max(0, (Math.max(255 - pixels[index], 255 - pixels[index + 1], 255 - pixels[index + 2]) - 12) / 42));
          if (opacity < 1) {
            for (let color = 0; color < 3; color += 1) {
              pixels[index + color] = opacity ? Math.max(0, Math.min(255, (pixels[index + color] - 255 * (1 - opacity)) / opacity)) : 0;
            }
            pixels[index + 3] = Math.round(opacity * 255);
          }
        }
        context.putImageData(frame, 0, 0);
        setReady(true);
      } catch {
        setFailed(true);
        return;
      }
      frameId = video.requestVideoFrameCallback
        ? video.requestVideoFrameCallback(drawFrame)
        : window.requestAnimationFrame(drawFrame);
    };
    const start = () => {
      if (stopped || frameId !== undefined) return;
      frameId = video.requestVideoFrameCallback
        ? video.requestVideoFrameCallback(drawFrame)
        : window.requestAnimationFrame(drawFrame);
    };
    video.addEventListener("loadeddata", start);
    if (video.readyState >= 2) start();
    video.play().catch(() => setFailed(true));
    return () => {
      stopped = true;
      video.removeEventListener("loadeddata", start);
      if (frameId !== undefined) {
        if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(frameId);
        else window.cancelAnimationFrame(frameId);
      }
    };
  }, []);

  return <div className={`landing-maru-media${ready ? " is-ready" : ""}${failed ? " is-fallback" : ""}`}>
    <video ref={videoRef} muted loop playsInline preload="auto" aria-hidden="true" onError={() => setFailed(true)}>
      <source src={maruMotion} type="video/mp4" />
    </video>
    <canvas ref={canvasRef} width="640" height="640" role="img" aria-label="움직이는 마루" />
    <img src={maruImage} alt="이사 여정을 안내하는 마루" />
  </div>;
}

function RecommendedRegions({ recommendations, onNavigate, onOpenRegionSearch }) {
  if (!recommendations) {
    return <div className="area-list" aria-busy="true">{[0, 1, 2].map((index) => <div className="area-card area-card-loading" key={index} />)}</div>;
  }
  const { personalized, items, roomType, dealType } = recommendations;
  return (
    <>
      <p className="candidate-basis">
        {personalized
          ? `내 기본 정보(희망 지역·근무지·예산·중요도) 기준 · ${roomType} ${dealType}`
          : "기본 정보를 입력하면 내 조건에 맞는 지역을 추천해 드려요."}
        {!personalized && <button type="button" className="candidate-basis-link" onClick={() => onNavigate("onboarding")}>기본 정보 입력</button>}
      </p>
      <ol className="area-list">
        {items.map(({ region, snapshot, score, reasons }, index) => (
          <li key={region.id}>
            <button className="area-card" type="button" onClick={() => onOpenRegionSearch(region.label)} title="지도에서 보기">
              <span className="area-rank">
                {index + 1}위{score !== null && <em>적합도 {score}점</em>}
              </span>
              <b>{region.label}</b>
              <span className="area-reasons">{reasons.slice(0, 2).join(" · ")}</span>
              <small className="area-price">{roomType} {dealType} {formatPrice(snapshot)}</small>
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

function FeatureIcon({ type }) {
  if (type === "environment") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 21s7-4.7 7-11a7 7 0 1 0-14 0c0 6.3 7 11 7 11Z" /><circle cx="12" cy="10" r="2.5" /><path d="M17.5 17.2 21 20.5M18.7 19.2l1.8-1.8" /></svg>;
  if (type === "contract") return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v5h5M9 12h6M9 16h3" /><path d="M18.3 17.8a2.3 2.3 0 1 0-3.3 0c-.7.4-1.1 1.1-1.1 1.9" /></svg>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M8 3v4M16 3v4M4 10h16M8.5 15l2.1 2.1 4.5-4.5" /></svg>;
}

function LandingPage({ onStartAnalysis, hasJourney, onNavigate, onOpenRegionSearch }) {
  const guideSteps = [
    ["맞춤 주거 탐색", "동네와 매물을 비교하고 희망 주거지를 선택해요."],
    ["주거지원 맞춤 분석", "지원 대상과 신청 자료를 확인해요."],
    ["안전한 계약", "계약서와 준비 서류를 검토해요."],
  ];
  const landingRef = useRef(null);
  useEffect(() => {
    if (!window.IntersectionObserver || !window.matchMedia("(min-width: 901px) and (prefers-reduced-motion: no-preference)").matches) return undefined;
    const elements = landingRef.current?.querySelectorAll(".landing-journey-hero .hero-copy, .landing-journey-hero .landing-maru, .candidate-heading, .candidate-results, .market-section, .market-heading, .market-toolbar, .easy-title, .easy-list, .flow-intro, .flow-step, .policy-banner > div, .guide-entry-body") ?? [];
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        entry.target.classList.toggle("landing-reveal-visible", entry.isIntersecting);
      });
    }, { threshold: 0.08 });
    elements.forEach((element) => {
      element.classList.add(element.matches(".market-section") ? "landing-reveal-group" : "landing-reveal");
      observer.observe(element);
    });
    return () => {
      observer.disconnect();
      elements.forEach((element) => element.classList.remove("landing-reveal", "landing-reveal-group", "landing-reveal-visible"));
    };
  }, []);
  // AI 추천 카드와 지역별 시세가 같은 추천 결과를 쓴다.
  const recommendations = useRegionRecommendations();
  const openRegion = onOpenRegionSearch ?? (() => onNavigate("property-map-search"));

  return (
    <section className="housing-landing" ref={landingRef}>
      <style>{`
        .housing-landing{max-width:1200px;margin:0 auto;background:var(--color-surface-soft);color:#252321;overflow:hidden;font-family:Arial,"Noto Sans KR",sans-serif;box-shadow:0 18px 55px rgb(var(--color-primary-rgb) / 0.078)}.housing-landing button{font:inherit;cursor:pointer}.landing-hero{position:relative;min-height:355px;padding:0 7%;overflow:hidden;background:linear-gradient(95deg,var(--color-surface) 0%,var(--color-surface-soft) 45%,var(--color-background) 100%)}.landing-hero:after{content:"";position:absolute;inset:0 0 0 48%;background:linear-gradient(90deg,#ffffff00,rgb(var(--color-primary-rgb) / 0.200) 40%,rgb(var(--color-primary-rgb) / 0.800)),url("https://images.unsplash.com/photo-1529156069898-49953e39b3ac?auto=format&fit=crop&w=1100&q=85") center 34%/cover;opacity:.98}.hero-copy{position:relative;z-index:2;width:47%;padding-top:37px}.hero-copy .eyebrow{margin:0 0 8px;color:var(--color-primary-strong);font-weight:700;font-size:14px}.hero-copy h1{margin:0;font-size:39px;line-height:1.13;letter-spacing:-2.8px}.hero-copy h1 b{color:var(--color-primary-strong)}.hero-copy .desc{max-width:390px;margin:20px 0 18px;font-size:13px;line-height:1.65;color:var(--color-text-secondary)}.hero-actions{display:flex;gap:12px}.hero-actions button{height:39px;padding:0 21px;border-radius:7px;font-size:12px;font-weight:700}.hero-actions .start{border:1px solid var(--color-primary);background:var(--color-primary-strong);color:#fff}.hero-actions .outline{border:1px solid var(--color-primary);background:#ffffffc9;color:var(--color-primary-strong)}.map-open-button{position:absolute;z-index:4;top:22px;right:clamp(24px,6vw,110px);border:1px solid var(--color-primary);border-radius:7px;padding:10px 14px;background:#ffffffeb;color:var(--color-primary-strong);font-size:12px;font-weight:800;box-shadow:0 5px 14px rgb(var(--color-primary-rgb) / 0.125)}.map-modal{position:absolute;z-index:3;top:22px;right:calc(clamp(24px,6vw,110px) + 154px);width:440px;overflow:hidden;border-radius:16px;background:var(--surface-card);box-shadow:0 24px 60px rgb(var(--color-primary-rgb) / 0.302);animation:map-panel-enter .28s ease-out both}.map-modal-header{display:flex;align-items:center;justify-content:space-between;padding:17px 20px;border-bottom:1px solid var(--color-border)}.map-modal-header b{font-size:16px}.map-modal-close{width:30px;height:30px;border:0;border-radius:50%;background:var(--color-surface-soft);color:var(--color-primary-strong);font-size:20px}.map-search{height:42px;display:flex;align-items:center;gap:9px;padding:0 16px;font-size:12px;color:var(--color-text-muted)}.map-art{height:190px;position:relative;background:linear-gradient(28deg,var(--color-border) 0 17%,transparent 17% 100%),repeating-linear-gradient(48deg,var(--color-border) 0 19px,var(--color-accent-soft) 20px 25px,var(--color-border) 26px 28px);overflow:hidden}.pin{position:absolute;width:19px;height:19px;border-radius:50% 50% 50% 0;background:var(--color-primary);transform:rotate(-45deg)}.pin:after{content:"";position:absolute;width:6px;height:6px;top:6px;left:6px;border-radius:50%;background:var(--color-surface)}.pin.one{top:62px;left:70px}.pin.two{top:115px;left:242px}.pin.three{top:42px;right:62px}.map-bubble{position:absolute;top:28px;left:92px;min-width:126px;padding:10px 13px;border-radius:8px;background:var(--color-surface);box-shadow:0 4px 12px rgb(var(--color-primary-rgb) / 0.200);font-size:11px;color:var(--color-text-secondary)}.map-bubble b{display:block;color:var(--color-text);margin-bottom:2px}.map-result{display:flex;gap:12px;padding:14px}.map-result img{width:82px;height:65px;border-radius:6px;object-fit:cover}.map-result b{font-size:15px}.map-result span{font-size:11px;color:var(--color-text-muted)}@keyframes map-panel-enter{from{opacity:0;transform:translateX(16px) translateY(-6px)}to{opacity:1;transform:translateX(0) translateY(0)}}.landing-content{padding:19px 7% 15px}.content-top{display:grid;grid-template-columns:1.05fr 1fr;gap:38px}.landing-content h2{margin:0 0 11px;font-size:15px;letter-spacing:-1px}.area-list{display:flex;gap:10px}.area-card{display:flex;gap:8px;align-items:center;min-width:0;flex:1;padding:6px;border:1px solid var(--color-border);border-radius:8px}.area-card img{width:54px;height:54px;border-radius:6px;object-fit:cover}.area-card b{display:block;font-size:11px}.area-card span{display:block;margin-top:4px;font-size:9px;line-height:1.35;color:var(--color-text-muted)}.easy-title{display:flex;justify-content:space-between;align-items:center}.easy-title a{font-size:9px;color:var(--color-text-muted)}.easy-list{display:grid;grid-template-columns:repeat(3,1fr);gap:10px}.easy-item{display:flex;gap:9px;align-items:center}.easy-icon{display:grid;width:43px;height:43px;place-items:center;flex:none;border-radius:50%;background:var(--color-surface-soft);color:var(--color-primary-strong);font-size:20px}.easy-icon svg{width:23px;height:23px}.easy-item b,.flow-step b{display:block;font-size:11px}.easy-item span,.flow-step span{display:block;margin-top:4px;font-size:9px;line-height:1.35;color:var(--color-text-muted)}.flow-row{display:grid;grid-template-columns:1.1fr repeat(3,1fr);gap:0;align-items:center;margin-top:20px;padding:13px 20px;border-radius:9px;background:linear-gradient(90deg,var(--color-surface-soft),var(--color-surface))}.flow-intro b{font-size:13px}.flow-intro span{display:block;margin-top:4px;font-size:9px;color:var(--color-text-muted)}.flow-step{position:relative;padding-left:18px;border-left:1px solid var(--color-border)}.flow-step:after{content:"→";position:absolute;right:10px;top:7px;color:var(--color-text-muted);font-size:17px}.flow-step:last-child:after{display:none}.bottom-row{display:grid;grid-template-columns:1fr 1.05fr;gap:25px;align-items:start;margin-top:15px}.policy-banner{display:flex;align-items:center;justify-content:space-between;padding:17px 24px;border-radius:10px;background:linear-gradient(105deg,var(--color-surface-soft),var(--color-surface-soft))}.policy-banner .house{font-size:38px;color:var(--color-primary-strong)}.policy-banner b{display:block;color:var(--color-primary-strong);font-size:16px;line-height:1.1}.policy-banner span{display:block;margin-top:6px;font-size:9px;color:var(--color-text-muted)}.policy-banner em{font-style:normal;font-size:34px;color:var(--color-primary-strong)}.faq-head{display:flex;justify-content:space-between;align-items:center}.faq-head span{font-size:9px;color:var(--color-text-muted)}.faq-item{display:flex;justify-content:space-between;padding:7px 0;border-bottom:1px solid var(--color-border);font-size:10px;color:var(--color-text-secondary)}.landing-footer{display:flex;align-items:center;gap:25px;padding:11px 7%;font-size:9px;color:var(--color-text-muted)}.landing-footer strong{font-size:13px;color:var(--color-text)}.landing-footer .copyright{margin-left:auto}@media(max-width:760px){.housing-landing{box-shadow:none}.landing-hero{padding:0 24px;min-height:510px}.landing-hero:after{inset:230px 0 0;background-position:center}.hero-copy{width:100%;padding-top:25px}.hero-copy h1{font-size:34px}.map-open-button{top:16px;right:24px}.map-modal{top:66px;right:24px;width:calc(100% - 48px)}.landing-content{padding:20px 24px}.content-top,.bottom-row{grid-template-columns:1fr;gap:22px}.area-list{overflow:auto}.area-card{min-width:150px}.easy-list{grid-template-columns:1fr}.flow-row{grid-template-columns:1fr;gap:13px}.flow-step{border-left:0;border-top:1px solid var(--color-border);padding:10px 0 0}.flow-step:after{display:none}.landing-footer{flex-wrap:wrap;padding:14px 24px}.landing-footer .copyright{margin-left:0}}
      `}</style>
      <style>{`
        .housing-landing{max-width:none;min-height:calc(100vh - 76px);box-shadow:none}.landing-hero{min-height:510px;padding-left:clamp(36px,8vw,170px);padding-right:clamp(36px,8vw,170px)}.landing-hero:after{inset:0 0 0 49%}.hero-copy{padding-top:76px}.hero-copy .eyebrow{margin-bottom:12px;font-size:17px}.hero-copy h1{font-size:clamp(46px,3.4vw,68px);line-height:1.12}.hero-copy .desc{max-width:520px;margin:26px 0 25px;font-size:16px}.hero-actions{gap:16px}.hero-actions button{height:48px;padding:0 27px;border-radius:8px;font-size:15px}.map-preview{top:108px;width:340px;border-radius:12px}.map-search{height:45px;padding:0 16px;font-size:13px}.map-art{height:155px}.map-result{gap:12px;padding:11px}.map-result img{width:77px;height:62px}.map-result b{font-size:15px}.map-result span{font-size:11px}.map-bubble{top:22px;left:74px;padding:10px 13px;font-size:11px}.pin{width:19px;height:19px}.pin:after{width:6px;height:6px;top:6px;left:6px}.landing-content{padding:32px clamp(36px,8vw,170px) 25px}.content-top{gap:58px}.landing-content h2{margin-bottom:15px;font-size:20px}.area-list{gap:14px}.area-card{gap:10px;padding:8px;border-radius:10px}.area-card img{width:70px;height:70px}.area-card b{font-size:14px}.area-card span{margin-top:6px;font-size:11px}.easy-list{gap:16px}.easy-icon{width:52px;height:52px;font-size:24px}.easy-item{gap:12px}.easy-item b,.flow-step b{font-size:14px}.easy-item span,.flow-step span{margin-top:5px;font-size:11px}.flow-row{margin-top:28px;padding:18px 26px;border-radius:12px}.flow-intro b{font-size:16px}.flow-intro span{font-size:11px}.flow-step{padding-left:24px}.flow-step:after{right:13px;top:12px;font-size:22px}.bottom-row{gap:42px;margin-top:24px}.policy-banner{padding:25px 32px;border-radius:13px}.policy-banner .house{font-size:48px}.policy-banner b{font-size:21px}.policy-banner span{font-size:11px}.policy-banner em{font-size:42px}.faq-head span,.faq-item{font-size:12px}.faq-item{padding:10px 0}.landing-footer{padding:17px clamp(36px,8vw,170px);font-size:11px}.landing-footer strong{font-size:16px}@media(max-width:760px){.housing-landing{min-height:auto}.landing-hero{min-height:545px;padding:0 24px}.hero-copy{padding-top:34px}.hero-copy .eyebrow{font-size:14px}.hero-copy h1{font-size:38px}.hero-copy .desc{font-size:14px}.hero-actions button{height:43px;padding:0 15px;font-size:12px}.map-preview{top:324px;width:calc(100% - 48px)}.landing-content{padding:25px 24px}.landing-content h2{font-size:17px}.area-card img{width:58px;height:58px}.bottom-row{gap:24px}.landing-footer{padding:16px 24px}}
      `}</style>
      <style>{`
        .landing-hero.landing-journey-hero {
          display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(270px, .85fr);
          gap: clamp(24px, 5vw, 76px); align-items: center;
          min-height: 500px; padding: clamp(32px, 5vw, 80px) clamp(24px, 8vw, 170px);
          background: radial-gradient(ellipse at 94% 18%, #e9e8e5, transparent 53%), linear-gradient(120deg, #fbfbfa, #f2f0ed);
        }
        .landing-journey-hero:after { display: none; }
        .landing-journey-hero .hero-copy { width: auto; padding: 0; }
        .landing-journey-hero .hero-copy h1 { font-size: clamp(35px, 4.5vw, 68px); word-break: keep-all; }
        .landing-journey-hero .hero-copy .desc { line-height: 1.65; word-break: keep-all; }
        .landing-journey-hero .hero-copy h1 b { color: var(--color-primary-strong); }
        .landing-journey-hero .hero-actions .start { background: var(--color-primary-strong); border-color: var(--color-primary-strong); }
        .landing-maru { display: grid; justify-items: center; align-self: stretch; align-content: center; min-width: 0; }
        .landing-maru img { display: block; width: min(100%, 310px); height: clamp(145px, 28vw, 325px); object-fit: contain; filter: drop-shadow(0 10px 14px rgb(var(--color-primary-rgb) / .22)); }
        .landing-maru-media { position: relative; width: min(100%, 310px); height: clamp(145px, 28vw, 325px); }
        .landing-maru-media video { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
        .landing-maru-media canvas, .landing-maru-media img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; filter: drop-shadow(0 10px 14px rgb(var(--color-primary-rgb) / .22)); }
        .landing-maru-media canvas { opacity: 0; }
        .landing-maru-media.is-ready:not(.is-fallback) canvas { opacity: 1; }
        .landing-maru-media.is-ready:not(.is-fallback) img { opacity: 0; }
        .landing-maru-card {
          width: min(100%, 380px); text-align: left; padding: 16px 18px; border: 1px solid var(--color-primary-tint);
          border-radius: 14px; background: var(--surface-card); box-shadow: 0 8px 25px rgb(var(--color-primary-rgb) / .08);
        }
        .landing-maru-card h2 { margin: 0; color: var(--color-text); font-size: clamp(17px, 2vw, 24px); }
        .landing-maru-card p { margin: 6px 0 12px; color: var(--color-text-secondary); font-size: .9rem; line-height: 1.5; }
        .landing-maru-card .hero-actions button { height: auto; min-height: 42px; padding: 8px 13px; font-size: 14px; }
        @media(max-width: 760px) {
          .landing-hero.landing-journey-hero { grid-template-columns: minmax(0, 1fr); gap: 22px; min-height: auto; }
          .landing-maru { grid-template-columns: minmax(0, .65fr) minmax(0, 1fr); gap: 10px; align-items: center; }
        }
        @media(max-width: 359px) {
          .landing-maru { grid-template-columns: 1fr; }
        }
      `}</style>

      <div className="landing-hero landing-journey-hero">
        <div className="hero-copy">
          <p className="eyebrow">이사 여정</p>
          <h1>살 동네를 찾는 날부터,<br /><b>새집에 들어가는 날까지.</b></h1>
          <p className="desc">원하는 집 조건·예산에 맞는 동네를 찾고, 관심 매물 비교부터 계약·보증금 확인,<br />청년 주거지원과 입주 준비까지 한곳에서 이어가세요.</p>
          <div className="hero-actions">
            <button className="start" type="button" onClick={onStartAnalysis}>{hasJourney ? "이사 여정 이어가기" : "이사 여정 시작하기"}</button>
          </div>
        </div>
        <div className="landing-maru">
          <span className="landing-maru-glow" aria-hidden="true" />
          <span className="landing-maru-sparkle sparkle-one" aria-hidden="true">✦</span>
          <span className="landing-maru-sparkle sparkle-two" aria-hidden="true">✧</span>
          <LandingMaruMotion />
          <div className="landing-maru-card">
            <span className="landing-maru-card-icon" aria-hidden="true">✦</span>
            <h2>마루의 AI 맞춤 분석</h2>
            <p>통근과 집 조건에 맞는 동네를 찾고, 공원·편의시설 같은 생활환경 선호까지 반영해 추천해요.</p>
          </div>
        </div>
      </div>
      <main className="landing-content">
        <style>{`.policy-list-icon svg{width:24px;height:24px}.policy-highlights{padding:0;list-style:none}.policy-highlights li{display:flex;align-items:center;gap:12px}.policy-highlights strong,.policy-highlights small{display:block}.policy-copy>span{display:block}`}</style>
        <div className="content-top">
          <section className="candidate-section">
            <div className="candidate-heading"><div><small className="landing-section-kicker">내 조건을 바탕으로</small><h2>AI가 추천한 지역</h2></div><button className="candidate-shortcut" type="button" onClick={() => onNavigate("property-map-search")}>지도에서 보기</button></div>
            <div className="candidate-results"><RecommendedRegions recommendations={recommendations} onNavigate={onNavigate} onOpenRegionSearch={openRegion} /></div>
          </section>
          <MarketPriceSection onNavigate={onNavigate} recommendations={recommendations} />
          <section><div className="easy-title"><div><small className="landing-section-kicker">처음부터 입주까지</small><h2>AI가 이사 결정을 돕는 세 가지</h2></div></div><div className="easy-list"><div className="easy-item"><span className="easy-number">01</span><i className="easy-icon"><FeatureIcon type="environment" /></i><div><b>주변환경 분석</b><span>원하는 조건·위치·편의시설을<br />비교</span></div></div><div className="easy-item"><span className="easy-number">02</span><i className="easy-icon"><FeatureIcon type="contract" /></i><div><b>계약서 검토</b><span>놓친 조건은 없는지<br />안전하게 확인</span></div></div><div className="easy-item"><span className="easy-number">03</span><i className="easy-icon"><FeatureIcon type="move" /></i><div><b>입주 계획 정리</b><span>일정·비용·체크리스트로<br />한 번에 관리</span></div></div></div></section>
        </div>
        <section className="flow-row">
          <div className="flow-intro"><small className="landing-section-kicker">처음 찾는 집도 차근차근</small><b>이사 여정 한눈에 보기</b><span>동네를 고르는 순간부터 입주 준비까지, 필요한 순서를 따라가 보세요.</span></div>
          <div className="flow-step"><small>01</small><b>맞춤 주거 탐색</b><span>희망 지역과 통근 조건, 예산에 맞는 동네와 집을 함께 비교해요.</span></div>
          <div className="flow-step"><small>02</small><b>주거지원 맞춤 분석</b><span>선택한 주거지와 내 조건을 바탕으로 정책의 대상과 혜택을 확인해요.</span></div>
          <div className="flow-step"><small>03</small><b>안전한 계약</b><span>계약서 분석과 계약 전 체크리스트를 확인해요. 이사 준비는 마이페이지에서 이어가요.</span></div>
        </section>
        <div className="bottom-row"><section className="policy-banner"><div className="policy-body"><div className="policy-copy"><small className="landing-section-kicker">나에게 맞는 주거 지원</small><b>내가 받을 수 있는<br />청년 주거 혜택을 찾으세요.</b><span>지역별 월세 지원과 LH·SH 청약 정보를 확인하고, 신청 전 자격과 일정을 살펴보세요.</span><button className="policy-entry-button" type="button" onClick={() => onNavigate("support")}>주거지원 정책 보기</button></div><div className="policy-details"><ul className="policy-highlights"><li><span className="policy-list-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M3 10.5 12 3l9 7.5M5.5 9.5V21h13V9.5M9 21v-6h6v6" /></svg></span><div><strong>월세 지원</strong><small>지역별 청년 주거비 지원을 살펴봐요.</small></div></li><li><span className="policy-list-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 21V5l8-2v18M12 8h8v13M7 8h2M7 12h2M7 16h2M15 11h2M15 15h2M2 21h20" /></svg></span><div><strong>공공 주택</strong><small>LH·SH 청약 정보를 확인해요.</small></div></li><li><span className="policy-list-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="5" width="16" height="16" rx="2" /><path d="M8 3v4M16 3v4M4 10h16M8 15l2 2 5-5" /></svg></span><div><strong>신청 전 확인</strong><small>지원 대상과 접수 일정을 살펴봐요.</small></div></li></ul><p className="policy-note">지원 조건과 모집 일정은 각 공고와 공식 기관에서 최종 확인해 주세요.</p></div></div></section><section className="guide-entry"><div className="guide-entry-body"><small className="landing-section-kicker">처음이어도 어렵지 않게</small><b>이용 가이드</b><span>조건 입력부터 계약 전 점검까지,<br />서비스 이용 순서를 확인해 보세요.</span><ol className="guide-entry-steps">{guideSteps.map(([label, description], index) => <li key={label}><i>{String(index + 1).padStart(2, "0")}</i><strong>{label}</strong><small>{description}</small></li>)}</ol><button className="guide-entry-button" type="button" onClick={() => onNavigate("customer-center")}>고객센터에서 가이드 보기</button></div></section></div>
        <style>{`
          .bottom-row{grid-template-columns:1fr 1fr;align-items:start}.bottom-row>section{min-height:166px}.policy-banner{height:166px;justify-content:flex-start;gap:34px}.policy-banner>div{flex:0 1 auto}.bottom-row>section:last-child{padding:0}.candidate-heading{display:flex;align-items:start;justify-content:space-between}.candidate-heading .candidate-shortcut{margin:0;border:0;background:transparent;color:var(--color-primary-strong);font-size:12px;font-weight:800}.candidate-heading .candidate-shortcut:hover{text-decoration:underline}.area-card{font:inherit;text-align:left}.area-card:hover{border-color:var(--color-primary);background:var(--color-surface-soft)}.candidate-section{min-width:0}.candidate-section ol.area-list{margin:0;padding:0;list-style:none}.candidate-section ol.area-list>li{display:flex;flex:1;min-width:0}.candidate-section .area-card{flex-direction:column;align-items:stretch;gap:5px;width:100%;padding:12px 13px;background:var(--surface-card)}.area-card .area-rank{display:flex;align-items:center;justify-content:space-between;gap:6px;margin:0 0 2px;color:var(--color-primary-strong);font-size:12px;font-weight:900}.area-card .area-rank em{padding:2px 7px;border-radius:999px;background:var(--color-surface-soft);font-style:normal;font-size:11px;font-weight:800}.candidate-section .area-card b{font-size:14px;line-height:1.35;word-break:keep-all}.area-card .area-reasons{margin:0;line-height:1.45;word-break:keep-all}.area-card .area-price{display:block;margin-top:auto;padding-top:6px;border-top:1px solid var(--color-border);color:var(--color-text);font-size:12px;font-weight:800}.area-card-loading{min-height:88px;flex:1;background:var(--color-surface-soft)}.candidate-basis{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin:-6px 0 12px;color:var(--color-text-muted);font-size:12px}.candidate-basis-link{padding:0;border:0;background:transparent;color:var(--color-primary-strong);font-size:12px;font-weight:800}.candidate-basis-link:hover{text-decoration:underline}@media(max-width:760px){.candidate-section ol.area-list>li{min-width:200px}}@media(max-width:760px){.bottom-row>section,.policy-banner{min-height:auto;height:auto}.policy-banner{gap:20px}}
        `}</style>
        <style>{`.guide-entry-body{width:100%;min-width:0}.guide-entry-body>b{display:block;color:#252321;font-size:21px;line-height:1.1;letter-spacing:-.5px}.guide-entry-body>span{display:block;margin-top:7px;font-size:11px;line-height:1.5;color:var(--color-text-muted)}.guide-entry-steps{display:flex;flex-wrap:wrap;gap:12px;margin:20px 0 0;padding:0;list-style:none}.guide-entry-steps li{display:flex;flex-direction:column;gap:6px;color:var(--color-text-secondary);font-size:13px}.guide-entry-steps i{font-style:normal;font-weight:800;color:var(--color-primary-strong);font-size:12px}.guide-entry-steps strong,.guide-entry-steps small{display:block}.guide-entry-button{margin-top:28px;min-height:44px;padding:0 18px;border:1px solid var(--color-primary-strong);border-radius:8px;background:var(--color-primary-strong);color:#fff;font-size:15px;font-weight:800}.guide-entry-button:hover{background:var(--color-primary-hover)}.guide-entry-button:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px}`}</style>
      </main>
      <style>{`
        .housing-landing { color: #1f1e1c; background: var(--color-surface-soft); }
        .landing-hero.landing-journey-hero {
          min-height: clamp(580px, 48vw, 710px);
          grid-template-columns: minmax(0, 1.35fr) minmax(300px, .8fr);
          gap: clamp(35px, 7vw, 130px);
          padding: 65px clamp(32px, 7vw, 190px);
          background: radial-gradient(circle at 98% 0, #dad8d5 0, #eeece8 22%, transparent 49%),
            radial-gradient(circle at 55% 60%, #f3f1ee 0, transparent 55%), #f6f6f4;
        }
        .landing-journey-hero .hero-copy .eyebrow { display: inline-block; padding: 6px 13px; border-radius: 999px; background: #efeeea; color: #31302d; }
        .landing-journey-hero .hero-copy h1 { font-size: clamp(48px, 4.2vw, 76px); line-height: 1.18; letter-spacing: -.055em; }
        .landing-journey-hero .hero-copy h1 b { color: #302f2c; }
        .landing-journey-hero .hero-copy .desc { max-width: 720px; margin: 30px 0 28px; color: #6a6865; font-size: clamp(15px, 1.05vw, 18px); line-height: 1.75; }
        .landing-journey-hero .hero-actions .start { min-height: 56px; padding: 0 31px; background: #302f2c; border-color: #302f2c; box-shadow: 0 10px 24px #302f2c2a; }
        .landing-maru { gap: 18px; }
        .landing-maru img { width: min(100%, 340px); height: clamp(230px, 26vw, 365px); }
        .landing-maru-card { width: min(100%, 450px); padding: 25px 28px; border-color: #ebeae7; }
        .landing-maru-card h2 { font-size: clamp(20px, 1.4vw, 27px); }
        .landing-maru-card p { margin: 8px 0 0; font-size: 15px; }
        .landing-content { padding: 44px clamp(32px, 7vw, 190px) 35px; }
        .content-top { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: clamp(36px, 4vw, 80px); }
        .landing-content h2 { font-size: clamp(20px, 1.35vw, 25px); }
        .candidate-section .area-card { min-height: 135px; padding: 18px 20px; border: 1px solid #e7e5e2; border-radius: 16px; box-shadow: 0 8px 22px #2322200a; }
        .candidate-section ol.area-list > li:first-child .area-card { border: 2px solid #353431; }
        .area-card .area-rank { font-size: 14px; }
        .candidate-section .area-card b { font-size: 17px; }
        .area-card .area-price { font-size: 14px; }
        .easy-list { gap: 14px; }
        .easy-item { position: relative; display: flex; flex-direction: column; justify-content: center; min-height: 180px; padding: 20px 16px; border: 1px solid #e7e5e2; border-radius: 20px; background: var(--surface-card); box-shadow: 0 10px 24px #2322200a; text-align: center; }
        .easy-number { position: absolute; top: 17px; left: 18px; color: #302f2c; font-size: 17px; font-weight: 800; }
        .easy-icon { width: 68px; height: 68px; margin: 0 auto 6px; color: #353431; }
        .easy-icon svg { width: 36px; height: 36px; }
        .easy-item b { font-size: 17px; }
        .easy-item span:not(.easy-number) { font-size: 13px; line-height: 1.5; }
        .landing-hero.landing-journey-hero::before { content: ""; position: absolute; top: -270px; right: -105px; width: 650px; height: 650px; border: 1px solid #b2b0ad4d; border-radius: 50%; box-shadow: 0 0 0 65px #b2b0ad10, 0 0 0 130px #b2b0ad0c; pointer-events: none; }
        .landing-maru { position: relative; isolation: isolate; }
        .landing-maru-glow { position: absolute; z-index: -1; top: 6%; left: 50%; width: min(82%, 360px); aspect-ratio: 1; transform: translateX(-50%); border-radius: 50%; background: radial-gradient(circle, #c4c2bf70, #cfceca30 60%, transparent 72%); }
        .landing-maru-sparkle { display: none; position: absolute; z-index: 2; color: #6a6762; font-size: 27px; }
        .landing-maru-sparkle.sparkle-one { top: 16%; left: 16%; }
        .landing-maru-sparkle.sparkle-two { top: 28%; right: 12%; }
        .landing-maru-card { position: relative; padding-left: 72px; background: linear-gradient(180deg, #fafaf8, #f8f8f6); box-shadow: 0 10px 24px #5553500d; }
        .landing-maru-card-icon { position: absolute; top: 26px; left: 25px; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 9px; background: #f2f0ed; color: #373533; font-size: 20px; }
        .landing-section-kicker { display: block; margin-bottom: 4px; color: #3a3936; font-size: 12px; font-weight: 800; letter-spacing: .04em; }
        .candidate-section .area-card { transition: transform .2s ease, border-color .2s ease, box-shadow .2s ease; }
        .candidate-section .area-card:hover { transform: translateY(-3px); border-color: #b1b0ac; box-shadow: 0 14px 28px #2f2d2b1a; }
        .easy-item { transition: transform .2s ease, box-shadow .2s ease; }
        .easy-item:hover { transform: translateY(-3px); box-shadow: 0 16px 30px #2f2d2b1a; }
        .easy-icon { position: relative; }
        .easy-icon::before { content: ""; position: absolute; inset: -7px; border: 1px solid #d1d0cc; border-radius: 50%; }
        .housing-landing .flow-step::after { content: none; }
        .policy-entry-button { display: none; }
        @media (prefers-reduced-motion: reduce) { .candidate-section .area-card, .easy-item { transition: none; } }
        @media (min-width: 901px) {
          .landing-hero.landing-journey-hero { min-height: min(760px, calc(100dvh - 76px)); padding-inline: max(48px, calc((100% - 1280px) / 2)); background: var(--color-surface-soft); }
          .landing-hero.landing-journey-hero::before,
          .landing-maru-glow { display: none; }
          .landing-journey-hero .hero-copy h1 { letter-spacing: -.035em; }
          .landing-journey-hero .hero-copy .desc { color: var(--color-text-secondary); }
          .landing-journey-hero .hero-actions .start { box-shadow: none; }
          .landing-maru-card { background: linear-gradient(180deg, #fafaf8, #f8f8f6); border-color: #ebeae7; box-shadow: none; }
          .landing-content { box-sizing: border-box; width: 100%; max-width: 1376px; margin-inline: auto; display: flex; flex-direction: column; padding: 0 48px; }
          .content-top { display: contents; }
          .candidate-section { order: 1; }
          .market-section { order: 2; }
          .content-top > section:not(.candidate-section):not(.market-section) { order: 3; }
          .flow-row { order: 4; }
          .bottom-row { order: 5; }
          .content-top > section, .market-section { min-height: 0; display: flex; flex-direction: column; justify-content: center; padding-block: 64px; margin-top: 0; border-bottom: 1px solid var(--color-border); }
          .candidate-section .candidate-heading h2 { font-size: clamp(28px, 3vw, 42px); }
          .candidate-section ol.area-list { margin-top: 24px; }
          .candidate-section .area-card { min-height: 180px; }
          .candidate-section .area-card b { font-size: 20px; }
          .candidate-section .area-card .area-reasons { font-size: 14px; }
          .candidate-section .area-card .area-price { font-size: 16px; }
          .easy-title h2 { font-size: clamp(28px, 3vw, 42px); }
          .easy-list { margin-top: 28px; }
          .easy-item { min-height: 220px; border-color: var(--color-border); border-radius: 14px; background: var(--surface-card); box-shadow: none; }
          .easy-item:hover { transform: none; box-shadow: none; }
          .easy-item span:not(.easy-number) { font-size: 15px; }
          .flow-row { min-height: 0; margin: 0; padding: 64px 0; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; align-content: center; border-bottom: 1px solid var(--color-border); background: none; }
          .flow-intro { grid-column: 1 / -1; margin-bottom: 8px; }
          .flow-intro b { font-size: clamp(28px, 3vw, 42px); }
          .flow-step { min-height: 130px; padding: 22px 0 0; border-left: 0; border-top: 2px solid var(--color-border); }
          .flow-intro > span { margin-top: 12px; font-size: 16px; line-height: 1.6; }
          .flow-step { min-height: 0; }
          .flow-step small { display: block; margin-bottom: 20px; color: var(--color-primary-strong); font-size: 13px; font-weight: 800; }
          .flow-step b { font-size: 20px; }
          .flow-step span { margin-top: 10px; font-size: 15px; line-height: 1.6; }
          .bottom-row { display: grid; grid-template-columns: 1fr; gap: 0; margin: 0; }
          .bottom-row > section, .bottom-row > section:last-child { min-height: 0; height: auto; padding: 64px 0; display: flex; align-items: center; }
          .bottom-row > section:first-child { border-bottom: 1px solid var(--color-border); }
          .housing-landing .policy-banner { background: transparent; border: 0; }
          .policy-banner > .policy-body { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: center; gap: clamp(48px, 7vw, 112px); width: 100%; min-width: 0; }
          .policy-copy > span { max-width: 440px; margin-top: 16px; word-break: keep-all; }
          .policy-highlights { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; border-top: 1px solid var(--color-border); }
          .policy-highlights li { display: flex; align-items: center; gap: 18px; padding: 19px 0; border-bottom: 1px solid var(--color-border); }
          .policy-highlights .policy-list-icon { display: grid; place-items: center; flex: none; width: 48px; height: 48px; margin: 0; border-radius: 12px; background: var(--color-surface-soft); color: var(--color-primary-strong); }
          .policy-list-icon svg { width: 24px; height: 24px; }
          .policy-highlights strong, .policy-highlights small { display: block; }
          .policy-highlights strong { color: var(--color-text); font-size: 17px; }
          .policy-highlights small { margin-top: 4px; color: var(--color-text-secondary); font-size: 14px; line-height: 1.5; }
          .policy-note { margin: 16px 0 0; color: var(--color-text-muted); font-size: 12px; line-height: 1.6; }
          .policy-entry-button { display: inline-flex; align-items: center; margin-top: 24px; min-height: 44px; padding: 0 18px; border: 1px solid var(--color-primary-strong); border-radius: 8px; background: var(--color-primary-strong); color: #fff; font-size: 15px; font-weight: 800; }
          .policy-entry-button:hover { background: var(--color-primary-hover); }
          .policy-banner b, .guide-entry-body > b { font-size: clamp(28px, 3vw, 42px); line-height: 1.3; }
          .policy-banner span, .guide-entry-body > span { font-size: 16px; line-height: 1.7; }
          .guide-entry-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; margin-top: 36px; }
          .guide-entry-steps li { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 18px 0 0; border-top: 2px solid var(--color-border); border-radius: 0; background: transparent; font-size: 15px; }
          .guide-entry-steps i { font-size: 12px; }
          .guide-entry-steps strong { color: var(--color-text); font-size: 16px; }
          .guide-entry-steps small { color: var(--color-text-secondary); font-size: 13px; line-height: 1.6; }
        }
        @media (min-width: 901px) and (prefers-reduced-motion: no-preference) {
          .landing-reveal { opacity: .25; transform: translateY(20px); transition: opacity 550ms ease-out, transform 550ms ease-out; }
          .landing-reveal-visible, .landing-reveal:focus-within { opacity: 1; transform: none; }
          .landing-maru.landing-reveal-visible, .candidate-results.landing-reveal-visible, .easy-list.landing-reveal-visible { transition-delay: 80ms; }
          .flow-step:nth-of-type(3).landing-reveal-visible { transition-delay: 70ms; }
          .flow-step:nth-of-type(4).landing-reveal-visible { transition-delay: 140ms; }
          .landing-reveal-group > .market-insight, .landing-reveal-group > .market-slider-shell, .landing-reveal-group > .market-empty { opacity: .25; transform: translateY(20px); transition: opacity 550ms ease-out, transform 550ms ease-out; }
          .landing-reveal-group.landing-reveal-visible > .market-insight, .landing-reveal-group.landing-reveal-visible > .market-slider-shell, .landing-reveal-group.landing-reveal-visible > .market-empty, .landing-reveal-group > :focus-within { opacity: 1; transform: none; }
        }
        @media (max-width: 900px) {
          .content-top > .candidate-section { order: 1; }
          .content-top > section:not(.candidate-section):not(.market-section) { order: 2; }
          .content-top > .market-section { order: 3; }
          .landing-hero.landing-journey-hero { grid-template-columns: 1fr; min-height: auto; gap: 22px; padding: 48px 28px; }
          .landing-maru { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-self: auto; }
          .landing-maru img { height: 240px; }
          .content-top { grid-template-columns: 1fr; gap: 38px; }
        }
        @media (max-width: 600px) {
          .landing-maru-sparkle { display: block; }
          .landing-journey-hero .hero-copy h1 { font-size: clamp(36px, 9vw, 48px); }
          .landing-journey-hero .hero-copy .desc br { display: none; }
          .landing-maru { grid-template-columns: 1fr; }
          .landing-maru img { height: 220px; }
          .landing-content { padding: 28px 20px; }
          .easy-list { grid-template-columns: 1fr; }
          .easy-item { min-height: 155px; }
        }
      `}</style>
      <footer className="landing-footer"><strong>MOA:ON</strong><span>이용약관　 개인정보처리방침　 고객센터</span><span className="copyright">© 2026 MOA:ON. All rights reserved.</span></footer>
    </section>
  );
}

export default LandingPage;
