-- The number printed on each poster, and the clue The Stalker gets about where it hangs. Both may be missing.
ALTER TABLE shadows.checkpoints ADD COLUMN number integer;
ALTER TABLE shadows.checkpoints ADD COLUMN clue text;
