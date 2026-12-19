-- Native recorder (2026-10-22): 'chunks' = browser MediaRecorder parts (strict seq), 'segments' = one .m4a per ~60 s, any order.
ALTER TABLE meeting_recordings ADD COLUMN mode TEXT NOT NULL DEFAULT 'chunks';
