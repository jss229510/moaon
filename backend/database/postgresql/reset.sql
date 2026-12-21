-- DESTRUCTIVE: remove all MOAON project data and rebuild from schema.sql.
-- psql only. Back up first and pass -v confirm_reset=<target database name>.
\set ON_ERROR_STOP on
\if :{?confirm_reset}
\else
    \set confirm_reset ''
\endif

BEGIN;
SET LOCAL lock_timeout = '5s';
SELECT pg_catalog.set_config('moaon.reset_target', :'confirm_reset', true);
DO $guard$
BEGIN
    IF current_database() IN ('postgres', 'template0', 'template1')
        OR current_database() <> current_setting('moaon.reset_target') THEN
        RAISE EXCEPTION 'Pass -v confirm_reset=<target database name> for a project database';
    END IF;
END
$guard$;

-- One explicit list. External dependencies must abort the transaction.
DROP TABLE IF EXISTS
    public.moaon_walking_estimate,
    public.moaon_walking_snapshot,
    public.inquiries,
    public.community_post_helpfuls,
    public.community_comments,
    public.community_posts,
    public.saved_policies,
    public.policy_regions,
    public.housing_policies,
    public.move_checklist_items,
    public.journey_home_tasks,
    public.journey_homes,
    public.journey_regions,
    public.journey_plans,
    public.comparison_items,
    public.comparison_regions,
    public.comparison_histories,
    public.recommendation_regions,
    public.recommendations,
    public.condition_target_regions,
    public.condition_room_types,
    public.housing_conditions,
    public.favorites,
    public.regions,
    public.checklist_items,
    public.document_reviews,
    public.admin_accounts,
    public.notification_settings,
    public.user_states,
    public.social_accounts,
    public.users
RESTRICT;

\ir schema.sql
COMMIT;
