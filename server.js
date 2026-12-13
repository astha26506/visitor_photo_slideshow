require('dotenv').config();

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { initDb, runAsync, getAsync, allAsync } = require('./db');

const app = express();

const PORT = Number(process.env.PORT) || 3000;
const MAX_FILE_SIZE_MB = Number(process.env.MAX_FILE_SIZE_MB) || 5;
const MAX_FILE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const SLIDE_DURATION_MS = Number(process.env.SLIDE_DURATION_MS) || 5000;

const rawUploadDir = process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads');
const UPLOAD_DIR = path.isAbsolute(rawUploadDir)
  ? rawUploadDir
  : path.resolve(process.cwd(), rawUploadDir);

const PUBLIC_DIR = path.join(__dirname, '..', 'public');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });

const ALLOWED_MIME_TO_EXT = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
};

function normalizeVisitorName(rawName) {
  return String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function formatDisplayName(rawName) {
  return String(rawName || '')
    .trim()
    .replace(/\s+/g, ' ');
}

function parseConsentFlag(value) {
  return (
    value === true ||
    value === 'true' ||
    value === 'on' ||
    value === '1' ||
    value === 1
  );
}

function hasValidImageSignature(filePath, mimeType) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, 'r');
    const header = Buffer.alloc(12);
    const bytesRead = fs.readSync(fd, header, 0, 12, 0);
    if (bytesRead < 4) return false;

    const canonical = mimeType === 'image/jpg' ? 'image/jpeg' : mimeType;

    if (canonical === 'image/jpeg') {
      return header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff;
    }

    if (canonical === 'image/png') {
      return (
        bytesRead >= 8 &&
        header[0] === 0x89 &&
        header[1] === 0x50 &&
        header[2] === 0x4e &&
        header[3] === 0x47 &&
        header[4] === 0x0d &&
        header[5] === 0x0a &&
        header[6] === 0x1a &&
        header[7] === 0x0a
      );
    }

    if (canonical === 'image/webp') {
      return (
        bytesRead >= 12 &&
        header.toString('ascii', 0, 4) === 'RIFF' &&
        header.toString('ascii', 8, 12) === 'WEBP'
      );
    }

    return false;
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close errors
      }
    }
  }
}

function removeUploadedFiles(files = []) {
  for (const file of files) {
    if (file && file.path) {
      fs.unlink(file.path, () => {});
    }
  }
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = ALLOWED_MIME_TO_EXT[file.mimetype] || '.img';
    const uniqueFilename = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, uniqueFilename);
  },
});

const upload = multer({
  storage,
  limits: {
    fileSize: MAX_FILE_BYTES,
    files: 20,
  },
  fileFilter: (_req, file, cb) => {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_MIME_TO_EXT, file.mimetype)) {
      const err = new Error('Only JPG, PNG, and WebP images are allowed.');
      err.statusCode = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1h' }));

app.get('/slideshow', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'slideshow.html'));
});

app.get('/api/health', async (_req, res) => {
  try {
    await getAsync('SELECT 1 AS ok;');
    res.json({ status: 'ok', slideDurationMs: SLIDE_DURATION_MS, maxFileSizeMb: MAX_FILE_SIZE_MB });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(500).json({ status: 'error' });
  }
});

