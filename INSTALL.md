# 🚀 Quick Installation Guide

## Streamer Maintenance Tracker

Get up and running in 5 minutes.

---

## 📋 Requirements

- **Node.js** 14.0+ ([Download](https://nodejs.org/))
- **npm** 6.0+ (included with Node.js)
- **Operating System**: Windows 10+, macOS 10.12+, or Linux

---

## 🔧 Installation Steps

### 1. Verify Node.js

```bash
node --version  # Should show v14.0.0 or higher
npm --version   # Should show 6.0 or higher
```

If not installed, download from [nodejs.org](https://nodejs.org/)

### 2. Get the Application

**Option A: Clone with Git**
```bash
git clone https://github.com/egorov-maksim/streamer-maintenance-app
cd streamer-maintenance-app
```

**Option B: Download ZIP**
- Download and extract to desired location
- Open terminal in extracted folder

### 3. Install Dependencies

```bash
npm install
```

Wait 1-2 minutes for installation to complete.

### 4. Install frontend libraries (REQUIRED)

Download UMD builds into `public/libs/` (no bundler). From the repo root:

```bash
mkdir -p public/libs

# PDF
curl -fsSL -o public/libs/jspdf.umd.min.js https://unpkg.com/jspdf@4.0.0/dist/jspdf.umd.min.js
curl -fsSL -o public/libs/jspdf-autotable.min.js https://cdn.jsdelivr.net/npm/jspdf-autotable@3.8.4/dist/jspdf.plugin.autotable.min.js

# CSV, charts, toasts, heatmap colors
curl -fsSL -o public/libs/papaparse.min.js https://cdn.jsdelivr.net/npm/papaparse@5.4.1/papaparse.min.js
curl -fsSL -o public/libs/chart.umd.min.js https://cdn.jsdelivr.net/npm/chart.js@4.4.1/dist/chart.umd.min.js
curl -fsSL -o public/libs/notyf.min.js https://cdn.jsdelivr.net/npm/notyf@3.10.0/notyf.min.js
curl -fsSL -o public/libs/notyf.min.css https://cdn.jsdelivr.net/npm/notyf@3.10.0/notyf.min.css
curl -fsSL -o public/libs/chroma.min.js https://cdn.jsdelivr.net/npm/chroma-js@2.4.2/chroma.min.js
```

**Windows users**: Download the same files from the URLs above into `public\libs\`.

### 5. Generate password hashes for the first users (AUTH_USERS)

`AUTH_USERS` creates the first accounts: it is copied into the database once, when the database has no users. Include at least one `grandsuperuser`. After that, add and change users in the app under **Config → User Management**; later edits to `AUTH_USERS` have no effect.

Passwords in `.env` must be **bcrypt hashes**, not plaintext:

```bash
node -e "const b=require('bcryptjs'); console.log(b.hashSync('yourpassword', 10))"
```

Use the output in `AUTH_USERS` as the password field:

```env
AUTH_USERS=root:$2b$10$YourHashHere:grandsuperuser:ALL
```

### 6. Configure (Optional)

Create a `.env` file for custom settings:

```env
PORT=3000
DB_FILE=./backend/streamer.db
ALLOWED_ORIGINS=http://localhost:3000

# Authentication (format: USERNAME:PASSWORD_HASH:ROLE:VESSEL_TAG)
# grandsuperuser and supervisor (read-only overview of all vessels) use ALL; every other role needs a vessel tag.
AUTH_USERS=USERNAME:$2b$10$hash:grandsuperuser:ALL,USERNAME:$2b$10$hash:viewer:VIC
```

### 7. Start the Application

```bash
npm start
```

You should see:
```
Server running on http://localhost:3000
Database schema ensured.
Starting automated database backup scheduler...
```

### 8. Open in Browser

Navigate to: **http://localhost:3000**

**Default Login Credentials:** The first users come from `AUTH_USERS` in `.env` (copy from `.env.example`; see [README.md](README.md) for the format). Further users are managed in the app under Config → User Management.

---

## ✅ Verify Installation

After logging in:

1. ✅ Heatmap with 12 streamers displays
2. ✅ Configuration section is accessible
3. ✅ Can drag-select sections on heatmap
4. ✅ Events appear in history log
5. ✅ Statistics update automatically

---

## 🔧 Common Issues

### Port 3000 Already in Use

```bash
# Use different port
PORT=3001 npm start
```

### Cannot Find Module Error

```bash
# Reinstall dependencies
rm -rf node_modules package-lock.json
npm install
npm start
```

### PDF Generation Fails

**Check jsPDF library:**
```bash
# Verify file exists
ls public/libs/jspdf.umd.min.js

# If missing, download jsPDF 4.x:
curl -o public/libs/jspdf.umd.min.js https://unpkg.com/jspdf@4.0.0/dist/jspdf.umd.min.js
```

### Database Lock Error

```bash
# Simply restart the server
Ctrl+C
npm start
```

### Login Issues

A forgotten password is reset by a SuperUser or GrandSuperUser under **Config → User Management**.

If nobody can log in on a new install, check the `.env` file `AUTH_USERS` format (password field must be a bcrypt hash). It is only read while the database has no users:

```env
AUTH_USERS=USERNAME:$2b$10$hash:ROLE:VESSEL_TAG
```

No spaces around colons or commas. Wrap the value in single quotes in shell scripts if `$` appears in hashes.

---

## 📊 File Structure

After installation:

```
streamer-maintenance-app/
├── backend/
│   ├── server.js          # Express server
│   ├── db.js              # Database setup
│   ├── schema.sql         # Database schema
│   └── streamer.db        # SQLite database (created on first run)
├── public/
│   ├── libs/               # UMD frontend libraries (REQUIRED — see step 4)
│   ├── index.html
│   ├── app.js
│   ├── styles.css
│   └── pdf-generator.js
├── backup/                # Auto-created for database backups
├── node_modules/          # Dependencies (created by npm install)
├── .env                   # Configuration (optional)
├── package.json
└── README.md
```

---

## 🚀 Advanced Options

### Run with PM2 (Production)

On the server, install only the runtime dependencies. The Jest/Playwright tooling in `devDependencies` is not needed to run the app:

```bash
git pull
npm ci --omit=dev
```

(`npm ci` installs exactly what `package-lock.json` pins; `--omit=dev` skips Jest, Playwright, supertest and nodemon.)

```bash
npm install -g pm2
pm2 start backend/server.js --name streamer-app
pm2 save
pm2 startup
```

### Reverse proxy or CDN

If you run a reverse proxy or CDN in front of the app, do not cache the app's files (HTML/JS/CSS). The app sends `Cache-Control: no-cache` so intermediate caches revalidate with the server first; a proxy that overrides this can keep users on an old version until a hard refresh.

The "new version" banner relies on a build id derived from the app files and their modification times. If several instances run behind a load balancer, or files are copied in a way that resets file times, the id can differ per instance and users may see the banner more often; deploy every instance from the same copy with preserved file times.

### Run in Background (Linux/macOS)

```bash
npm start &
```

### Development Mode with Auto-Reload

```bash
npm install -g nodemon
nodemon backend/server.js
```

---

## 🔄 Data Management

### Backup Database

```bash
# Manual backup
cp backend/streamer.db backend/streamer.db.backup

# Automated backups run every 12 hours in ./backup/ folder
```

### Export/Import Data

Use the web interface:
- **Export**: Click "Export CSV" button
- **Import**: Click "Import CSV" button

---

## 🎯 Next Steps

1. **Configure Streamer Setup**: Match your cable configuration
2. **Create Projects**: Set up project tracking
3. **Test Logging**: Try drag-to-select feature
4. **Generate Report**: Test PDF generation
5. **Set Up Backups**: Configure automated backups

**Documentation:** [README.md](README.md) (overview), [Running the Tests](README.md#running-the-tests) (test setup), [API.md](API.md) (API reference).

---

## 📞 Support

- **Documentation**: [README.md](README.md), [API.md](API.md)
- **Issues**: Check troubleshooting section above
- **Contact**: maksim.egorov@tgs.com

---

**Version**: 1.2.0  
**Last Updated**: January 2026  
**Node.js Required**: 14.0+

