-- Minors sign their own versions of the two FTC consent forms (the parent/legal guardian signs); until now only the
-- adult versions existed. The FIRST Policies form is the same for everyone, so its title no longer mentions the age.
INSERT INTO document_types (key, title, required_for, article, source) VALUES
  ('consimtamant_participanti_minori', 'Consimțământ participanți (minori)', 'minori', 'program FTC', 'pdf'),
  ('consimtamant_imagine_minori', 'Consimțământ prelucrare imagine (minori)', 'minori', 'program FTC', 'pdf')
ON CONFLICT(key) DO NOTHING;
UPDATE document_types SET title = 'Declarație FIRST Policies' WHERE key = 'first_policies';
