-- INC-5 (slow reporting): reporting needs "furthest stage reached" and "last stage change" per opportunity.
-- Computing them from opportunity_stage_history per request was fragile (plan depends on table statistics).
-- Maintain them at write time with a trigger so every write path (API, automation, SQL) stays consistent.
ALTER TABLE opportunities ADD COLUMN max_stage_position integer, ADD COLUMN stage_changed_at timestamptz;

CREATE FUNCTION cs_opportunity_stage_summary() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE pos integer;
BEGIN
  SELECT position INTO pos FROM pipeline_stages WHERE id = NEW.stage_id;
  IF TG_OP = 'INSERT' THEN
    NEW.max_stage_position := pos; NEW.stage_changed_at := now();
  ELSIF NEW.stage_id <> OLD.stage_id THEN
    NEW.max_stage_position := GREATEST(COALESCE(OLD.max_stage_position, 0), pos); NEW.stage_changed_at := now();
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER opportunities_stage_summary BEFORE INSERT OR UPDATE OF stage_id ON opportunities
  FOR EACH ROW EXECUTE FUNCTION cs_opportunity_stage_summary();

UPDATE opportunities o SET
  max_stage_position = COALESCE((SELECT max(ps.position) FROM opportunity_stage_history h JOIN pipeline_stages ps ON ps.id = h.to_stage_id WHERE h.opportunity_id = o.id),
                                (SELECT position FROM pipeline_stages WHERE id = o.stage_id)),
  stage_changed_at = COALESCE((SELECT max(changed_at) FROM opportunity_stage_history h WHERE h.opportunity_id = o.id), o.created_at);
