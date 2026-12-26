-- Six of the challenges from 005 are retired for harder ones. Saved missions keep their place, title and points, and
-- the new kinds are spread evenly so that neighbours differ.
UPDATE shadows.missions m
SET type = (ARRAY['cages', 'rotor', 'guards', 'liars', 'mines', 'gates', 'blueprint', 'getaway'])[1 + (n.nth - 1) % 8],
    time_limit_sec = 0
FROM (
  SELECT id, row_number() OVER (ORDER BY sort) AS nth FROM shadows.missions
  WHERE type IN ('circuit', 'lights', 'echo', 'cameras', 'lineup', 'display')
) n
WHERE n.id = m.id;