app.post('/api/uploads', (req, res) => {
  upload.array('photos', 20)(req, res, async (err) => {
    const files = Array.isArray(req.files) ? req.files : [];

    if (err) {
      removeUploadedFiles(files);
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: `Each photo must be ${MAX_FILE_SIZE_MB} MB or smaller.`,
        });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          error: 'You can upload up to 20 photos per submission.',
        });
      }
      return res.status(err.statusCode || 400).json({
        error: err.message || 'File upload failed.',
      });
    }

    const displayName = formatDisplayName(req.body.name);
    const normalizedName = normalizeVisitorName(displayName);
    const consentGranted = parseConsentFlag(req.body.consent);

    if (!displayName || normalizedName.length < 1 || normalizedName.length > 100) {
      removeUploadedFiles(files);
      return res.status(400).json({
        error: 'Please enter a valid visitor name (1–100 characters).',
      });
    }

    if (!consentGranted) {
      removeUploadedFiles(files);
      return res.status(400).json({
        error: 'Explicit public display consent is required to add photos to the slideshow.',
      });
    }

    if (files.length === 0) {
      return res.status(400).json({
        error: `Please select at least one JPG, PNG, or WebP photo (max ${MAX_FILE_SIZE_MB} MB each).`,
      });
    }

    for (const file of files) {
      if (
        file.size <= 0 ||
        file.size > MAX_FILE_BYTES ||
        !hasValidImageSignature(file.path, file.mimetype)
      ) {
        removeUploadedFiles(files);
        return res.status(400).json({
          error: `"${file.originalname}" is either invalid/corrupted, not JPG/PNG/WebP, or exceeds ${MAX_FILE_SIZE_MB} MB.`,
        });
      }
    }

    let inTransaction = false;
    try {
      await runAsync('BEGIN IMMEDIATE;');
      inTransaction = true;

      await runAsync(
        `INSERT INTO visitors (name, normalized_name, created_at, updated_at)
         VALUES (?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(normalized_name) DO UPDATE SET
           name = excluded.name,
           updated_at = datetime('now');`,
        [displayName, normalizedName]
      );

      const visitor = await getAsync(
        'SELECT id, name, normalized_name FROM visitors WHERE normalized_name = ?;',
        [normalizedName]
      );

      const previousConsentedPhotos = await allAsync(
        `SELECT id, filename, original_name, created_at
         FROM photos
         WHERE visitor_id = ? AND public_consent = 1
         ORDER BY id ASC;`,
        [visitor.id]
      );

      const insertedPhotos = [];
      for (const file of files) {
        const canonicalMime = file.mimetype === 'image/jpg' ? 'image/jpeg' : file.mimetype;
        const result = await runAsync(
          `INSERT INTO photos (
             visitor_id, filename, original_name, mime_type, size_bytes, public_consent
           ) VALUES (?, ?, ?, ?, ?, 1);`,
          [visitor.id, file.filename, file.originalname, canonicalMime, file.size]
        );

        insertedPhotos.push({
          id: result.lastID,
          url: `/uploads/${file.filename}`,
          originalName: file.originalname,
          sizeBytes: file.size,
        });
      }

      await runAsync('COMMIT;');
      inTransaction = false;

      const isReturningVisitor = previousConsentedPhotos.length > 0;
      const totalActiveForVisitor = previousConsentedPhotos.length + insertedPhotos.length;

      return res.status(201).json({
        visitor: {
          id: visitor.id,
          name: visitor.name,
          isReturningVisitor,
          previousConsentedCount: previousConsentedPhotos.length,
          totalActiveSlidesForVisitor: totalActiveForVisitor,
        },
        uploaded: insertedPhotos,
        message: isReturningVisitor
          ? `Welcome back, ${visitor.name}! Added ${insertedPhotos.length} new photo(s). Your ${previousConsentedPhotos.length} previous consented photo(s) are also playing in the slideshow.`
          : `Thanks, ${visitor.name}! Uploaded ${insertedPhotos.length} photo(s) with public consent for the 5-second slideshow.`,
      });
    } catch (dbErr) {
      if (inTransaction) {
        try {
          await runAsync('ROLLBACK;');
        } catch {
          // Ignore rollback errors
        }
      }
      removeUploadedFiles(files);
      console.error('Error saving visitor upload:', dbErr);
      return res.status(500).json({
        error: 'Server error while saving your photos. Please try again.',
      });
    }
  });
});

app.get('/api/slideshow', async (_req, res) => {
  try {
    const rows = await allAsync(`
      SELECT
        p.id,
        p.filename,
        p.original_name,
        p.created_at,
        v.id AS visitor_id,
        v.name AS visitor_name,
        (
          SELECT COUNT(*)
          FROM photos prev
          WHERE prev.visitor_id = v.id
            AND prev.public_consent = 1
            AND prev.id < p.id
        ) AS prior_consented_photos,
        (
          SELECT COUNT(*)
          FROM photos all_v
          WHERE all_v.visitor_id = v.id
            AND all_v.public_consent = 1
        ) AS total_visitor_consented_photos
      FROM photos p
      JOIN visitors v ON v.id = p.visitor_id
      WHERE p.public_consent = 1
      ORDER BY p.id ASC;
    `);

    const slides = rows.map((row) => ({
      id: row.id,
      url: `/uploads/${row.filename}`,
      originalName: row.original_name,
      visitorId: row.visitor_id,
      visitorName: row.visitor_name,
      isPreviousPhotoOfReturningVisitor:
        row.prior_consented_photos > 0 || row.total_visitor_consented_photos > 1,
      createdAt: row.created_at,
    }));

    res.json({
      slideDurationMs: SLIDE_DURATION_MS,
      totalSlides: slides.length,
      slides,
    });
  } catch (err) {
    console.error('Error querying slideshow:', err);
    res.status(500).json({ error: 'Failed to load slideshow playlist.' });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Assignment 1: Visitor Photo Slideshow running at http://localhost:${PORT}`);
      console.log(`Visitor Check-In:  http://localhost:${PORT}/`);
      console.log(`Slideshow Display: http://localhost:${PORT}/slideshow`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize SQLite database:', err);
    process.exit(1);
  });
