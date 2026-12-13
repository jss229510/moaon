-- Residential walking estimates from sources that permit offline reuse.
-- Each snapshot binds results to the exact point catalog, source data, and routing method.
CREATE TABLE IF NOT EXISTS moaon_walking_snapshot (
    snapshot_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    catalog_sha256 varchar(64) NOT NULL CHECK (catalog_sha256 ~ '^[0-9a-f]{64}$'),
    source_key text NOT NULL CHECK (length(trim(source_key)) > 0),
    source_url text NOT NULL CHECK (length(trim(source_url)) > 0),
    source_as_of timestamptz NOT NULL,
    routing_version text NOT NULL CHECK (length(trim(routing_version)) > 0),
    collected_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (catalog_sha256, source_key, source_as_of, routing_version)
);

CREATE TABLE IF NOT EXISTS moaon_walking_estimate (
    snapshot_id bigint NOT NULL REFERENCES moaon_walking_snapshot(snapshot_id),
    region_code varchar(10) NOT NULL CHECK (region_code ~ '^[0-9]{10}$'),
    sample_size smallint NOT NULL CHECK (sample_size IN (10, 20)),
    point_id text NOT NULL CHECK (split_part(point_id, '-', 1) = region_code),
    preference_key text NOT NULL CHECK (length(trim(preference_key)) > 0),
    variant_key text NOT NULL DEFAULT 'default' CHECK (length(trim(variant_key)) > 0),
    lookup_status text NOT NULL CHECK (lookup_status IN ('AVAILABLE', 'NO_MAPPED_FACILITY', 'UNROUTABLE')),
    walking_seconds integer CHECK (walking_seconds >= 0),
    walking_meters integer CHECK (walking_meters >= 0),
    destination_ref text,
    PRIMARY KEY (snapshot_id, region_code, sample_size, preference_key, variant_key, point_id),
    CHECK (
        (lookup_status = 'AVAILABLE' AND walking_seconds IS NOT NULL AND walking_meters IS NOT NULL
            AND destination_ref IS NOT NULL AND length(trim(destination_ref)) > 0)
        OR
        (lookup_status <> 'AVAILABLE' AND walking_seconds IS NULL AND walking_meters IS NULL
            AND destination_ref IS NULL)
    )
);

