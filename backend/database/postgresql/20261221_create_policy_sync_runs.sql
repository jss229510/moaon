-- 처음 들어온 사용자가 정책 쪽을 이용하면 api 긁어오는 것 부터 저장까지. 하루 한번 만 실행되게끔
-- 관리해주는 테이블

CREATE TABLE public.policy_sync_runs (
    source_code VARCHAR(30) NOT NULL,
    sync_date DATE NOT NULL,
    status VARCHAR(20) NOT NULL,
    policy_count INTEGER,
    started_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    finished_at TIMESTAMPTZ,

    PRIMARY KEY (source_code, sync_date),

    CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED'))
);