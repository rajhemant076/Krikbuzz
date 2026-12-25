-- Recover exhausted attempts and pre-commentary simulator deliveries.
DROP INDEX IF EXISTS commentary_due;
CREATE INDEX commentary_pending ON commentary(seq DESC) WHERE line IS NULL;
CREATE TABLE commentary_templates (
  outcome text PRIMARY KEY,
  variants jsonb NOT NULL
);
INSERT INTO commentary(match_id,seq)
SELECT match_id,seq FROM balls WHERE event IS NOT NULL
ON CONFLICT DO NOTHING;
