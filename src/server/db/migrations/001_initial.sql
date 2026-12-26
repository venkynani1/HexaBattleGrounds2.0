-- Everything lives in its own schema. Hosted Postgres services such as Supabase publish the "public" schema through
-- a web API, and these tables hold floor plans, station codes and sessions. Row-level security is switched on as a
-- second barrier: only the server's own role, which owns the tables, can read them.

CREATE TABLE shadows.campus (
  id          integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name        text NOT NULL,
  sample      boolean NOT NULL DEFAULT false,
  revision    integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shadows.buildings (
  id       text PRIMARY KEY,
  name     text NOT NULL,
  code     text NOT NULL,
  outdoor  boolean NOT NULL,
  sort     integer NOT NULL
);

CREATE TABLE shadows.floors (
  id           text PRIMARY KEY,
  building_id  text NOT NULL REFERENCES shadows.buildings ON DELETE CASCADE,
  name         text NOT NULL,
  aspect       double precision NOT NULL,
  sort         integer NOT NULL
);

-- Kept apart from floors, so that saving the map never rewrites the images.
CREATE TABLE shadows.floor_plans (
  floor_id    text PRIMARY KEY,
  mime        text NOT NULL,
  bytes       bytea NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shadows.zones (
  id              text PRIMARY KEY,
  floor_id        text NOT NULL REFERENCES shadows.floors ON DELETE CASCADE,
  name            text NOT NULL,
  kind            text NOT NULL CHECK (kind IN ('play', 'restricted')),
  polygon         jsonb NOT NULL,
  combat          boolean NOT NULL,
  spawn           boolean NOT NULL,
  core            boolean NOT NULL,
  closes_at_ring  integer NOT NULL,
  sort            integer NOT NULL,
  CHECK (kind = 'play' OR NOT (combat OR spawn OR core))
);

CREATE TABLE shadows.checkpoints (
  id       text PRIMARY KEY,
  zone_id  text NOT NULL REFERENCES shadows.zones ON DELETE CASCADE,
  label    text NOT NULL,
  x        double precision NOT NULL,
  y        double precision NOT NULL,
  enabled  boolean NOT NULL,
  loot     boolean NOT NULL,
  geo      jsonb,
  sort     integer NOT NULL
);

-- The secret behind each printed station QR. Survives map edits, so posters stay valid until codes are changed on purpose.
CREATE TABLE shadows.checkpoint_codes (
  checkpoint_id  text PRIMARY KEY,
  code           text NOT NULL UNIQUE,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE shadows.missions (
  id              text PRIMARY KEY,
  checkpoint_id   text NOT NULL REFERENCES shadows.checkpoints ON DELETE CASCADE,
  type            text NOT NULL,
  title           text NOT NULL,
  brief           text NOT NULL,
  points          integer NOT NULL,
  min_present     integer NOT NULL,
  time_limit_sec  integer NOT NULL,
  difficulty      integer NOT NULL,
  enabled         boolean NOT NULL,
  question        text NOT NULL,
  answers         jsonb NOT NULL,
  route           jsonb NOT NULL,
  sort            integer NOT NULL
);

CREATE TABLE shadows.badge_tags (
  number  integer PRIMARY KEY,
  code    text NOT NULL UNIQUE
);

CREATE TABLE shadows.matches (
  id          text PRIMARY KEY,
  code        text NOT NULL,
  status      text NOT NULL,
  state       jsonb NOT NULL,
  -- The campus, codes and badges as they were when the match started.
  content     jsonb,
  results     jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  saved_at    timestamptz NOT NULL DEFAULT now(),
  ended_at    timestamptz
);
-- At most one match can be open at a time.
CREATE UNIQUE INDEX one_open_match ON shadows.matches ((true)) WHERE status <> 'ended';

CREATE TABLE shadows.match_events (
  seq       bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id  text NOT NULL REFERENCES shadows.matches ON DELETE CASCADE,
  clock_ms  bigint NOT NULL,
  at        timestamptz NOT NULL DEFAULT now(),
  type      text NOT NULL,
  audience  jsonb NOT NULL,
  text      text NOT NULL,
  data      jsonb
);
CREATE INDEX match_events_by_match ON shadows.match_events (match_id, seq);

CREATE TABLE shadows.player_sessions (
  token_hash  text PRIMARY KEY,
  match_id    text NOT NULL REFERENCES shadows.matches ON DELETE CASCADE,
  player_id   text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX player_sessions_by_player ON shadows.player_sessions (match_id, player_id);

CREATE TABLE shadows.host_sessions (
  token_hash  text PRIMARY KEY,
  expires_at  timestamptz NOT NULL
);

CREATE TABLE shadows.audit_log (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at      timestamptz NOT NULL DEFAULT now(),
  action  text NOT NULL,
  detail  jsonb NOT NULL
);

DO $$
DECLARE t text;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'shadows' LOOP
    EXECUTE format('ALTER TABLE shadows.%I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
