CREATE TABLE ball_archives (
  match_id text REFERENCES matches(id),
  first_seq integer CHECK (first_seq > 0),
  last_seq integer NOT NULL CHECK (last_seq >= first_seq),
  payload bytea NOT NULL,
  PRIMARY KEY(match_id, first_seq),
  UNIQUE(match_id, last_seq)
);
