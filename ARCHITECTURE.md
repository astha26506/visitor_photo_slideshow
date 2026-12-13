# Architecture

## Tech Stack Choice
- **Runtime & Web Framework — Node.js + Express:** Lightweight, non-blocking I/O well-suited for handling concurrent multipart HTTP uploads, serving static frontend assets, and answering lightweight JSON playlist requests with minimal boilerplate.
- **Multipart Upload Middleware — `multer`:** Streams `multipart/form-data` uploads to disk with built-in per-file size limits (`5 MB`), file-count limits, and `fileFilter` hooks, paired with custom magic-byte inspection (`FF D8 FF` for JPEG, `89 50 4E 47 ...` for PNG, `RIFF....WEBP` for WebP) before committing records.
- **Database — SQLite (`sqlite3`):** Zero-configuration embedded relational database stored on local disk (`./data/slideshow.db`), ideal for single-node kiosks, classrooms, and event displays without requiring a separate database server process.
- **Frontend — HTML5, CSS3, & Vanilla JavaScript:** Two focused pages (`/index.html` for visitor check-in and `/slideshow.html` for the full-screen 5-second public display) with zero build-step overhead and fast rendering on kiosk browsers or smart TVs.

## Database Schema

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA busy_timeout = 5000;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS visitors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  normalized_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  visitor_id INTEGER NOT NULL,
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  public_consent INTEGER NOT NULL DEFAULT 0 CHECK (public_consent IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (visitor_id) REFERENCES visitors(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_photos_consent_id
  ON photos(public_consent, id);

CREATE INDEX IF NOT EXISTS idx_photos_visitor_consent
  ON photos(visitor_id, public_consent, id);
```

### Schema Highlights
- **`visitors.normalized_name` (`UNIQUE`):** Enables idempotent upserts (`ON CONFLICT(normalized_name) DO UPDATE`) so returning visitors match cleanly and preserve their prior `visitor_id` and earlier consented photos.
- **`photos.public_consent` (`0` or `1` with `CHECK` constraint):** Enforces explicit consent state at the database layer and backs fast filtered playlist queries via `idx_photos_consent_id`.
- **`photos.filename` (`UNIQUE`):** Stores the server-generated UUID filename on disk so `/uploads/<filename>` URLs are collision-free and decoupled from user-supplied filenames.

## Concurrency Handling
1. **Collision-Free Disk Writes:** `multer` generates `${Date.now()}-${crypto.randomUUID()}${ext}` for every uploaded file, so concurrent uploads from multiple visitors never overwrite one another in `./uploads`.
2. **Validation & Cleanup Before Commit:** Each file is checked for size (`<= 5 MB`), non-empty bytes, allowed MIME type (JPG/PNG/WebP), and magic-byte signature. Any validation error or database failure triggers `fs.unlink` cleanup of the request's temporary files so orphaned invalid files do not accumulate.
3. **SQLite WAL Mode + Busy Timeout:** Enabling `PRAGMA journal_mode = WAL;` allows concurrent readers (slideshow polling `GET /api/slideshow`) to read committed snapshots without being blocked by a writer, while `PRAGMA busy_timeout = 5000;` lets contending operations wait briefly instead of failing immediately under load.
4. **Atomic Write Transactions (`BEGIN IMMEDIATE`):** Visitor upsert, prior consented photo lookup, and new photo inserts execute inside a `BEGIN IMMEDIATE` transaction—acquiring the write lock at transaction start to avoid upgrade deadlocks—and roll back cleanly if any insert fails.
5. **Non-Disruptive Slideshow Polling:** `/slideshow.html` polls `GET /api/slideshow` periodically in the background and updates the in-memory slide list while advancing each active photo on a `5000 ms` (`5s`) timer.

## System Diagram

```mermaid
flowchart LR
  subgraph VisitorUI["Visitor Check-In (/)"]
    Form["Name + JPG/PNG/WebP Files + Consent Checkbox"]
  end

  subgraph ExpressServer["Node.js + Express Server"]
    UploadRoute["POST /api/uploads\n(Multer 5MB + Magic-Byte Check)"]
    SlidesRoute["GET /api/slideshow\n(Consented Photos + Returning Flag)"]
    Disk["./uploads\n(Unique UUID Files)"]
    SQLite[("SQLite (WAL Mode)\nvisitors & photos")]
  end

  subgraph DisplayUI["Public Slideshow (/slideshow)"]
    Player["5s Slide Timer + Background Poller"]
  end

  Form -- "Multipart POST" --> UploadRoute
  UploadRoute -- "Write validated image / unlink on error" --> Disk
  UploadRoute -- "BEGIN IMMEDIATE: upsert visitor & insert photos" --> SQLite
  Player -- "Poll GET /api/slideshow" --> SlidesRoute
  SlidesRoute -- "SELECT consented photos JOIN visitors" --> SQLite
  Player -- "Load /uploads/<filename> (5s each)" --> Disk
```
