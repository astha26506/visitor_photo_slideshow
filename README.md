# Visitor Photo Slideshow

A full-stack **Node.js, Express, SQLite, and HTML/CSS/JS** web application for visitor photo check-in and public slideshow display. Visitors enter their name, upload **JPG, PNG, or WebP** photos (up to **5 MB** per file), and check **explicit public display consent**. Consented photos play for **5 seconds** each on the public slideshow, and **returning visitors** automatically have their previous consented photos included in rotation.

## Features
- **Visitor Check-In (`/`)**: Name input, multi-file photo picker with live validation feedback, required public consent checkbox, and clear status/error messages.
- **Strict File & Consent Validation**: Enforces explicit public consent, **JPG / PNG / WebP** format checks (MIME type + magic-byte signature verification on disk), non-empty files, and a **5 MB per-file size limit**.
- **Returning Visitor Support**: Matches returning visitors by normalized name (`TRIM(LOWER(name))` with collapsed whitespace) so their previously consented photos stay in rotation alongside newly uploaded ones.
- **Public 5-Second Slideshow (`/slideshow`)**: Full-screen display playing each consented photo for **5 seconds** (`5000 ms`) with a progress indicator, visitor attribution, returning-visitor badge, and background playlist polling.
- **Concurrency-Safe Persistence**: Uses unique UUID filenames on disk, SQLite **WAL mode** (`PRAGMA journal_mode = WAL;`), `PRAGMA busy_timeout = 5000;`, and `BEGIN IMMEDIATE` write transactions with automatic cleanup of temporary files on validation or database errors.

## Project Structure

```text
visitor-photo-slideshow/
├── package.json
├── .env.example
├── .gitignore
├── ASSUMPTIONS.md
├── ARCHITECTURE.md
├── README.md
├── AI_LOG.md
├── data/               # SQLite database (created automatically, gitignored)
├── uploads/            # Uploaded image files (created automatically, gitignored)
├── public/
│   ├── index.html      # Visitor check-in & upload form
│   └── slideshow.html  # Public 5-second TV/kiosk slideshow display
├── src/
│   ├── db.js           # SQLite connection, PRAGMAs, schema & indexes
│   └── server.js       # Express server, Multer upload pipeline & slideshow API
└── test/
    └── slideshow.test.js # Automated API integration tests
```

## Setup & Running Locally

### Prerequisites
- **Node.js** (v18+ recommended) and **npm**

### Installation & Start
1. Extract the folder and move into the project directory:
   ```bash
   cd visitor-photo-slideshow
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Create your environment file from the example:
   ```bash
   cp .env.example .env
   ```
4. Start the server:
   ```bash
   npm start
   ```
5. Run automated tests:
   ```bash
   npm test
   ```

## Usage
- **Visitor Check-In Screen:** Open `http://localhost:3000/` on a tablet, kiosk, or browser, enter a visitor name, select one or more JPG/PNG/WebP images (max 5 MB each), check the public display consent box, and submit.
- **Public Slideshow Display:** Open `http://localhost:3000/slideshow` on a TV or second screen. Each consented photo displays for **5 seconds** and automatically loops while checking for newly consented photos in the background.

## API Endpoints
- `GET /api/health` — Returns service health and configured slide duration / max file size.
- `POST /api/uploads` — Accepts `multipart/form-data` (`name`, `consent`, `photos[]`), validates consent and files, upserts the visitor, inserts photo rows in a transaction, and returns HTTP `201` (or `400`/`413` on validation failure).
- `GET /api/slideshow` — Returns `slideDurationMs`, `totalSlides`, and all consented photos (`public_consent = 1`) ordered chronologically with visitor attribution and returning-visitor metadata.

## Documentation
- [`ASSUMPTIONS.md`](./ASSUMPTIONS.md) — Requirement gaps, design assumptions, and rationale.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — Tech stack rationale, SQLite schema, concurrency model, and Mermaid system diagram.
- [`AI_LOG.md`](./AI_LOG.md) — Development prompt log, caught edge cases/mistakes, and fixes applied.
