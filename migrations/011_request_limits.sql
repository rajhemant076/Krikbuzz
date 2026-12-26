CREATE TABLE request_limits (
  identity_hash text PRIMARY KEY,
  hits integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX request_limits_expiry ON request_limits(expires_at);
