-- One picture for each squad that wants one. It goes with its match: deleting the match, or its retention period ending,
-- deletes the picture too.
CREATE TABLE shadows.squad_photos (
  id          text PRIMARY KEY,
  match_id    text NOT NULL REFERENCES shadows.matches ON DELETE CASCADE,
  squad_id    text NOT NULL,
  bytes       bytea NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX squad_photos_by_match ON shadows.squad_photos (match_id);
ALTER TABLE shadows.squad_photos ENABLE ROW LEVEL SECURITY;
