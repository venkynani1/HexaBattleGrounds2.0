-- The first set of challenges (vault, cipher, signal, timed, roles, relay) is retired. Saved missions keep their
-- place, title and points, and get one of the new challenges, spread evenly so that neighbours differ.
-- A Game Master who wants a courier route can add one again: 'relay' and 'question' are still there to choose.
UPDATE shadows.missions m
SET type = (ARRAY['breaker', 'laser', 'display', 'cameras', 'lineup', 'echo', 'circuit', 'lights'])[1 + (n.nth - 1) % 8],
    brief = '', time_limit_sec = 0, route = '[]'
FROM (
  SELECT id, row_number() OVER (ORDER BY sort) AS nth FROM shadows.missions
  WHERE type IN ('vault', 'cipher', 'signal', 'timed', 'roles', 'relay')
) n
WHERE n.id = m.id;
