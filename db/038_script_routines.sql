BEGIN;
-- Scheduled commands (docs/scheduled-routines.md, journal 215). Additive. A routine with a
-- command runs it on Chief's machine at each occurrence, with no model turn; on_output says
-- what a non-empty output does: 'send' it to the owner as it is, or 'wake' Chief with it.
ALTER TABLE agent_routines ADD COLUMN IF NOT EXISTS command text;
ALTER TABLE agent_routines ADD COLUMN IF NOT EXISTS on_output text NOT NULL DEFAULT 'wake'
 CHECK(on_output IN ('send','wake'));
-- What an occurrence left behind without a delivery: a command's exit code and output, or the
-- one-line note of a run that finished with nothing to report.
ALTER TABLE routine_occurrences ADD COLUMN IF NOT EXISTS command text;
ALTER TABLE routine_occurrences ADD COLUMN IF NOT EXISTS exit_code integer;
ALTER TABLE routine_occurrences ADD COLUMN IF NOT EXISTS output text;
ALTER TABLE routine_occurrences ADD COLUMN IF NOT EXISTS finished_at timestamptz;
INSERT INTO runtime_migrations(version) VALUES(38) ON CONFLICT DO NOTHING;
COMMIT;
