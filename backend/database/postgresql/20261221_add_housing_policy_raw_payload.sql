-- 정책 원본 JSONB 저장(원본 정책 정보 저장)

ALTER TABLE public.housing_policies
ADD COLUMN raw_payload JSONB;