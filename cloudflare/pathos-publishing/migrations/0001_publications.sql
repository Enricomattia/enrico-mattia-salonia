CREATE TABLE publications (
  slot INTEGER PRIMARY KEY CHECK (slot BETWEEN 1 AND 20),
  invite_hash TEXT NOT NULL UNIQUE,
  publication_id TEXT UNIQUE,
  revision TEXT,
  snapshot TEXT,
  profile TEXT,
  CHECK ((publication_id IS NULL) = (revision IS NULL)),
  CHECK ((snapshot IS NULL) = (profile IS NULL))
);
