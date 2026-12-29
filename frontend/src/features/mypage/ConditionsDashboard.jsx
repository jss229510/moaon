// 마이페이지 "내 이사 조건" 화면입니다.
import React from "react";
import { FaArrowRight, FaChevronRight, FaClipboardList, FaPen, FaSlidersH } from "react-icons/fa";
import MyEmptyState from "./MyEmptyState";
import { formatRegionShort } from "../../utils/conditionsStore";
import { SKIPPED, buildConditionRows } from "../onboarding/conditionRows";
import { formatManwon } from "../onboarding/format";

function ConditionCostSnapshot({ conditions, profile }) {
  const rent =
    conditions.dealType === "전세" ? 0 : (conditions.rentBudget ?? 0);
  const maintenance = 7;
  const commute = conditions.maxCommute;
  const transport =
    commute === null ? 8 : commute <= 30 ? 6 : commute <= 50 ? 8 : 11;
  // 월 평균 지출을 입력했으면(식비·교통비·통신비·구독 포함) 그 값을, 아니면 기본 추정치를 쓴다
  const livingInput = conditions.monthlyExpense?.total ?? null;
  const living = livingInput ?? 40 + transport + 26;
  const total = rent + maintenance + living;
  const income = conditions.income?.amount || Number(profile.income) || 250;
  const rate = Math.min(Math.round((total / income) * 100), 100);
  const basis = `${conditions.income ? "입력한 월 소득" : "계정 정보의 월 소득"}과 ${livingInput !== null ? "입력한 월 지출·월세" : "월세·통근 조건"}을 기준으로 계산했어요.`;
  return (
    <section className="condition-cost-snapshot">
      <div>
        <h3>내 조건 기반 간이 생활비</h3>
        <p>{basis}</p>
        <div className="condition-cost-breakdown">
          <span>
            주거비<b>{rent + maintenance}만원</b>
          </span>
          <span>
            {livingInput !== null ? "생활비" : "교통비"}
            <b>{livingInput !== null ? living : transport}만원</b>
          </span>
          <span>
            예상 총지출<b>{total}만원</b>
          </span>
        </div>
      </div>
      <div className="condition-cost-rate" style={{ "--rate": rate }}>
        <b>{rate}%</b>
        <small>지출 비율</small>
      </div>
    </section>
  );
}

export default function ConditionsDashboard({ conditions, userProfile, onEdit, onNavigate }) {
  if (!conditions) {
    return (
      <MyEmptyState card icon={FaClipboardList} title="아직 입력한 이사 조건이 없어요" description="희망 지역, 예산, 방 구조 같은 기본 정보를 입력하면 여기에 보이고 매물 추천에도 반영돼요." actionLabel="기본 정보 입력하기" onAction={() => onNavigate("onboarding")} />
    );
  }
  const rows = buildConditionRows(conditions);
  const answered = rows.filter(
    (row) => row.value && row.value !== SKIPPED,
  ).length;
  const area = conditions.targetRegions.length
    ? conditions.targetRegions.map(formatRegionShort).join(", ")
    : formatRegionShort(conditions.region);
  const budget =
    conditions.dealType === "전세"
      ? `전세 보증금 ${formatManwon(conditions.depositBudget) || "-"} 이하`
      : `보증금 ${formatManwon(conditions.depositBudget) || "-"} · 월세 ${formatManwon(conditions.rentBudget) || "-"} 이하`;

  return (
    <section className="my-panel my-conditions-panel">
      <div className="my-condition-head">
        <div>
          <p>
            로그인 후 입력한 기본 정보예요. [수정]으로 고치면 매물 추천에도 함께
            반영돼요.
          </p>
        </div>
      </div>
      <dl>
        {rows.map((row) => (
          <div key={row.stepId}>
            <dt className="shrink-0 basis-28 break-keep md:basis-auto">
              {row.label}
            </dt>
            <dd className="flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1 text-right break-keep">
              <span
                className={
                  !row.value
                    ? "text-danger-600"
                    : row.value === SKIPPED
                      ? "font-medium text-ink-500"
                      : ""
                }
              >
                {row.value || "입력이 필요해요"}
              </span>
              <button
                type="button"
                aria-label={`${row.label} 수정`}
                onClick={() => onEdit(row.stepId)}
                className="condition-edit-btn my-btn-own"
              >
                <FaPen aria-hidden="true" />
                수정
              </button>
            </dd>
          </div>
        ))}
      </dl>
      <div className="my-condition-insights">
        <article>
          <span>조건 입력 완성도</span>
          <b>
            {answered} / {rows.length}
          </b>
          <i>
            <em style={{ width: `${(answered / rows.length) * 100}%` }} />
          </i>
          <small>
            {answered === rows.length
              ? "추천에 쓰는 조건을 모두 입력했어요."
              : "건너뛴 항목을 입력하면 추천 정확도가 높아져요."}
          </small>
        </article>
      </div>
      <ConditionCostSnapshot conditions={conditions} profile={userProfile} />
      <article className="my-condition-recommend">
        <div>
          <span>현재 조건 기준 추천</span>
          <b>
            {area} {conditions.roomTypes.join("·")}
          </b>
          <small>
            {budget}
            {conditions.maxCommute !== null
              ? ` · 출퇴근 ${conditions.maxCommute}분 이내`
              : ""}
          </small>
        </div>
        <button
          type="button"
          className="condition-recommend-btn my-btn-own"
          onClick={() => onNavigate("property-recommendations")}
        >
          추천 매물 보기
          <FaArrowRight aria-hidden="true" />
        </button>
      </article>
      <button
        className="condition-more-link my-btn-own"
        type="button"
        onClick={() => onNavigate("property-map-search")}
      >
        <FaSlidersH aria-hidden="true" />
        상세 매물 조건에서 이어서 설정하기
        <FaChevronRight aria-hidden="true" />
      </button>
    </section>
  );
}
