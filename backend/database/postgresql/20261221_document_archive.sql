-- 기존 review_summary가 있는 구버전 DB 전용. 새 schema.sql 또는 reset.sql 실행 후에는 적용하지 않는다.
-- PostgreSQL 19. 기존 요약 데이터가 존재하면 별도 검증 후 이행한다.
BEGIN;
SET LOCAL lock_timeout = '5s';
LOCK TABLE public.document_reviews, public.checklist_items IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM public.document_reviews WHERE review_summary IS NOT NULL) THEN
        RAISE EXCEPTION 'Review existing summaries before conversion';
    END IF;
END $$;

ALTER TABLE public.document_reviews RENAME COLUMN review_summary TO recognition_result;
ALTER TABLE public.document_reviews
    ALTER COLUMN recognition_result TYPE jsonb USING recognition_result::jsonb,
    ADD COLUMN document_type varchar(40) NOT NULL DEFAULT 'UNKNOWN',
    ADD COLUMN masked_file bytea,
    ADD COLUMN previous_document_id bigint,
    ADD CONSTRAINT uq_document_owner_file UNIQUE (user_id, stored_file_name),
    ADD CONSTRAINT uq_document_owner_id UNIQUE (user_id, document_review_id),
    ADD CONSTRAINT fk_previous_owned FOREIGN KEY (user_id, previous_document_id)
        REFERENCES public.document_reviews(user_id, document_review_id) ON DELETE RESTRICT,
    ADD CONSTRAINT uq_document_successor UNIQUE (previous_document_id),
    ADD CONSTRAINT chk_document_predecessor CHECK (previous_document_id < document_review_id),
    ADD CONSTRAINT chk_masked_document CHECK (masked_file IS NULL OR
        (octet_length(masked_file) BETWEEN 1 AND 10485760 AND file_size = octet_length(masked_file)
         AND recognition_result IS NOT NULL AND (recognition_result #>> '{verification,confirmed}') IS NOT DISTINCT FROM 'true'));

ALTER TABLE public.checklist_items
    ADD COLUMN analysis_status varchar(20),
    ADD COLUMN analysis_result jsonb;
COMMIT;
