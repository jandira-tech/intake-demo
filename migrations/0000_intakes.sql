CREATE TABLE IF NOT EXISTS intakes_v1 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  reference TEXT NOT NULL,
  persona TEXT,
  matter_area TEXT,
  jurisdiction TEXT,
  urgency_level TEXT,
  conflict_count INTEGER,
  contact_name TEXT,
  payload TEXT NOT NULL
);
