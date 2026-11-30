BEGIN;

CREATE TABLE public.user_states (
    user_id BIGINT NOT NULL REFERENCES public.users(user_id),
    state_key VARCHAR(40) NOT NULL,
    value JSONB NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, state_key)
);

COMMIT;
