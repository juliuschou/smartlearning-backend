-- Preserve confirmed TEAM arrangements when an authorized pre-scoring
-- unlock/rebuild creates a new active arrangement.
ALTER TABLE app.session_team
  ADD COLUMN is_active boolean NOT NULL DEFAULT TRUE;

ALTER TABLE app.session_team
  DROP CONSTRAINT uq_team_no,
  DROP CONSTRAINT uq_team_name;

CREATE UNIQUE INDEX uq_team_no_active
  ON app.session_team (session_id, team_no)
  WHERE is_active;

CREATE UNIQUE INDEX uq_team_name_active
  ON app.session_team (session_id, name)
  WHERE is_active;

COMMENT ON COLUMN app.session_team.is_active IS
  'Whether this is the current team arrangement; inactive rows preserve prior confirmed grouping history.';
