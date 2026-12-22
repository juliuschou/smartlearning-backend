-- Keep M06 mode locking in the same transaction that opens a scored question.
-- M07 opens a question by changing session_question.control_status to OPEN;
-- this trigger makes the activity lock visible atomically with that transition.
CREATE FUNCTION app.lock_activity_mode_on_scored_question_open()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.control_status = 'OPEN'::app.question_control_status_e
     AND NEW.question_type IN (
       'SINGLE_CHOICE'::app.question_type_e,
       'MULTIPLE_CHOICE'::app.question_type_e
     ) THEN
    UPDATE app.teaching_session
    SET first_scoring_opened = TRUE,
        mode_locked = TRUE,
        grouping_locked = CASE
          WHEN grouping_mode = 'TEAM'::app.grouping_mode_e THEN TRUE
          ELSE grouping_locked
        END,
        updated_at = statement_timestamp()
    WHERE id = NEW.session_id
      AND first_scoring_opened = FALSE;

    IF FOUND THEN
      UPDATE app.session_team
      SET locked_at = COALESCE(locked_at, statement_timestamp()),
          updated_at = statement_timestamp()
      WHERE session_id = NEW.session_id
        AND is_active;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER tr_lock_activity_mode_on_scored_question_open
AFTER INSERT OR UPDATE OF control_status ON app.session_question
FOR EACH ROW
WHEN (
  NEW.control_status = 'OPEN'::app.question_control_status_e
  AND NEW.question_type IN (
    'SINGLE_CHOICE'::app.question_type_e,
    'MULTIPLE_CHOICE'::app.question_type_e
  )
)
EXECUTE FUNCTION app.lock_activity_mode_on_scored_question_open();
