CREATE TABLE push_subscriptions (
  endpoint text PRIMARY KEY CHECK (length(endpoint) BETWEEN 20 AND 2048),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  match_id text NOT NULL DEFAULT 'demo' REFERENCES matches(id) ON DELETE CASCADE,
  p256dh text NOT NULL CHECK (length(p256dh) BETWEEN 20 AND 256),
  auth text NOT NULL CHECK (length(auth) BETWEEN 8 AND 256),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0)
);
CREATE INDEX push_by_match ON push_subscriptions(match_id);
CREATE INDEX push_by_user ON push_subscriptions(user_id) WHERE user_id IS NOT NULL;
