-- Approvals, capacities and directions for places, drafts and earlier versions of the campus, and photos for the
-- surprise events. Everything is added and nothing is changed, so version 1.5.0 still runs on this database.
ALTER TABLE shadows.campus ADD COLUMN review jsonb;
ALTER TABLE shadows.zones ADD COLUMN capacity integer, ADD COLUMN restriction text, ADD COLUMN approved boolean;
ALTER TABLE shadows.checkpoints ADD COLUMN capacity integer, ADD COLUMN landmark text, ADD COLUMN approach text, ADD COLUMN approved boolean;

-- What the campus was before each change, with the station codes, so that printed posters work again after a rollback.
CREATE TABLE shadows.campus_versions (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text NOT NULL,
  reason      text NOT NULL,
  campus      jsonb NOT NULL,
  codes       jsonb NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE shadows.campus_versions ENABLE ROW LEVEL SECURITY;

-- Campuses in preparation. They take no part in any match until the Game Master makes one the current campus.
CREATE TABLE shadows.campus_drafts (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  campus      jsonb NOT NULL,
  revision    integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE shadows.campus_drafts ENABLE ROW LEVEL SECURITY;

-- Entries for photo events. Deleted within a day at the latest, and with their match.
CREATE TABLE shadows.event_photos (
  id          text PRIMARY KEY,
  match_id    text NOT NULL REFERENCES shadows.matches ON DELETE CASCADE,
  squad_id    text NOT NULL,
  event_id    text NOT NULL,
  bytes       bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX event_photos_by_match ON shadows.event_photos (match_id);
ALTER TABLE shadows.event_photos ENABLE ROW LEVEL SECURITY;
