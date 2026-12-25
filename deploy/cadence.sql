-- Run inside Postgres after 16 minutes with no web visitors.
-- Include both ends of the observation window so an idle tail fails too.
WITH times AS (
  SELECT (event->>'createdAtMs')::bigint AS ms
  FROM balls WHERE match_id='demo' AND event IS NOT NULL
  ORDER BY seq DESC LIMIT 1000
), bounds AS (
  SELECT floor(extract(epoch FROM now())*1000)::bigint AS finish
), samples AS (
  SELECT ms FROM times,bounds WHERE ms BETWEEN finish-960000 AND finish
  UNION ALL SELECT finish FROM bounds
  UNION ALL SELECT finish-960000 FROM bounds
), gaps AS (
  SELECT ms-lag(ms) OVER (ORDER BY ms) AS gap FROM samples
)
SELECT count(*)-2 AS deliveries, max(gap) AS max_gap_ms, max(gap)<=3000 AS cadence_passed
FROM gaps;
