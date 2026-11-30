ALTER TABLE public.users
    ADD COLUMN login_id VARCHAR(40) NOT NULL,
    ADD CONSTRAINT users_login_id_key UNIQUE (login_id);
