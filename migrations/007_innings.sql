CREATE TABLE innings_recaps (
 match_id text NOT NULL,
 game_no integer NOT NULL,
 innings integer NOT NULL CHECK (innings IN (1,2)),
 seq integer NOT NULL,
 due timestamptz DEFAULT clock_timestamp(),
 attempts integer NOT NULL DEFAULT 0,
 recap jsonb,
 PRIMARY KEY(match_id,game_no,innings),
 FOREIGN KEY(match_id,seq) REFERENCES balls(match_id,seq)
);
CREATE INDEX recaps_latest ON innings_recaps(match_id,seq DESC);
CREATE INDEX recaps_due ON innings_recaps(due) WHERE due IS NOT NULL;
CREATE INDEX IF NOT EXISTS balls_innings ON balls(match_id,(event->>'gameNo'),(event->>'innings'),seq);
