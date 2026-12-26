-- For hosts that run several short-lived servers at once, such as Vercel. The running match lives in one row that
-- every server locks before changing it, so all of them agree on what happened and in which order.

CREATE TABLE shadows.live (
  id               integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  match_id         text NOT NULL,
  version          bigint NOT NULL,
  -- Compressed JSON: the match state, recent answers and notices, and who is connected to which server.
  data             bytea NOT NULL,
  content_version  integer NOT NULL,
  content          jsonb NOT NULL,
  -- When a server last looked after the match, in milliseconds.
  saved_ms         double precision NOT NULL
);

CREATE TABLE shadows.login_failures (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  address_hash  text NOT NULL,
  at            timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_failures_by_address ON shadows.login_failures (address_hash, at);

ALTER TABLE shadows.live ENABLE ROW LEVEL SECURITY;
ALTER TABLE shadows.login_failures ENABLE ROW LEVEL SECURITY;
