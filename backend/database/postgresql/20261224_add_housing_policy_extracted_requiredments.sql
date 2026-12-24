-- LLM으로 추출한 입주 자격, 제출 서류 및 출처

ALTER TABLE public.housing_policies
ADD COLUMN IF NOT EXISTS extracted_requirements JSONB;