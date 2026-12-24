CREATE TABLE commentary (
 match_id text NOT NULL,
 seq integer NOT NULL,
 attempts integer NOT NULL DEFAULT 0,
 due timestamptz NOT NULL DEFAULT clock_timestamp(),
 line text,
 PRIMARY KEY(match_id,seq),
 FOREIGN KEY(match_id,seq) REFERENCES balls(match_id,seq)
);
CREATE INDEX commentary_due ON commentary(due) WHERE line IS NULL AND attempts<3;
