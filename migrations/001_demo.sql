CREATE TABLE matches (
 id text PRIMARY KEY,
 home text NOT NULL, away text NOT NULL,
 status text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting','live','finished')),
 last_seq integer NOT NULL DEFAULT 0 CHECK (last_seq >= 0),
 runs integer NOT NULL DEFAULT 0 CHECK (runs >= 0),
 wickets integer NOT NULL DEFAULT 0 CHECK (wickets BETWEEN 0 AND 10),
 legal_balls integer NOT NULL DEFAULT 0 CHECK (legal_balls >= 0),
 innings integer NOT NULL DEFAULT 1,
 overs_limit integer NOT NULL DEFAULT 5
);
CREATE TABLE balls (
 match_id text REFERENCES matches(id),
 seq integer CHECK (seq > 0),
 runs integer NOT NULL CHECK (runs >= 0),
 legal boolean NOT NULL,
 wicket boolean NOT NULL,
 PRIMARY KEY (match_id,seq)
);
INSERT INTO matches(id,home,away) VALUES ('demo','India','Australia');
