const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex'
);

function waitForHealth(url, timeoutMs = 8000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    async function poll() {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
      } catch {
        // Retry until ready
      }
      if (Date.now() - start > timeoutMs) {
        return reject(new Error('Server did not become healthy in time'));
      }
      setTimeout(poll, 150);
    }
    poll();
  });
}

describe('Visitor Photo Slideshow API', () => {
  let tmpDir;
  let serverProc;
  const port = 3456;
  const baseUrl = `http://127.0.0.1:${port}`;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'slideshow-test-'));
    const dbPath = path.join(tmpDir, 'test.db');
    const uploadDir = path.join(tmpDir, 'uploads');

    serverProc = spawn(process.execPath, ['src/server.js'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PORT: String(port),
        DB_PATH: dbPath,
        UPLOAD_DIR: uploadDir,
      },
      stdio: 'pipe',
    });

    await waitForHealth(`${baseUrl}/api/health`);
  });

  after(() => {
    if (serverProc) {
      serverProc.kill('SIGTERM');
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('rejects upload when public consent is unchecked', async () => {
    const fd = new FormData();
    fd.append('name', 'Aarav Shah');
    fd.append('consent', 'false');
    fd.append('photos', new File([TINY_PNG], 'sample.png', { type: 'image/png' }));

    const res = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: fd });
    assert.equal(res.status, 400);
  });

  it('rejects files larger than 5 MB', async () => {
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 10, 0xff);
    const fd = new FormData();
    fd.append('name', 'Aarav Shah');
    fd.append('consent', 'true');
    fd.append('photos', new File([oversized], 'too-big.png', { type: 'image/png' }));

    const res = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: fd });
    assert.ok(res.status === 400 || res.status === 413);
  });

  it('accepts valid upload and preserves prior consented photos for returning visitor', async () => {
    const fd1 = new FormData();
    fd1.append('name', 'Riya Patel');
    fd1.append('consent', 'true');
    fd1.append('photos', new File([TINY_PNG], 'visit1.png', { type: 'image/png' }));

    const res1 = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: fd1 });
    assert.equal(res1.status, 201);

    const fd2 = new FormData();
    fd2.append('name', 'riya patel');
    fd2.append('consent', 'true');
    fd2.append('photos', new File([TINY_PNG], 'visit2.png', { type: 'image/png' }));

    const res2 = await fetch(`${baseUrl}/api/uploads`, { method: 'POST', body: fd2 });
    assert.equal(res2.status, 201);
    const body2 = await res2.json();
    assert.equal(body2.visitor.isReturningVisitor, true);
    assert.equal(body2.visitor.previousConsentedCount, 1);

    const slideRes = await fetch(`${baseUrl}/api/slideshow`);
    assert.equal(slideRes.status, 200);
    const slideData = await slideRes.json();
    assert.equal(slideData.slideDurationMs, 5000);
    assert.equal(slideData.totalSlides, 2);
  });
});
