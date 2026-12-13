# AI Development Log

This log documents the key prompts used while building the **Visitor Photo Slideshow** application, along with real issues identified during review/testing and how they were resolved.

## Key Prompts Used
1. **Initial Architecture & Assumptions (`ASSUMPTIONS.md` & `ARCHITECTURE.md`):**
   Requested assumptions covering returning visitor matching, public display consent, 5 MB per-file validation, and concurrent uploads, plus stack details, SQLite schema, and a Mermaid diagram.
2. **Full-Stack Implementation (`package.json`, `.env.example`, `.gitignore`, `src/db.js`, `src/server.js`, `public/index.html`, `public/slideshow.html`):**
   Requested complete files for Node.js, Express, SQLite, and HTML/CSS/JS supporting visitor name + photo upload, explicit public consent, JPG/PNG/WebP validation, 5 MB limit, safe concurrent uploads, 5-second slideshow playback, and returning visitor previous photos.
3. **Gap Analysis & System Design Documentation:**
   Requested detailed `ASSUMPTIONS.md` (every requirement gap and why each assumption was chosen) and `ARCHITECTURE.md` (tech stack choice, database schema, concurrency handling, and Mermaid diagram).
4. **Submission Documentation & Tests (`README.md`, `AI_LOG.md`, `test/slideshow.test.js`):**
   Requested a clear repository `README.md`, this `AI_LOG.md` capturing key prompts and real mistakes caught and fixed, and step-by-step Git commits.

---

## Mistakes Caught & How They Were Fixed

### 1. Leaving Uploaded Files on Disk When Consent or Post-Upload Validation Failed
- **What Went Wrong:** Because `multer.diskStorage` writes files to `uploads/` *before* the route handler inspects `req.body.consent` or validates visitor fields and multi-file signatures, an early error response (such as an unchecked consent box or an invalid image in a multi-file batch) risked leaving orphaned files behind on disk.
- **How It Was Noticed:** Reviewing the `POST /api/uploads` execution order showed that `multer` runs first and saves files to disk even when `consent` is missing/unchecked or a second file in the batch fails magic-byte inspection.
- **How It Was Fixed:** Added a `removeUploadedFiles(files)` cleanup helper that deletes all files from the current request whenever Multer errors, visitor name validation fails, consent is not explicitly granted, any file fails magic-byte/size validation, or the SQLite transaction rolls back.

### 2. Resetting the Slideshow Timer or Current Slide During Background Polling
- **What Went Wrong:** An initial polling loop that called `renderSlide()` whenever `GET /api/slideshow` returned a new photo list—or re-triggered the `5000 ms` timeout on every poll tick—either restarted the progress bar/timer mid-slide or jumped back to slide `0` while a visitor's photo was still being viewed.
- **How It Was Noticed:** Walking through a scenario where a new visitor uploads a photo at the 3-second mark of an existing slide revealed that re-rendering immediately cut the active photo short and reset its 5-second countdown.
- **How It Was Fixed:** Separated playlist synchronization (`refreshSlides()`) from slide advancement (`showCurrentSlide()`). Background polling updates the `slides` array every `3000 ms` without interrupting an already-playing slide, only starting playback immediately if the slideshow was previously empty (`wasEmpty`) and new consented slides arrive, or clamping `currentIndex` if the list shrinks.

### 3. Relying Only on Browser MIME Types Instead of Image Magic Bytes & WAL Write Locks
- **What Went Wrong:** Checking `file.mimetype` alone allows a non-image file renamed to `.jpg` or `.png` to pass `fileFilter`, while default SQLite rollback journal mode under simultaneous uploads and slideshow reads can hit lock contention (`SQLITE_BUSY`).
- **How It Was Noticed:** Inspecting upload security and multi-user concurrency edge cases highlighted both spoofed file headers and concurrent read/write contention in SQLite.
- **How It Was Fixed:** Added `hasValidImageSignature()` in `src/server.js` to verify JPEG (`FF D8 FF`), PNG (`89 50 4E 47 ...`), and WebP (`RIFF` + `WEBP`) header bytes on disk, paired unique UUID filenames (`${Date.now()}-${crypto.randomUUID()}${ext}`), and configured SQLite in `src/db.js` with `PRAGMA journal_mode = WAL;`, `PRAGMA busy_timeout = 5000;`, and `BEGIN IMMEDIATE` write transactions.
