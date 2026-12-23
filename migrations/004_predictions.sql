CREATE TABLE predictions (
  match_id text NOT NULL REFERENCES matches(id),
  game_no integer NOT NULL CHECK (game_no > 0),
  innings integer NOT NULL CHECK (innings IN (1,2)),
  over_no integer NOT NULL CHECK (over_no > 0),
  user_id uuid NOT NULL REFERENCES users(id),
  bucket text NOT NULL CHECK (bucket IN ('0-5','6-10','11+')),
  accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','scored','void')),
  points integer CHECK (points IN (0,3,10)),
  actual_runs integer CHECK (actual_runs >= 0),
  settled_seq integer,
  PRIMARY KEY(match_id,game_no,innings,over_no,user_id),
  CHECK ((state='pending') = (settled_seq IS NULL)),
  CHECK ((state='scored') = (points IS NOT NULL)),
  CHECK ((state='scored') = (actual_runs IS NOT NULL))
);
