-- Only category indices are reusable. Never cache scores or player names.
CREATE TABLE recap_plans (
  scenario text PRIMARY KEY,
  selection jsonb NOT NULL
);
CREATE TABLE recap_capacity (
  model text PRIMARY KEY,
  available_at timestamptz NOT NULL
);
