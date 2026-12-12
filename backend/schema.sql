-- Complete database schema for Streamer Maintenance App
-- Fresh installation schema with streamer_id (no migrations)

-- Enable foreign key constraints and WAL mode
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

-- Application configuration table
CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Cleaning events table - tracks all cleaning operations
-- section_type: 'active' (indices 0..sectionsPerCable-1) or 'tail' (tail-relative 0..4)
CREATE TABLE IF NOT EXISTS cleaning_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id INTEGER NOT NULL,
  section_index_start INTEGER NOT NULL,
  section_index_end INTEGER NOT NULL,
  section_type TEXT NOT NULL DEFAULT 'active' CHECK (section_type IN ('active', 'tail')),
  cleaning_method TEXT NOT NULL,
  cleaned_at TEXT NOT NULL,
  -- Each logged event counts as one cleaning of every section in its range. A section's
  -- clean count is the sum of this value over the events that cover it.
  cleaning_count INTEGER DEFAULT 1,
  project_number TEXT,
  vessel_tag TEXT,
  added_by_usertag TEXT,
  -- SCUE runs only (cleaning_method = 'scue'): serials of the SCUE and tracker used, and when
  -- the run finished. cleaned_at is the run's start; speed = distance / (finished_at - cleaned_at).
  scue_serial TEXT,
  tracker_serial TEXT,
  finished_at TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_number) REFERENCES projects(project_number) ON DELETE CASCADE
);

-- Indexes for cleaning_events
CREATE INDEX IF NOT EXISTS idx_cleaning_events_streamer ON cleaning_events(streamer_id);
CREATE INDEX IF NOT EXISTS idx_cleaning_events_date ON cleaning_events(cleaned_at);
CREATE INDEX IF NOT EXISTS idx_cleaning_events_project ON cleaning_events(project_number);
CREATE INDEX IF NOT EXISTS idx_cleaning_events_section_type ON cleaning_events(section_type);

-- eBird (EB module) cleaning entries. eBirds are cleaned by hand, often at a wing change
-- between scraping runs, so their dates are kept apart from section cleaning events and
-- never enter distance, coverage or clean-count statistics.
-- eb_number is 1-based along the streamer (EB01 sits at the first section).
CREATE TABLE IF NOT EXISTS eb_cleaning_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  streamer_id INTEGER NOT NULL,
  eb_number INTEGER NOT NULL,
  cleaned_at TEXT NOT NULL,
  project_number TEXT,
  vessel_tag TEXT,
  added_by_usertag TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_number) REFERENCES projects(project_number) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_eb_cleaning_events_project ON eb_cleaning_events(project_number);

-- Projects table - tracks all defined projects with their streamer configuration
-- Active project per vessel is stored in vessel_context, not here.
CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_number TEXT UNIQUE NOT NULL,
  project_name TEXT,
  vessel_tag TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  num_cables INTEGER DEFAULT 12,
  sections_per_cable INTEGER DEFAULT 107,
  section_length INTEGER DEFAULT 75,
  module_frequency INTEGER DEFAULT 4,
  channels_per_section INTEGER DEFAULT 6,
  use_rope_for_tail INTEGER DEFAULT 1,
  eb_front INTEGER DEFAULT 0,
  module_first_after INTEGER DEFAULT 1,
  suggested_cleaning_threshold_days INTEGER DEFAULT 10,
  comments TEXT
);

-- Per-vessel context: which project is active for each vessel (one active per vessel).
CREATE TABLE IF NOT EXISTS vessel_context (
  vessel_tag TEXT PRIMARY KEY,
  active_project_id INTEGER,
  updated_at TEXT,
  FOREIGN KEY (active_project_id) REFERENCES projects(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_vessel_context_active ON vessel_context(active_project_id);

-- Streamer deployments table - per-streamer deployment configuration
CREATE TABLE IF NOT EXISTS streamer_deployments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  streamer_id INTEGER NOT NULL,
  deployment_date TEXT,
  is_coated INTEGER,
  sections_per_cable INTEGER,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
  UNIQUE(project_id, streamer_id)
);

-- Index for streamer_deployments
CREATE INDEX IF NOT EXISTS idx_streamer_deployments_project ON streamer_deployments(project_id);

-- Named streamer types per project (GS1, GS2 ...): geometry and EB layout a streamer can pick.
CREATE TABLE IF NOT EXISTS streamer_types (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  section_length INTEGER NOT NULL,
  module_frequency INTEGER NOT NULL,
  module_first_after INTEGER NOT NULL DEFAULT 1,
  channels_per_section INTEGER NOT NULL,
  color TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
  UNIQUE(project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_streamer_types_project ON streamer_types(project_id);

-- SCUE equipment per project: serial numbers offered in the cleaning modal when SCUE is the
-- method. kind 'scue' is the cleaning unit, 'tracker' the tracker fitted to it. At most one
-- row per (project, kind) has is_default = 1; that serial is pre-selected in the modal.
-- Events copy the serial as text, so removing a row here never changes past events.
CREATE TABLE IF NOT EXISTS scue_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('scue', 'tracker')),
  serial TEXT NOT NULL COLLATE NOCASE,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
  UNIQUE(project_id, kind, serial)
);

CREATE INDEX IF NOT EXISTS idx_scue_units_project ON scue_units(project_id);

-- User accounts, managed from the Config page. Seeded once from AUTH_USERS when empty.
-- vessel_tag is NULL only for grandsuperuser (always global).
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('grandsuperuser', 'superuser', 'admin', 'supervisor', 'viewer')),
  vessel_tag TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT
);

-- Noise data: one row per CSV upload (batch header), scoped to a project
CREATE TABLE IF NOT EXISTS noise_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_number TEXT NOT NULL,
  vessel_tag TEXT NOT NULL,
  label TEXT,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  -- When the noise sequence was recorded (entered by the user); NULL = unknown, use uploaded_at
  recorded_at TEXT,
  water_speed_start REAL,
  water_speed_end REAL,
  FOREIGN KEY(project_number) REFERENCES projects(project_number) ON DELETE CASCADE
);


-- Noise data: per-section RMS measurements linked to a batch
CREATE TABLE IF NOT EXISTS noise_data (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  upload_id INTEGER NOT NULL REFERENCES noise_uploads(id) ON DELETE CASCADE,
  cable_number INTEGER NOT NULL,
  section_number INTEGER NOT NULL,
  rms_value REAL NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_noise_data_upload ON noise_data(upload_id);
