CREATE TABLE admin_accounts (
    admin_id smallint PRIMARY KEY DEFAULT 1 CHECK (admin_id = 1),
    email varchar(255) NOT NULL UNIQUE,
    password_hash varchar(255) NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
