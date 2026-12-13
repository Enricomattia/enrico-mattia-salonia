-- Preserve the invite pilot tables and all existing publication IDs.
CREATE TABLE open_publications (
  publication_id TEXT PRIMARY KEY NOT NULL,
  revision TEXT NOT NULL,
  snapshot TEXT,
  profile TEXT,
  CHECK ((snapshot IS NULL) = (profile IS NULL))
);

CREATE VIEW publication_records AS
  SELECT publication_id, revision, snapshot, profile, 0 AS open_access
  FROM publications WHERE publication_id IS NOT NULL
  UNION ALL
  SELECT publication_id, revision, snapshot, profile, 1 AS open_access
  FROM open_publications;

CREATE TABLE publication_storage (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  used_bytes INTEGER NOT NULL CHECK (used_bytes >= 0)
);

INSERT INTO publication_storage (id, used_bytes)
SELECT 1, COALESCE(SUM(COALESCE(LENGTH(CAST(snapshot AS BLOB)), 0) +
                       COALESCE(LENGTH(CAST(profile AS BLOB)), 0)), 0)
FROM publications;

CREATE TRIGGER open_publications_storage_insert AFTER INSERT ON open_publications
BEGIN
  UPDATE publication_storage SET used_bytes = used_bytes
    + COALESCE(LENGTH(CAST(NEW.snapshot AS BLOB)), 0)
    + COALESCE(LENGTH(CAST(NEW.profile AS BLOB)), 0)
  WHERE id = 1;
END;

CREATE TRIGGER open_publications_storage_update AFTER UPDATE OF snapshot, profile ON open_publications
BEGIN
  UPDATE publication_storage SET used_bytes = used_bytes
    + COALESCE(LENGTH(CAST(NEW.snapshot AS BLOB)), 0)
    + COALESCE(LENGTH(CAST(NEW.profile AS BLOB)), 0)
    - COALESCE(LENGTH(CAST(OLD.snapshot AS BLOB)), 0)
    - COALESCE(LENGTH(CAST(OLD.profile AS BLOB)), 0)
  WHERE id = 1;
END;

CREATE TRIGGER open_publications_storage_delete AFTER DELETE ON open_publications
BEGIN
  UPDATE publication_storage SET used_bytes = used_bytes
    - COALESCE(LENGTH(CAST(OLD.snapshot AS BLOB)), 0)
    - COALESCE(LENGTH(CAST(OLD.profile AS BLOB)), 0)
  WHERE id = 1;
END;

CREATE TRIGGER pilot_publications_storage_insert AFTER INSERT ON publications
WHEN NEW.snapshot IS NOT NULL
BEGIN
  UPDATE publication_storage SET used_bytes = used_bytes
    + LENGTH(CAST(NEW.snapshot AS BLOB)) + LENGTH(CAST(NEW.profile AS BLOB))
  WHERE id = 1;
END;

CREATE TRIGGER pilot_publications_storage_update AFTER UPDATE OF snapshot, profile ON publications
BEGIN
  UPDATE publication_storage SET used_bytes = used_bytes
    + COALESCE(LENGTH(CAST(NEW.snapshot AS BLOB)), 0)
    + COALESCE(LENGTH(CAST(NEW.profile AS BLOB)), 0)
    - COALESCE(LENGTH(CAST(OLD.snapshot AS BLOB)), 0)
    - COALESCE(LENGTH(CAST(OLD.profile AS BLOB)), 0)
  WHERE id = 1;
END;

CREATE TRIGGER pilot_publications_storage_delete AFTER DELETE ON publications
WHEN OLD.snapshot IS NOT NULL
BEGIN
  UPDATE publication_storage SET used_bytes = used_bytes
    - LENGTH(CAST(OLD.snapshot AS BLOB)) - LENGTH(CAST(OLD.profile AS BLOB))
  WHERE id = 1;
END;

-- Prevent an in-flight write by the previous Worker claiming an ID just opened.
CREATE TRIGGER pilot_publications_avoid_duplicate BEFORE UPDATE OF publication_id ON publications
WHEN EXISTS (SELECT 1 FROM open_publications WHERE publication_id = NEW.publication_id)
BEGIN
  SELECT RAISE(IGNORE);
END;
