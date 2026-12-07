CREATE TABLE IF NOT EXISTS earthquake_events (
    event_id TEXT PRIMARY KEY NOT NULL,
    occurred_ms INTEGER NOT NULL,
    source_updated_ms INTEGER NOT NULL,
    magnitude REAL NOT NULL CHECK (magnitude >= 4.5),
    longitude REAL NOT NULL CHECK (longitude BETWEEN -180 AND 180),
    latitude REAL NOT NULL CHECK (latitude BETWEEN -90 AND 90),
    depth_km REAL NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS earthquake_events_occurred_ms
    ON earthquake_events (occurred_ms);

CREATE TABLE IF NOT EXISTS catalog_metadata (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    name TEXT NOT NULL CHECK (name IN ('usgs', 'demo'))
) STRICT;
