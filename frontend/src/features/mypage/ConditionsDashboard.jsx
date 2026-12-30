// 마이페이지 "내 이사 조건" 화면입니다.
import React from "react";
import { FaArrowRight, FaChevronRight, FaClipboardList, FaPen, FaSlidersH } from "react-icons/fa";
import MyEmptyState from "./MyEmptyState";
import { formatRegionShort } from "../../utils/conditionsStore";
import { SKIPPED, buildConditionRows } from "../onboarding/conditionRows";
import { formatManwon } from "../onboarding/format";

function ConditionCostSnapshot({ conditions, profile, onEdit }) {
  const rent =
    conditions.dealType === "전세" ? 0 : (conditions.rentBudget ?? 0);
  const maintenance = 7;
  const commute = conditions.maxCommute;
  const transport =
    commute === null ? 8 : commute <= 30 ? 6 : commute <= 50 ? 8 : 11;
  // 월 평균 지출을 입력했으면(식비·교통비·통신비·구독 포함) 그 값을, 아니면 기본 추정치를 쓴다
  const livingInput = conditions.monthlyExpense?.total ?? null;
  const otherLiving = 66; // 식비·통신비 등의 추정치
  const living = livingInput ?? transport + otherLiving;
  const total = rent + maintenance + living;
  const income = conditions.income?.amount || Number(profile.income) || null;
  // 소득을 모르면 지출 비율을 계산하지 않습니다(임의의 소득으로 계산하지 않습니다).
  const rate = income ? Math.min(Math.round((total / income) * 100), 100) : null;
  const incomeSource = conditions.income ? "입력한 월 소득" : income ? "계정 정보의 월 소득" : null;
  const basis = `${[incomeSource, livingInput !== null && "입력한 월 지출", rent > 0 && "월세 예산"].filter(Boolean).join("·") || "추정값"} 기준이에요. ${livingInput !== null ? "관리비 7만원은" : "관리비 7만원과 교통비·그 외 생활비는"} 추정값이라 실제와 다를 수 있어요.`;
  return (
    <section className="condition-cost-snapshot">
      <div>
        <h3>내 조건 기반 간이 생활비</h3>
        <p>{basis}</p>
        <div className="condition-cost-breakdown">
          <span>
            주거비<b>{rent + maintenance}만원</b>
          </span>
          {livingInput !== null ? (
            <span>
              생활비<b>{living}만원</b>
            </span>
          ) : (
            <>
              <span>
                교통비(추정)<b>{transport}만원</b>
              </span>
              <span>
                그 외 생활비(추정)<b>{otherLiving}만원</b>
              </span>
            </>
          )}
          <span>
            예상 총지출<b>{total}만원</b>
          </span>
        </div>
      </div>
      {rate !== null ? (
        <div className="condition-cost-rate" style={{ "--rate": rate }}>
          <b>{rate}%</b>
          <small>지출 비율</small>
        </div>
      ) : (
        <button
          type="button"
          className="condition-edit-btn my-btn-own"
          onClick={() => onEdit(conditions.optionalConsent === "agreed" ? "income" : "consent")}
        >
          월 소득 입력하고 비율 보기
        </button>
      )}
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
      <ConditionCostSnapshot conditions={conditions} profile={userProfile} onEdit={onEdit} />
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
