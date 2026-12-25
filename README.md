# 🧹 Streamer Maintenance Tracker

A comprehensive web application for tracking seismic streamer maintenance operations. This production-ready solution provides real-time visualization, detailed logging, and comprehensive reporting of streamer upkeep with robust multi-user access control and project management.

## 🎯 Overview

The **Streamer Maintenance Tracker** is a purpose-built solution for tracking cleaning and maintenance of seismic streamer cables used in marine survey operations.

### Problem Solved
- **Manual Tracking**: Eliminates paper logs and spreadsheets
- **Visibility**: Real-time heatmap shows cable maintenance status at a glance
- **Accountability**: Every cleaning event is logged with date, method, location, and user
- **Compliance**: Comprehensive reporting for operational audits and vessel documentation
- **Analytics**: Identify cleaning patterns and optimize maintenance schedules
- **Multi-Project Support**: Manage multiple projects with independent configurations
- **Access Control**: Role-based access (five levels: GrandSuperUser/Supervisor/SuperUser/Admin/Viewer) with vessel-scoped authentication

---

## ✨ Key Features

### 🔐 User Authentication & Access Control
- **Multi-User Support**: Secure login system with role-based permissions
- **Access Levels**:
  - 👑 **GrandSuperUser**: Always global — full access to **all vessels** (projects, global config, deployments, backups incl. restore, clearing events for all projects, cleanup of orphaned streamers, force-delete)
  - 🔭 **Supervisor**: Read-only fleet view of **all vessels**, limited to the [Fleet Overview page](#-fleet-overview-page-supervisors) (`/overview`); the server refuses every other API route with `403`. Only a GrandSuperUser can create or manage Supervisor accounts
  - 🔑 **SuperUser**: Full access **within their vessel** (projects, per-vessel config, deployments, backups listing/creation, Clear All Events for a project)
  - 👨‍💼 **Admin**: Event management only **within their vessel** (add/edit/delete single events, CSV import)
  - 👁️ **Viewer**: Read-only access **within their vessel** (view data, filter, export reports)
  - Only GrandSuperUser can change data on all vessels; Supervisor reads all vessels; every other role is limited to its own vessel
- **Session Management**: Secure session tokens with localStorage persistence
- **User Management** (Config page, SuperUser+): add users, set or reset passwords, change role or vessel, and delete users from the browser — no `.env` editing or server restart
  - GrandSuperUser manages every account on every vessel; a SuperUser manages the SuperUser, Admin and Viewer accounts on their own vessel
  - Passwords are at least 8 characters and are set by whoever manages the account; users cannot change their own password, and passwords are never shown (they are stored as bcrypt hashes)
  - A user whose password, role or vessel is changed, or who is deleted, is logged out immediately
  - Nobody can delete their own account or change their own role or vessel, and the last GrandSuperUser cannot be deleted or demoted
  - Usernames are fixed once created (events record them as "Added By") and are not case-sensitive at login
- **First users from `.env`**: user accounts live in the database. When the database has no users (fresh install, first start after upgrading, or a restored backup from before this feature) they are copied once from `AUTH_USERS` in `.env`, keeping their existing passwords. After that `AUTH_USERS` is ignored
  - Format: `USERNAME:PASSWORD_HASH:ROLE:VESSEL_TAG`
    - `PASSWORD_HASH`: bcrypt hash of the password (plain-text passwords are not accepted) — see [Adding a user](#adding-a-user)
    - `ROLE`: `grandsuperuser`, `supervisor`, `superuser`, `admin`, or `viewer`
    - `VESSEL_TAG`: short code for the vessel (e.g. `VIC`, `HYP`). Required for every role except `grandsuperuser` and `supervisor` (use `ALL`); an entry for another role without a vessel tag is skipped at startup
    - A fifth `GLOBAL` field from older `.env` files is ignored: only `grandsuperuser` is global
  - Examples:
    - `GrandRoot:<bcrypt-hash>:grandsuperuser:ALL` (grand superuser, all vessels)
    - `Fleet:<bcrypt-hash>:supervisor:ALL` (supervisor, read-only overview of all vessels)
    - `TTNOBS:<bcrypt-hash>:superuser:VIC` (superuser for vessel `VIC`)
    - `TTNView:<bcrypt-hash>:viewer:VIC` (viewer for vessel `VIC`)

### 📋 Project Management
- **Multi-Project Tracking**: Create and manage multiple seismic survey projects
- **Project-Specific Configuration**: Each project maintains its own streamer configuration
- **Project Status**: Track active/inactive projects
- **Project Analytics**: View event counts and cleaning history per project
- **Vessel Tagging**: Associate projects with specific vessels (one of VIC, HYP, VAN, ATS, TAN, SOV, TET, TTN)
- **Project Filtering**: View events and statistics filtered by selected project

### 🗺️ Interactive Heat-Map Visualization
- **Visual Status Dashboard**: Color-coded grid showing all streamers and their sections
- **Vertical Layout**: Centered, responsive grid with integrated module markers
- **Age-Based Coloring System**:
  - 🟢 **Fresh** (0-3 days): Green - Just cleaned
  - 🟡 **4-6 days**: Yellow - Scheduled for cleaning soon
  - 🟠 **7-9 days**: Orange - Cleaning recommended
  - 🔴 **10-13 days**: Red - High priority cleaning
  - 🔴 **14+ days**: Dark Red - Critical - needs immediate cleaning
  - ⚪ **Never**: Gray - Never cleaned
- **Module Integration**: eBird module positions displayed directly on heatmap
- **Method Toggles**: switch cleaning methods off above the heatmap (for example SCUE) to see when each section was last cleaned by the remaining methods; colours, days and tooltips behave as if events of the switched-off methods did not exist. Remembered per browser. Alerts, statistics and the log always count every method
- **eBird Cleaning Dates**: click an EB cell to enter the date an eBird was cleaned by hand (for example at a wing change). The cell then takes the same age colours as sections; an eBird without a date stays amber. Scraping runs past an eBird do not count as cleaning it
- **Real-Time Updates**: Heatmap refreshes immediately after logging events
- **Hover Tooltips**: Section hover shows last cleaned method & date, days since last clean, total times cleaned, and the last 5 cleanings with dates and methods; **streamer column header hover** shows deployment date, days from deployment to first scraping, coating status, total cleanings, and last cleaned date

### 🖱️ Drag-to-Select Cleaning Interface
- **One-Click Logging**: Click and drag across sections to mark them as cleaned
- **Visual Feedback**: Cells highlight during drag selection
- **Multi-Method Support**: Select from 5 cleaning methods:
  - 🪢 Rope
  - 🛠️ Scraper
  - 🪢🛠️ Scraper & Rope (combined)
  - ⚙️ SCUE
  - 🔪 Knife
- **Automatic Section Numbering**: AS01-ASxxx for active sections, tail sections when applicable
- **Smart EB Range Calculation**: Automatically calculates affected EB modules

### 🔧 Dynamic Configuration Management
- **Per-Project Settings**: Each project has independent configuration
- **Configurable Parameters**:
  - Number of cables/streamers (typically 12)
  - Sections per cable (typically 107) — the default active section count for every streamer
  - Per-streamer sections override — for spreads where some streamers are shorter or longer than the rest (set under Per-Streamer Deployment Configuration)
  - Section length in meters (for distance calculations)
  - eBird module frequency (placement intervals) and first eBird after section
  - Streamer types (per project): section length, eBird pattern, channels and colour per streamer design
  - Tail section options (5 tail sections or rope-only)
  - Channels per section
  - Vessel tag identifier
- **Real-Time Updates**: Configuration changes immediately update the heatmap
- **Collapse/Expand UI**: Fold configuration section for cleaner interface
- **Cleanup Orphaned Streamers**: When streamer count is reduced, GrandSuperUser can remove events and deployments for hidden streamers via "Cleanup orphaned streamers"

### ⚙️ Config Page (Dedicated Dashboard)
- **Separate Configuration UI**: Full-screen dashboard at `/config` for managing projects and streamer settings without cluttering the main heatmap view
- **Access**: SuperUser and GrandSuperUser only; link "⚙️ Config" appears in the main app header when permitted
- **Independent login**: the page has its own login form, same as the `/stats` and `/planning` pages
- **Project & Streamer Configuration**: Active project banner, project comments (superuser-editable), project selector, and streamer parameters (count, sections, length, eBird frequency, tail option, etc.) with Save and "Cleanup orphaned streamers"
- **Per-Streamer Deployment**: Set deployment date, coating (Coated/Uncoated/Unknown) and an optional sections override per streamer; bulk actions to set all dates, set all coating, or clear all/single streamer config
- **Vessel Project Overview**: Table of vessels with active project and project name; SuperUsers can change the active project per vessel from dropdowns
- **Project Management**: Create new project, set active project, clear active project; list of all projects with actions (activate, force-delete with confirmation)
- **Backup & Restore**: Create manual backup, refresh backup list, restore from backup (restore requires GrandSuperUser; applied live, no server restart needed)
- **Back to Main**: Header link returns to the main app at `/`

### 🔭 Fleet Overview Page (Supervisors)
- **Separate page** at `/overview` with its own login form; available to Supervisors and GrandSuperUsers. A Supervisor is sent here after login and is redirected back to it from `/`, `/stats`, `/config`, `/planning` and `/help`; other roles are redirected to `/`
- **All vessels**: a table with one row per vessel (active project, coverage, overdue sections, last cleaning, distance, average noise, last noise upload), most overdue sections first and vessels without an active project last. Selecting a row opens that vessel below. On phones the project column is hidden
- **Vessel and period**: pick a vessel and a period of 7, 30 or 90 days; every figure compares the period with the previous period of the same length
- **Section heatmap**: every section of the active project coloured by days since its last cleaning, one row per streamer, with the same colours as the Planning heatmap and a tooltip per section. A switch recolours it by RMS noise (disabled without noise uploads), starting with the latest upload; an earlier upload of the active project can be picked from a list. The age/noise choice is remembered in the browser
- **Cleaning**: section coverage of the active project (with change in points), distance cleaned (km) and cleaning events (each with change vs. the previous period), overdue sections, daily distance chart, days since the last cleaning. Overdue sections are split into never cleaned and past the project's threshold, with the five streamers that have the most. Distance per cleaning method and eBird cleanings cover all the vessel's projects in the period
- **SCUE**: runs, average speed (m/min) and runs without a finish time, compared with the previous period; hidden for vessels that never logged a SCUE run
- **Noise**: average RMS of the latest noise upload vs. the last upload measured before the start of the selected period (no earlier upload: no change shown), the worst streamers, and the RMS history of the active project; water speed is listed with the five latest readings and in the chart tooltip
- **Efficiency**: mean RMS improvement and share of improved cells between noise uploads around cleaning, distance per cleaning day, and a chart of the recent upload pairs
- Vessels without an active project or with fewer than two noise uploads show an explanation instead of the affected figures
- Read-only: nothing on this page changes data

### 🗺️ Planning Page (Dedicated Maintenance Planning View)
- **Separate page** at `/planning` — read-only heatmap focused on upcoming cleaning decisions; scoped to per-vessel users (GrandSuperUser is intentionally blocked with a "restricted" notice)
- **Heatmap**: displays *days since last cleaning* per section instead of section numbers; includes a **channel reference column** (CH) showing the channel range for each section row
- **Cleaning Suggestions table**: automatically computes all contiguous section ranges where `days_since_last_clean ≥ threshold` (or never cleaned), sorted by urgency (most overdue first)
  - The minimum age threshold defaults to **10 days** per project and is configurable by SuperUsers via the "Min age to suggest" input above the table; the setting is stored on the project record so each project has its own threshold
  - Columns: Days Since (color-coded badge), Streamer, Section Range, EB Range, Channel Range, Avg RMS Noise (hidden when no noise data is loaded)
  - Badge colors: 4–6d yellow → 7–9d orange → 10–13d red → 14+d dark red → never gray
  - Active and tail sections are kept as separate groups (never merged across the boundary)
- **RMS Noise overlay**: noise CSV upload, upload selector and overlay toggle live on this page (see RMS Noise section below); when enabled, the overlay replaces age-bucket coloring with a RMS gradient and shows numeric values in cells
- **Section tooltips**: show last cleaned date, days since, and RMS noise value on hover
- **Independent login**: the page has its own login form; no separate tab or account needed
- **Scoped automatically** to the vessel's active project on load; no project switching UI

### 📊 Comprehensive Statistics Dashboard
- **Coverage Metrics**:
  - Overall coverage percentage (active + tails)
  - Active section coverage percentage
  - Tail section coverage percentage
  - Individual cable/streamer statistics
- **Key Performance Indicators**:
  - Total cleaning events logged
  - Total distance cleaned (in meters and kilometers)
  - Last cleaning event details with timestamp
  - Events count by project
- **Method Breakdown**: 
  - Count of events by cleaning method
  - Distance cleaned by each method
  - Visualization of method distribution
- **Most Frequently Cleaned Sections**: ranks the sections that were cleaned most often in the selected project and date range
  - A section's **clean count** is how many times it was cleaned: the number of logged cleaning events whose range covers it (the same number the heatmap tooltip shows as "total times cleaned")
  - Neighbouring sections on one streamer with the same count are shown as one range; each row also shows the count per cleaning method and the last cleaning date
  - Sections beyond a streamer's sections override are not counted
- **Streamer Overview Cards**: Quick stats for each individual cable (distance, coverage %)
- **Days to First Scraping per Streamer**: Horizontal bar chart showing how many days elapsed from each streamer's deployment date to its first recorded cleaning event; only shown when the active project has deployment dates configured and at least some cleaning events recorded
- **Cleaning Noise Efficiency** (`/stats` page, single project selected): compares two RMS noise uploads — an earlier one as **Before** and a later one as **After** — on the sections cleaned within a chosen cleaning window (last 1, 2, 3, 7 or 30 days, or the stats filter dates)
  - Shows mean and median improvement (%), share of sections with lower noise, and average RMS before / after
  - Includes a per-cleaning-event breakdown so each logged range can be judged on its own
  - Only sections with a value above zero in both uploads are compared; tail sections are excluded (they have no channels and are not in noise files)
  - Each upload is placed in time by its **sequence time** (when the noise was recorded), or by its upload time when no sequence time was entered
  - A warning is shown, without blocking the result, when the **Before** upload is not older than the **After** upload, or when cleaning events in the window do not fall between the two uploads. Those events stay in the figures and are marked "before uploads" / "after uploads" in the breakdown
- **Historical RMS Noise per Streamer** (`/stats` page): one line per streamer showing average RMS across its active sections for each noise upload, oldest to newest; when water speed was recorded on upload, a dashed line shows average speed per upload so noise can be read against vessel speed
- **Available as standalone page**: The stats dashboard is also accessible at `/stats` with its own independent login form

### 📝 Cleaning History Log
- **Detailed Event Table** with sortable columns:
  - Date & Time of cleaning
  - Project number
  - Vessel tag
  - Cable/Streamer number
  - Section range (e.g., AS01-AS10 for active; Tail 1–Tail 5 for tail). For a crossing range (active + tail), the log shows **two separate rows** (one active, one tail), not a single contiguous range.
  - eBird range affected
  - Total distance cleaned (meters)
  - Cleaning method used
  - **Added By**: username of the person who logged the event (automatically recorded on create; preserved on CSV import)
  - Edit/Delete actions
- **Chronological Tracking**: Events listed newest first
- **Sortable Columns**: Click headers to sort by any field
- **Quick Actions**: Edit or delete events with inline confirmation
- **Visual Indicators**: Status badges for critical/warning states

### 🖊️ Manual Entry Interface
- **Quick Logging**: Manually enter cleaning events when needed
- **Form Validation**: Ensures data integrity with proper error handling
- **Flexible Inputs**: Support for ranges and individual sections
- **Project Selection**: Assign events to specific projects
- **Date/Time Picker**: Select exact cleaning date and time
- **Method Selection**: Choose from available cleaning methods

### 📈 Advanced Analytics & Filtering
- **Date Range Filtering**:
  - Filter events by start and end dates
  - View statistics for custom time periods
  - Analyze seasonal cleaning patterns
  - Filter by single date or date range
- **Project Filtering**: View data for specific projects
- **Method-Specific Analytics**: Breakdown of cleaning distance by method
- **Real-Time Filter Application**: Statistics update instantly when filters change
- **Persistent Filters**: Filters applied to reports and exports

### 📄 Professional PDF Report Generation
- **Comprehensive Reports** including:
  - Header with generation date
  - Configuration summary
  - Overall statistics (all-time)
  - Filtered period statistics (if dates selected)
  - Visual heat-map of cleaning status
  - Complete event log with all details including EB modules
  - Color legend for age buckets
  - Method breakdown
- **Landscape Format**: Optimized for large heatmaps and tables
- **Multiple Heatmaps**: 
  - All-history view always included
  - Filtered-period view (if date filter applied)
- **Professional Styling**: Print-ready with clear layout
- **Auto-Naming**: Reports named with generation date

### 📤 CSV Import/Export
- **Export Events**: Download all cleaning events as CSV file (includes Section Type: active or tail, and Added By column); when a project filter is active the filename includes the project number suffix (e.g. `streamer-cleaning-events-PRJ001-2026-03-05.csv`)
- **Import Events**: Bulk upload previously saved events; supports both legacy format and Section Type column; the `addedByUsertag` column is preserved on import
- **Backup Capability**: Create data backups for offline storage
- **Data Migration**: Transfer data between systems or backup locations
- **Format Preservation**: Maintains data integrity during import/export

### 💾 Automated Database Backup
- **Scheduled Backups**: Automatic backups every 12 hours
- **Manual Backups**: Create on-demand backups anytime
- **Backup Management**: 
  - List available backups with dates and file sizes
  - Restore from any previous backup
  - Automatic cleanup (keeps last 14 backups)
- **WAL Mode**: Write-Ahead Logging ensures data integrity
- **Automatic Safety**: Creates backup before restore operation
- **Transaction Safety**: Proper data integrity with PRAGMA settings

### 🔔 Smart Alerts & Indicators
- **Critical Alerts**: Visual warnings for uncleaned sections (14+ days)
- **Warning Alerts**: Highlight sections needing attention (10+ days)
- **Status Indicators**: Real-time status badges on cards
- **Uncleaned Sections**: List sections that have never been cleaned
- **Toast Notifications**: Real-time feedback for actions (success/error/warning)
- **Duplicate-Clean Guard**: When logging a new event over a section already cleaned within the last 24 hours, a warning modal interrupts the save — showing which prior event overlaps, how long ago it was cleaned (e.g. "3 hrs 22 min ago"), and offering Cancel or Save Anyway
- **Adjacent Event Merge**: When a newly logged range is immediately adjacent (end+1 = proposed start, or vice versa) to an existing event on the same streamer with the same cleaning method and logged within 1 hour, a merge modal appears showing the existing range, the new range, and the combined merged range — the user can choose Merge (extends the existing event) or Keep Separate (saves as a new event)
- **Clear All Events**: SuperUser+ can bulk-delete all events for the active project on their vessel via a confirmation modal that requires typing `DELETE` to proceed (the server also refuses the request without that confirmation). With no active project, only GrandSuperUser can clear, and that clears every project. Admins can delete single events only

### 📡 RMS Noise Data Upload & Overlay
- **CSV Upload**: Upload per-section average RMS noise (in µBar) from a CSV file on the **Planning page** (Admin+); the file is validated client-side before upload
  - Expected format: first column = 1-based active section number; remaining columns = `Active, Cable 01, Cable 02, …` with values per streamer
  - Zero or blank means no data for that section; tail sections are not part of noise files
  - The number of streamer columns and section rows must match the project's streamer count and active sections (including per-streamer sections overrides)
  - Optional **sequence time** (when the noise sequence was recorded, entered in local time) can be given with each upload; the time the file was uploaded is not a reliable stand-in, but it is used when the sequence time is left blank
  - Optional water speed at start and end of line (kts) can be recorded with each upload
- **Multi-Batch History**: multiple upload batches are stored per project; a dropdown selector lets you switch between historical uploads; uploads are ordered by sequence time (upload time when missing); Admin+ can edit an upload's label, sequence time and water speed, or delete it
- **Noise Overlay Toggle**: a toggle switch on the Planning page heatmap replaces age-bucket coloring with a two-stop RMS gradient (dark blue → white at 5 µBar → deep red at 20+ µBar by default; both thresholds are adjustable in the legend and saved in the browser) and renders numeric RMS values inside each cell
- **Statistics integration**: the `/stats` page uses noise uploads for Cleaning Noise Efficiency and the Historical RMS Noise chart (see Statistics Dashboard above)
- **PDF report**: optionally include a noise heatmap for a selected upload
- **Cleaning Suggestions integration**: when noise data is loaded, the Planning Page suggestions table gains an **Avg RMS Noise** column
- **Section tooltips**: planning page hover tooltips include the RMS value for each section when data is active

### 📊 eBird Module Tracking
- **Intelligent Calculation**: Automatically calculates EB module ranges affected by cleaning
- **Visual Integration**: Module positions shown on heatmap as highlighted cells
- **Event Logging**: EB range included in event history
- **Report Inclusion**: EB module details in PDF reports
- **Configurable Frequency**: Adjust module spacing based on project needs

### 🔧 Per-Streamer Deployment Configuration
- **Deployment Date**: Set deployment date per streamer for the active project
- **Coating Status**: Three-state toggle (Coated / Uncoated / Unknown) per streamer
- **Sections Override**: Optional active section count for a single streamer, for when streamers in the spread differ in length. Leave blank to use the project's "Sections per Cable" value. The heatmap, planning view, statistics, noise upload validation and PDF report all use each streamer's effective section count; shorter streamers show inactive (grey) cells beyond their length.
- **Modern Card UI**: One card per streamer with date input, coating buttons and sections override
- **Heatmap Tooltip**: Hover on streamer column header to see deployment date, days from deployment to first scraping, coating, and cleaning stats
- **Clear Config**: SuperUser can clear individual or all streamer configurations

### 🗄️ Database Schema (Fresh Install)
- **Streamer IDs**: All streamer references use `streamer_id` (INTEGER 1–12). No migration from legacy `cable_id`.
- **Cascade Deletes**: Deleting a project removes its events and deployment configs automatically.
- **Tables**:
  - `cleaning_events` — streamer_id, project_number FK CASCADE, added_by_usertag
  - `projects` — project metadata, vessel_tag
  - `streamer_deployments` — deployment date & coating per streamer, project_id FK CASCADE
  - `app_config` — key/value configuration store (scoped by vessel_tag)
  - `vessel_context` — per-vessel active-project mapping
  - `noise_uploads` — RMS noise upload batch metadata (project, label, upload time, optional sequence time, water speed)
  - `noise_data` — per-section RMS measurements linked to an upload batch
  - `users` — user accounts (username, bcrypt password hash, role, vessel tag); included in backups and restores

### 🔐 Data Security & Persistence
- **SQLite Database**: Local database with WAL mode for reliability
- **Automatic Persistence**: All events automatically saved
- **Data Recovery**: Configuration backed up in database
- **Transaction Safety**: Proper data integrity with PRAGMA settings
- **Access Control**: API endpoints protected with authentication
- **CORS Protection**: Configurable allowed origins
- **CSP Headers**: Content Security Policy for XSS protection

---

## 🚀 Getting Started

### Prerequisites
- **Node.js** 20.0 or higher
- **npm** 6.0 or higher
- **git** (for cloning the repository)
- **jsPDF library** (4.x) - Required for PDF report generation; see [INSTALL.md](INSTALL.md) for download

### Quick Start

```bash
# 1. Navigate to the project directory
cd streamer-maintenance-app

# 2. Install dependencies
npm install

# 3. Configure environment (optional - see below for defaults)
cp .env.example .env  # Review and edit if needed

# 4. Start the server
npm start

# 5. Open in browser
# Visit http://localhost:3000
# Login with default credentials or configured users
```

The application will:
- Initialize SQLite database automatically
- Load default configuration
- Create backup directory
- Start listening on configured port (default 3000)
- Begin automatic backup scheduler (every 12 hours)

### Running the Tests

```bash
npm test
```

Runs the Jest suite in `backend/tests/` (route tests against a scratch SQLite database via supertest, plus pure unit tests) and `tests/frontend/` (browser helper modules imported from `public/js/`). Tests never touch `backend/streamer.db` or the `backup/` directory: `jest.setup.js` points `DB_FILE` and `BACKUP_DIR` at `backend/tests/.scratch/`.

### Environment Configuration

Create a `.env` file in the root directory (copy from `.env.example` for a template with safe defaults):

```env
# Server
PORT=3000
DB_FILE=./backend/streamer.db

# CORS
ALLOWED_ORIGINS=http://localhost:3000

# Authentication (format: USERNAME:PASSWORD_HASH:ROLE:VESSEL_TAG, separated by commas)
AUTH_USERS=GrandRoot:<bcrypt-hash>:grandsuperuser:ALL,TTNOBS:<bcrypt-hash>:superuser:VIC,TTNView:<bcrypt-hash>:viewer:VIC
```

### Adding a user

Log in as a SuperUser or GrandSuperUser, open **Config → User Management** and click **Add User**. Enter a username, a password of at least 8 characters, a role and (for GrandSuperUser) a vessel tag. The user can log in straight away. Use **Edit** to set a new password or change the role, and **Delete** to remove the account.

`AUTH_USERS` in `.env` is only needed to create the first accounts on an empty database (at least one `grandsuperuser`). Passwords there are bcrypt hashes:

```bash
node -e "const b=require('bcryptjs');console.log(b.hashSync('yourpassword',10))"
```

Add `USERNAME:<hash>:ROLE:VESSEL_TAG` to `AUTH_USERS` (comma-separated, no spaces) before the first start. Once the database has users, changes to `AUTH_USERS` have no effect.

---

## 📚 Usage Guide

### Daily Workflow

#### 1. **Login**
- Navigate to http://localhost:3000
- Enter username and password
- Roles determine available actions

#### 2. **Select or Create Project**
- Choose active project from project list
- Or create new project (SuperUser/GrandSuperUser only)
- New projects inherit current configuration

#### 3. **Review Current Status**
- Check the heatmap for sections needing cleaning
- Review alerts for cables with 14+ day old sections
- Check streamer overview cards for quick stats

#### 4. **Log Cleaning Operations**
- Select a cleaning method from the tiles
- Click and drag across the heatmap to mark sections as cleaned
- Review the logged event in the history
- Statistics update automatically
- Hover over sections for detailed information
- If the selected area was already cleaned within the last 24 hours, a warning dialog will appear showing the prior clean time before confirming

#### 5. **Manual Entry**
- For off-schedule cleanings, use the manual entry form
- Select project, cable, date, method, and section range
- Submit to add to the log

#### 6. **Review History**
- Sort the cleaning history by any column
- Edit or delete events if needed
- Filter by date range for analysis

#### 7. **Generate Reports**
- (Optional) Set date filter to analyze a period
- Click "Generate PDF Report"
- Share or archive the report

#### 8. **Export Data**
- Click "Export to CSV" to download events
- Use for backup or analysis in spreadsheets

#### 9. **Manage Backups** (SuperUser+ for listing/creating; GrandSuperUser for restore)
- View list of automatic backups
- Create manual backups anytime
- Restore from previous backups if needed (applied to the running database through SQLite's online backup API; just reload the page)
- A restore also brings back the user accounts and passwords stored in that backup, and logs out everyone except the person restoring

### Configuration

Configuration is changed on the dedicated **Config page** (SuperUser only); there is no configuration section on the main page.

#### Config Page (SuperUser only)
- Open the **⚙️ Config** link in the main app header (visible only to SuperUser/GrandSuperUser), or go to **http://localhost:3000/config**
- After login, the dashboard shows:
  - **Active project** and project comments (editable by superuser)
  - **Project selector** and "Set as Active" to switch the active project
  - **Streamer configuration** (number of streamers, sections, section length, eBird frequency, tail option, etc.) — Save applies to the active project; "Cleanup orphaned streamers" removes events/deployments for streamers above the current count (GrandSuperUser only)
  - **Per-streamer deployment** (deployment date and coating per streamer; bulk Set All Date / Set All Coating / Clear All)
  - **Vessel Project Overview** — see which project is active per vessel; superusers can change active project per vessel from the table
  - **Create New Project** (project number, name, vessel tag)
  - **All Projects** list with activate/delete actions
  - **Database Backup & Restore** — create backup, refresh list, restore
- Use **← Back to main** to return to the heatmap and event log.

#### Key Settings

| Setting | Default | Purpose |
|---------|---------|---------|
| Number of Cables | 12 | Total streamers in array |
| Sections per Cable | 107 | Active sensor sections (default for all streamers) |
| Sections Override (per streamer) | blank | Active section count for one streamer when it differs from the default |
| Section Length (m) | 75 | Length of each section for distance calculation |
| eBird Frequency | 4 | EB module spacing (every N sections) |
| First eBird after section | 1 | Number of active sections before the first eBird (1-based) |
| Use Rope for Tail | true | Use rope (true) or add 5 tail sections (false) |
| Channels per Section | 6 | Sensor channels per section |
| Vessel Tag | (none; pick one of VIC, HYP, VAN, ATS, TAN, SOV, TET, TTN) | Vessel identifier for events |

#### Streamer types

Some arrays mix streamer designs (for example GS1 with 75 m sections and GS2 with 100 m sections). A **streamer type** is a named layout stored per project: name (up to 20 characters), section length, eBird spacing, first eBird after section, channels per section and a colour. Types are per project and start empty, so existing projects behave as before.

- A streamer with no type uses the project's own settings.
- Assign a type per streamer under **Per-Streamer Deployment Configuration**; an optional **Front eBird** dropdown overrides the project tick for one streamer (Project default / Yes / No).
- The type's section length drives the distance of that streamer in statistics and the overview; EB numbering, EB ranges and EB cleaning limits follow the streamer's own pattern.
- The heatmap colours the streamer header with the type colour, shows the type in the header tooltip and adds an extra `CH <type>` channel column per layout; the PDF adds an extra eBird strip per layout.
- Changing a streamer's type recalculates its history (distance and EB labels) for the active project.
- Type-specific layout, section length and channel ranges apply while the project is active; for events of other projects the screens use that project's own default settings.
- A type that streamers still use cannot be deleted (409).

---

## 📄 PDF Report Generation

### Features

The PDF report includes:

1. **Header**: Title, generation date, vessel/project info
2. **Configuration**: System configuration at report time
3. **Overall Statistics**: All-time metrics
4. **Filtered Statistics** (optional): Period-specific metrics
5. **All-History Heatmap**: Visual grid of cleaning status
6. **Filtered Heatmap** (optional): Period-specific heatmap
7. **Method Breakdown**: Distance by cleaning method
8. **Event Log**: Complete table with EB module details
9. **Color Legend**: Age bucket interpretation

### Report Layout

- **Orientation**: Landscape (A3)
- **Scale**: Optimized for 12 cables × 107+ sections
- **Legend**: Color-coded age buckets
- **EB Ranges**: Sensor module locations marked

### Generating Reports

1. (Optional) Set date filters for period analysis
2. (Optional) Select project to filter data
3. Click "Generate PDF Report" button
4. Report downloads automatically as `streamer-maintenance-report-YYYY-MM-DD.pdf`

---

## 🔧 API Endpoints

### Authentication
- `POST /api/login` - Login with credentials
- `POST /api/logout` - Logout current session
- `GET /api/session` - Verify current session

### Users (SuperUser+)
- `GET /api/users` - List accounts the caller can see (all for GrandSuperUser, own vessel for SuperUser), never with password hashes; also returns `assignableRoles`, `canChooseVessel` and `minPasswordLength`
- `POST /api/users` - Create an account (`username`, `password`, `role`, `vesselTag`); `409` when the username is taken
- `PUT /api/users/:id` - Change `password`, `role` and/or `vesselTag`; the user's sessions are ended
- Only a GrandSuperUser can create, edit or delete `supervisor` accounts (a SuperUser gets `403`)
- `DELETE /api/users/:id` - Delete an account and end its sessions
- `403` for accounts outside the caller's reach; `400` for changing your own role or vessel, deleting yourself, or removing the last GrandSuperUser

### Fleet overview (Supervisor, GrandSuperUser)
- `GET /api/overview/vessels` - `{ vessels: [tag, ...] }`: every vessel that has a project
- `GET /api/overview/fleet?days=30` - `{ days, generatedAt, vessels: [...] }`: one row per vessel with `vessel`, `project`, `coverage`, `overdueSections` (`count`, `thresholdDays`, `totalActiveSections`), `daysSinceLastCleaning`, `distanceKm`, `noise` (`latestAvgRms`, `previousAvgRms`, `deltaPct`) and `daysSinceLastNoiseUpload`, defined as in the vessel overview below; most overdue first. Same `days` rule and roles
- `GET /api/overview/noise-sections?vessel=VIC&upload=12` - `{ uploadId, measuredAt, sectionRms }`: section readings of one noise upload of the vessel's active project (`404` for any other upload), in the format of `latestSectionRms` below. Same roles
- `GET /api/overview?vessel=VIC&days=30` - Overview of one vessel. `vessel` is required (`400` if missing, `404` if unknown); `days` is `7`, `30` (default) or `90` (`400` otherwise); `403` for any other role, `401` without a session
  - `project`: `{ projectNumber, projectName }` of the vessel's active project, or `null`
  - `freshness`: `lastCleaningAt`, `daysSinceLastCleaning`, `lastNoiseUploadAt`, `daysSinceLastNoiseUpload` (`null` when none)
  - `cleaning`: `coverage` (`pct`, `atWindowStartPct`, `deltaPoints`, `cleanedSections`, `totalSections`; `null` without an active project), `distanceKm` and `events` (KPI objects `{ value, previous, deltaPct }`: this period, the previous period and the relative change, `null` when not computable), `overdueSections` (`count`, `neverCleaned`, `pastThreshold`, `thresholdDays`, `totalActiveSections`, `worstStreamers`: up to 5 of `{ streamerId, overdue, neverCleaned, totalSections }`), `methods` (`[{ method, km, events }]`, longest distance first), `heatmap` (`[{ streamerId, sectionLength, active, tail }]`, the arrays hold each section's last cleaning time or `null`; `null` without an active project), `dailyDistanceKm` (`[{ date, km }]`, one entry per UTC day of the period, `km` is 0 on days without cleaning)
  - `scue`: `runs` and `avgSpeedMPerMin` (KPI objects), `runsMissingFinish`; `null` when the vessel has no SCUE runs at all
  - `ebirds`: `cleaned` (KPI object), `lastCleanedAt`, `daysSinceLast`
  - `noise`: `latestAvgRms`, `previousAvgRms`, `deltaPct`, `uploadsInWindow`, `worstStreamers` (`[{ streamerId, avgRms }]`), `rmsHistory` (`[{ uploadId, label, measuredAt, avgRms, waterSpeedStart, waterSpeedEnd }]`, speeds in knots or `null`), `latestSectionRms` (`{ [streamerId]: [rms or null per active section] }` of the latest upload, `null` without uploads); `null` without an active project
  - `efficiency`: `status` (`ok`, `insufficient_uploads`, `no_events` or `no_active_project`), `reason`, `meanImprovementPct`, `improvedSharePct`, `distancePerCleaningDayKm`, `pairs` (up to 8 before/after upload pairs with `meanImprovementPct`, `improvedSharePct`, `cellsPaired`)

### Configuration
- `GET /api/config` - Get current configuration (also `moduleFirstAfter`, `streamerGeometry` per streamer and `streamerTypes`)
- `PUT /api/config` - Update configuration (SuperUser only)

### Projects
- `GET /api/projects` - List all projects
- `GET /api/projects/active` - Get active project
- `POST /api/projects` - Create new project (SuperUser+)
- `PUT /api/projects/:id` - Update project (SuperUser+)
- `DELETE /api/projects/:id` - Delete project; returns 409 if events/deployments exist (SuperUser+)
- `DELETE /api/projects/:id/force` - Force-delete project with all events and deployments (SuperUser+)
- `PUT /api/projects/:id/activate` - Set project as active for its vessel (SuperUser+)
- `POST /api/projects/deactivate` - Clear active project for the vessel (SuperUser+)
- `GET /api/projects/stats` - Get event counts by project
- `GET /api/projects/:id/streamer-deployments` - Get per-streamer deployment config (includes `streamerTypeId` and `ebFront`)
- `PUT /api/projects/:id/streamer-deployments` - Save per-streamer deployment config (upsert, SuperUser+); omitted `streamerTypeId`/`ebFront` keep the stored value, `null` clears it
- `GET /api/projects/:id/streamer-types` - List the project's streamer types
- `POST /api/projects/:id/streamer-types` - Create a streamer type (SuperUser+)
- `PUT /api/projects/:id/streamer-types/:typeId` - Update a streamer type (SuperUser+)
- `DELETE /api/projects/:id/streamer-types/:typeId` - Delete a streamer type; 409 while streamers use it (SuperUser+)
- `DELETE /api/projects/:id/streamer-deployments/:streamerId` - Clear a single streamer deployment
- `POST /api/cleanup-streamers` - Delete events/deployments for streamers above configured max (GrandSuperUser+)

### Cleaning Events
- `GET /api/events` - Get all events (supports `?project=X`, `?start=`, `?end=` query params)
- `POST /api/events` - Create new event (Admin+); stores `addedByUsertag` from the authenticated user. Returns `400` for an unknown project, a streamer outside the project's cable count, or markup in text fields; `403` when a vessel-scoped user targets another vessel's project
- `PUT /api/events/:id` - Update event (Admin+); same `400`/`403` rules apply when the project or streamer is changed
- `DELETE /api/events/:id` - Delete single event (Admin+)
- `DELETE /api/events?confirm=DELETE` - Bulk clear events (SuperUser+). `confirm=DELETE` is required (`400` without it). With `&project=X`, clears that project (a SuperUser only on their own vessel); without `project`, clears all projects (GrandSuperUser only, `403` otherwise)
- `POST /api/events/bulk` - Bulk import events (used by CSV import; Admin+)

CSV export is generated in the browser from the loaded events (includes Added By column; filename includes project suffix when filtered) — there is no export endpoint.

### Statistics
- `GET /api/stats` - Get overall statistics (supports `?project=X`)
- `GET /api/stats/filter` - Get filtered statistics (supports `?start=`, `?end=`, `?project=X`)
- `GET /api/stats/section-clean-counts` - How many times each section was cleaned (supports `?start=`, `?end=`, `?project=X`, `?limit=N`). Returns `sections` (count, `byMethod` and `lastCleanedAt` per section), `mostCleaned` (top `limit` section ranges, default 10), `perStreamer`, `maxCount`, `sectionsCleaned` and `totalCleanings`
- `GET /api/last-cleaned` - Get last cleaned data for heatmap (supports `?project=X`)
- `GET /api/last-cleaned-filtered` - Get filtered heatmap data (supports `?start=`, `?end=`, `?project=X`)
- `GET /api/stats/cleaning-noise-efficiency` - Compare RMS noise between two uploads for sections cleaned in a date window (`?project=X` required; optional `uploadBeforeId`, `uploadAfterId`, `start`, `end`; defaults to the two latest uploads). The response includes `warnings` (codes `uploads_reversed`, `events_outside_period`, `all_events_outside_period`, `upload_time_used`) and each entry in `ranges` has `period` (`inside` / `before` / `after`) and `outsidePeriod`
- `GET /api/stats/noise-rms-history` - Average RMS per streamer for each noise upload, oldest to newest, with average water speed (`?project=X` required)

### Utilities
- `GET /api/eb-range` - Calculate EB range for active sections (supports `?sectionType=tail`, returns `"—"` for tails)

### RMS Noise Data
- `GET /api/noise-data/uploads` - List upload batches for a project (`?project=X`), newest measurement first. Each has `recordedAt` (sequence time or `null`), `measuredAt` (sequence time, else upload time) and `timeSource` (`recorded` / `uploaded`)
- `GET /api/noise-data` - Fetch RMS measurements for a batch or latest for project (`?project=X[&uploadId=Y]`)
- `POST /api/noise-data` - Upload new RMS noise CSV batch (Admin+); optional `recordedAt` (ISO date-time) is the sequence time
- `PATCH /api/noise-data/uploads/:id` - Edit an upload's label, water speed and `recordedAt` (`null` clears it) (Admin+)
- `DELETE /api/noise-data/uploads/:id` - Delete an upload batch (Admin+)

### Backups (SuperUser+; restore requires GrandSuperUser)
- `GET /api/backups` - List available backups
- `POST /api/backups` - Create manual backup
- `POST /api/backups/:filename/restore` - Restore from backup (a safety backup is taken first; the restore is applied live, no restart)

---

## 🔧 Troubleshooting

### Issue: Port 3000 Already in Use

**Solution**: Change port in `.env`
```env
PORT=3001
```

### Issue: Database Lock Error

**Solution**: Restart the server. The app uses WAL mode for safety.

```bash
# Kill the server
Ctrl+C

# Restart
npm start
```

### Issue: Cannot Import Events

**Ensure CSV Format** (streamer 1-12). Exported CSV uses: Streamer Number, Section Type (active/tail), First Section, Last Section (1-based within type), Cleaning Method, Date & Time, Project Number, Vessel Tag. Legacy import accepts 5+ columns without Section Type (global 1-based indices; backend splits active/tail).
```
streamer_id,section_index_start,section_index_end,cleaning_method,cleaned_at,project_number,vessel_tag
1,0,5,rope,2024-01-01T10:00:00Z,PRJ-001,VIC
2,10,15,scraper,2024-01-01T11:00:00Z,PRJ-001,VIC
```

### Issue: Stats Not Updating

**Solution**: Refresh the page (data syncs < 1 second typically)

### Issue: PDF Generation Fails

**Check Console**: Look for jsPDF loading errors
- jsPDF is served locally, not from a CDN — check that `public/libs/jspdf.umd.min.js` exists (see [INSTALL.md](INSTALL.md))
- Browser console may show CSP policy violations
- Try disabling browser extensions
- Verify ALLOWED_ORIGINS includes your domain

### Issue: Login Failed

**Forgotten password**: ask a SuperUser of the vessel (or a GrandSuperUser) to set a new one in **Config → User Management**.

**Nobody can log in on a new install**: accounts are copied from `AUTH_USERS` in `.env` only while the database has no users. Check the server log for `[auth]` lines and the format:
- `USERNAME:PASSWORD_HASH:ROLE:VESSEL_TAG`, comma-separated, no spaces around colons
- Every role except `grandsuperuser` and `supervisor` (use `ALL`) needs a vessel tag; entries without one are skipped
- The password must be a bcrypt hash, not plain text (see [Adding a user](#adding-a-user))
- Restart the server after editing `.env`

### Issue: Cannot See Other Users' Events

**Check Project Filter**: Events may be filtered by project
- Clear project filter to see all projects
- Check user role (Viewer can see all events)

---

## 📊 Performance Notes

- Database optimized for 12+ cables, 100+ sections, 10,000+ events
- Heatmap renders in < 500ms on modern browsers
- API responses < 100ms typical
- Handles concurrent users efficiently
- Backup operations don't block application
- Filter operations are instant with proper indexing

---

## 📚 Tech Stack

### Backend
- **Node.js** - JavaScript runtime
- **Express.js** - Web framework
- **SQLite3** - Database with WAL mode
- **jsPDF** - PDF report generation
- **Helmet** - Security headers
- **CORS** - Cross-origin resource sharing

### Frontend
- **Vanilla JavaScript** - No frameworks
- **HTML5** - Semantic markup
- **CSS3** - Modern styling with variables
- **Responsive Design** - Mobile-friendly UI

### Security
- Session-based authentication
- Role-based access control (RBAC)
- CSRF protection via CORS
- Content Security Policy (CSP)
- Input validation and sanitization

---

## 📄 File Structure

```
streamer-maintenance-app/
├── backend/
│   ├── server.js          # Express server & API entry
│   ├── db.js              # SQLite database setup & backup scheduler
│   ├── config.js          # App config (port, CORS, etc.)
│   ├── schema.sql         # Database schema
│   ├── activeProject.js   # Per-vessel active-project lookup
│   ├── userStore.js       # User accounts in the database; one-time import from AUTH_USERS
│   ├── middleware/
│   │   └── auth.js        # Session auth & role middleware
│   ├── routes/
│   │   ├── auth.js        # Login / session endpoints
│   │   ├── backups.js     # Backup list / create / restore
│   │   ├── config.js      # App & streamer config API
│   │   ├── events.js      # Cleaning events CRUD & bulk clear
│   │   ├── users.js       # User management (list / create / update / delete)
│   │   ├── noise.js       # RMS noise upload batches & per-section data
│   │   ├── overview.js    # Read-only fleet overview (Supervisor / GrandSuperUser)
│   │   ├── projects.js    # Projects CRUD, deployments, cleanup
│   │   └── stats.js       # Statistics & aggregates
│   ├── tests/             # Jest suite: route tests and pure unit tests (npm test)
│   └── utils/
│       ├── cleaningNoiseEfficiency.js # Before/after RMS comparison for cleaned sections (pure)
│       ├── eb.js          # eBird module range calculator (pure)
│       ├── errors.js      # sendError() response helper
│       ├── noiseRmsHistory.js # Average RMS per streamer per upload (pure)
│       ├── noiseUploadTime.js # Sequence time vs. upload time; cleaning-period warnings (pure)
│       ├── queryHelpers.js # Dynamic SQL WHERE clause builder
│       ├── sectionCleanCounts.js # Times cleaned per section and most-cleaned ranking (pure)
│       ├── sectionType.js  # Active/tail section split & validation (pure)
│       └── validation.js  # toInt(), requireValidId() guards
├── public/
│   ├── index.html         # Main UI (heatmap, events, stats)
│   ├── app.js             # Frontend entry & orchestration
│   ├── config.html        # Config page (projects, streamer config, backups)
│   ├── config-page.js     # Config page logic (SuperUser only)
│   ├── stats.html         # Standalone stats page at /stats
│   ├── stats-page.js      # Stats page entry (independent login)
│   ├── overview.html      # Standalone fleet overview page at /overview
│   ├── overview-page.js   # Overview page entry (independent login; Supervisor / GrandSuperUser)
│   ├── planning.html      # Standalone planning page at /planning
│   ├── planning-page.js   # Planning page entry (independent login; per-vessel only)
│   ├── help.html          # In-app help page at /help
│   ├── help-page.js       # Help page logic
│   ├── styles.css         # Single global stylesheet
│   ├── pdf-generator.js   # PDF report generation (A3 landscape via jsPDF)
│   ├── libs/
│   │   └── jspdf.umd.min.js  # jsPDF 4.x (see INSTALL.md)
│   └── js/
│       ├── api.js              # All fetch() wrappers; handles 401/403 centrally
│       ├── auth.js             # Auth state & login
│       ├── modals.js           # Modal UI
│       ├── noise-validation.js # Pure CSV validation for noise uploads
│       ├── overview-heatmap.js # Compact section heatmap for the overview page
│       ├── overview-format.js  # Delta, km and day formatting for the overview page
│       ├── projects.js         # Project UI logic
│       ├── state.js            # Single source of truth for frontend state
│       ├── users.js            # User management UI (Config page)
│       ├── stats.js            # Shared stats rendering (app.js & stats-page.js)
│       ├── streamer-tooltip.js # Heatmap column header tooltip
│       ├── streamer-utils.js   # Section label helpers
│       └── ui.js               # DOM helpers, toasts, status indicators
├── backup/                # Automated backup directory (created at runtime)
├── .env                   # Environment config (copy from .env.example)
├── .env.example           # Example env template
├── package.json           # Dependencies & scripts
├── API.md                 # API reference
├── INSTALL.md             # Installation guide
├── README.md              # This file
└── verify-schema.sh       # Schema verification script
```

---

## 🔐 Security Considerations

- **Authentication**: All API endpoints require valid session token
- **Authorization**: Role checks for admin-only operations
- **Database**: SQLite with WAL mode and foreign key constraints
- **Input Validation**: All user inputs validated server-side
- **CORS**: Configurable allowed origins
- **Session Tokens**: Cryptographically secure random tokens
- **No Passwords in DB**: Authentication handled in memory from env vars

---

## 📝 Latest Updates (March 2026)

- ✅ **Hardening release**: live backup restore (no restart), atomic RMS uploads, vessel-scope checks on event writes and `?project=` reads, streamer bound on imports, HTML-escaped event text, local-time date/time inputs, Jest test suite (`npm test`)
- ✅ **Planning page** (`/planning`): dedicated read-only heatmap with cleaning suggestions table, channel reference column, and urgency-ranked section ranges — scoped to per-vessel users only
- ✅ **RMS Noise overlay**: upload per-section RMS noise CSVs, toggle noise coloring on the heatmap, view Avg RMS Noise in the cleaning suggestions table, multi-batch upload history
- ✅ **Adjacent Event Merge**: when a new range is immediately adjacent to an existing same-method event within 1 hour, a merge modal offers to extend the prior event instead of creating a new one
- ✅ **Added By tracking**: every cleaning event records the username that created it; shown in the event log and CSV export
- ✅ **Days to First Scraping chart**: horizontal bar chart per streamer showing elapsed days from deployment to first cleaning; visible on main and `/stats` pages
- ✅ **Clear All Events**: SuperUser+ bulk-delete with `DELETE` confirmation; scoped to the active project (all projects for GrandSuperUser only)
- ✅ **Project delete safeguard**: `DELETE /api/projects/:id` returns 409 when data exists; force-delete requires a separate confirmation with typed `DELETE`
- ✅ **Standalone stats page** (`/stats`): full statistics dashboard with its own independent login form
- ✅ **Duplicate-clean guard**: warning modal when logging a cleaning event over an area already cleaned within the last 24 hours
- ✅ **Config page** (`/config`): dedicated SuperUser dashboard for project & streamer configuration, vessel–project overview, per-streamer deployment, backups, and project management
- ✅ Multi-project support with project creation and management (SuperUser+)
- ✅ **Supervisor role and fleet overview** (`/overview`): read-only role for all vessels with per-vessel cleaning, noise and efficiency KPIs over 7/30/90 days
- ✅ Five-role RBAC: GrandSuperUser / Supervisor / SuperUser / Admin / Viewer with vessel scoping
- ✅ Session management with localStorage persistence
- ✅ Automated database backups every 12 hours; manual backups on demand
- ✅ CSV import/export with Added By column and project-suffixed filename
- ✅ PDF report generation (A3 landscape)

---

## 📜 License

This project is provided as-is for TGS marine survey operations.

---

**Version**: 1.4.0  
**Last Updated**: March 2026  
**Node.js Required**: 20.0+  
**Author**: Maksim Egorov  
**Vessel**: Ramform Titan, Brazil  

**Documentation:** [INSTALL.md](INSTALL.md) (installation), [API.md](API.md) (API reference), in-app help at `/help`.
