# Assumptions & Requirement Gap Resolution

This document captures every ambiguity or unspecified edge case in the Visitor Photo Slideshow requirements and explains why each assumption was chosen.

## 1. Returning Visitor Identity & Matching
- **Requirement Gap:** The prompt states that returning visitors should also have their previous photos shown, without specifying an authentication flow, email/phone login, or pass/badge identifier.
- **Assumption:** Returning visitors are identified by a normalized full name (`TRIM(LOWER(name))` with repeated whitespace collapsed to a single space), updating the stored display name casing on subsequent visits.
- **Why Chosen:** A check-in kiosk or event registration flow should stay fast and frictionless without requiring passwords or sensitive contact details. Normalizing casing and whitespace handles minor typing differences (such as `"Priya Patel"` vs. `"priya patel"`), while accepting the known trade-off that distinct people with identical names share a profile until an optional ID/contact field is added.

## 2. Previous Photo Inclusion & Rotation Behavior
- **Requirement Gap:** It is not specified whether a returning visitor's previous photos remain permanently in the slideshow, reappear only when they return, or count toward a per-visitor cap.
- **Assumption:** Every consented photo uploaded by a visitor remains eligible in the active slideshow playlist in chronological upload order (`ORDER BY p.id ASC`), and when a returning visitor uploads new photos, both their prior consented photos and newly uploaded photos are included in the rotation and marked as returning-visitor slides.
- **Why Chosen:** Preserving prior consented photos in chronological order keeps the slideshow predictable, transparent, and fair across all visitors while ensuring returning visitors immediately see their earlier photos alongside new ones without complex queue-reordering logic.

## 3. Public Display Consent Scope & Enforcement
- **Requirement Gap:** The prompt specifies an explicit public display consent checkbox, but does not define what happens if consent is unchecked, sent as a falsy value, or later revoked.
- **Assumption:** Consent is enforced strictly at submission time (`public_consent = 1` only when explicitly granted; requests without consent are rejected with HTTP `400` and any temporary uploaded files are deleted). The slideshow endpoint (`/api/slideshow`) filters exclusively on `WHERE p.public_consent = 1`, so any photo without active consent—or with consent set to `0`—is excluded immediately on the next playlist refresh.
- **Why Chosen:** Requiring explicit affirmative consent before persisting or displaying visitor photos protects visitor privacy and makes consent a hard database and API boundary rather than a purely client-side checkbox.

## 4. Image Format, Size Limit (5 MB), & File Integrity Validation
- **Requirement Gap:** "Image file validation (JPG, PNG, WebP) + 5MB limit" does not specify whether validation happens only on the client or also on the server, how renamed non-image files are handled, or whether partial batches are accepted.
- **Assumption:** Validation is enforced on both the client (for immediate feedback) and the server (`multer` `5 * 1024 * 1024` byte limit, MIME/extension allowlist for JPG/PNG/WebP, non-empty size check, and magic-byte header verification on disk). If any file in a multi-file upload is invalid or oversized, the entire batch is rejected (`400` or `413`) and all temporary files from that request are removed.
- **Why Chosen:** Client-side checks alone can be bypassed, and file extensions can be renamed. Checking magic bytes plus size on the server prevents corrupted or disguised files from reaching `/uploads` or `/slideshow`, while atomic batch rejection avoids partial, confusing submissions.

## 5. Concurrent Uploads & Slideshow Synchronization
- **Requirement Gap:** "Safe handling for concurrent uploads" does not specify whether uploads are handled via queues, locks, or database transactions, or how the slideshow screen picks up new photos during playback.
- **Assumption:** Each uploaded file receives a unique name (`${Date.now()}-${crypto.randomUUID()}${ext}`) on disk to prevent filename collisions, SQLite runs in WAL mode (`PRAGMA journal_mode = WAL;`) with `PRAGMA busy_timeout = 5000;` and `BEGIN IMMEDIATE` write transactions, and the slideshow page polls `/api/slideshow` in the background every few seconds while keeping its local `5000 ms` per-slide timer intact.
- **Why Chosen:** Unique filenames eliminate disk overwrites during simultaneous requests, WAL mode + `BEGIN IMMEDIATE` prevents `SQLITE_BUSY` failures under concurrent writes and reads, and background polling updates the playlist seamlessly without jarring mid-slide resets on the display screen.

## 6. Slideshow Playback Timing & Empty State
- **Requirement Gap:** "Photos play for 5 seconds on a public slideshow display" does not define behavior when zero consented photos exist, when an image fails to load, or when `SLIDE_DURATION_MS` is configured via environment variables.
- **Assumption:** Each slide displays for `5000 ms` by default (configurable via `SLIDE_DURATION_MS`), loops back to the first slide after the last one, and shows a clear waiting/empty state when no consented photos are available.
- **Why Chosen:** A clean empty state and automatic loop ensure a public display can run continuously unattended from before the first visitor checks in through the end of an event.
