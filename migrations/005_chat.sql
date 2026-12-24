CREATE TABLE chat (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 match_id text NOT NULL REFERENCES matches(id),
 user_id uuid NOT NULL REFERENCES users(id),
 body text NOT NULL CHECK (length(body) BETWEEN 1 AND 400),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX chat_recent ON chat(match_id,id DESC);
CREATE TABLE chat_attempts (
 user_id uuid REFERENCES users(id) ON DELETE CASCADE,
 attempted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX attempts_by_user ON chat_attempts(user_id,attempted_at);
