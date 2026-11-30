BEGIN;

ALTER TABLE public.housing_conditions
    ALTER COLUMN household_type DROP NOT NULL,
    ALTER COLUMN desired_area DROP NOT NULL,
    ADD COLUMN birth_date DATE,
    ADD COLUMN current_sido VARCHAR(30),
    ADD COLUMN current_sigungu VARCHAR(50),
    ADD COLUMN income_amount BIGINT,
    ADD COLUMN income_basis VARCHAR(20),
    ADD COLUMN monthly_expense_total BIGINT,
    ADD COLUMN lives_apart VARCHAR(20),
    ADD COLUMN homeless VARCHAR(20),
    ADD COLUMN optional_consent_at TIMESTAMPTZ;

ALTER TABLE public.notification_settings
    ADD COLUMN rent_notice_enabled BOOLEAN,
    ADD COLUMN checklist_notice_enabled BOOLEAN,
    ADD COLUMN threshold_percent SMALLINT,
    ADD COLUMN region_scope VARCHAR(20),
    ADD COLUMN email_enabled BOOLEAN,
    ADD COLUMN push_enabled BOOLEAN,
    ADD COLUMN quiet_hours VARCHAR(30);

ALTER TABLE public.move_checklist_items
    ADD COLUMN client_item_id VARCHAR(100),
    ADD COLUMN due_offset_days SMALLINT,
    ADD COLUMN memo TEXT,
    ADD COLUMN link_target VARCHAR(100),
    ADD COLUMN is_region_related BOOLEAN;

ALTER TABLE public.housing_policies
    ADD COLUMN source_code VARCHAR(30),
    ADD COLUMN external_policy_id VARCHAR(500),
    ADD CONSTRAINT housing_policies_source_external_key UNIQUE (source_code, external_policy_id);

ALTER TABLE public.inquiries
    ADD COLUMN client_inquiry_id VARCHAR(100),
    ADD CONSTRAINT inquiries_user_client_key UNIQUE (user_id, client_inquiry_id);

ALTER TABLE public.document_reviews
    ADD COLUMN client_contract_id VARCHAR(100);

COMMIT;
