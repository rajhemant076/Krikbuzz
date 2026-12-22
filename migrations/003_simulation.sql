ALTER TABLE matches ADD COLUMN state jsonb,
  ADD COLUMN next_due timestamptz NOT NULL DEFAULT now();
ALTER TABLE balls ADD COLUMN event jsonb,
  ADD CONSTRAINT consistent_delivery CHECK (
    event IS NULL OR event @> jsonb_build_object('seq',seq,'runs',runs,'legal',legal,'wicket',wicket)
  );
CREATE INDEX balls_innings ON balls (match_id, (event->>'gameNo'), (event->>'innings'),seq);
