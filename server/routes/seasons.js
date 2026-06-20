const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole } = require('../middleware/roles');

const DB_PATH = path.join(__dirname, '..', '..', 'prod.db');
const ARCHIVES_DIR = path.join(__dirname, '..', '..', 'archives');
const UPLOADS_DIR = path.join(__dirname, '..', '..', 'uploads');

// GET /api/seasons
router.get('/', authenticateToken, (req, res) => {
  const seasons = db.prepare('SELECT * FROM seasons ORDER BY started_at DESC').all();
  res.json(seasons);
});

// GET /api/seasons/active
router.get('/active', authenticateToken, (req, res) => {
  const season = db.prepare("SELECT * FROM seasons WHERE ended_at IS NULL LIMIT 1").get();
  res.json(season || null);
});

// POST /api/seasons/start — supervisor only
router.post('/start', authenticateToken, requireRole('supervisor'), (req, res) => {
  const active = db.prepare("SELECT id FROM seasons WHERE ended_at IS NULL").get();
  if (active) return res.status(400).json({ error: 'A season is already active. End it first.' });

  const { name } = req.body;
  if (!name) return res.status(400).json({ error: 'Season name required' });

  const result = db.prepare("INSERT INTO seasons (name, started_at, created_by) VALUES (?, datetime('now'), ?)")
    .run(name, req.user.id);

  res.status(201).json({ id: result.lastInsertRowid, message: `Season "${name}" started` });
});

// POST /api/seasons/end — supervisor only
router.post('/end', authenticateToken, requireRole('supervisor'), (req, res) => {
  const active = db.prepare("SELECT * FROM seasons WHERE ended_at IS NULL LIMIT 1").get();
  if (!active) return res.status(400).json({ error: 'No active season to end' });

  try {
    // Create archive folder
    const safeName = active.name.replace(/[^a-zA-Z0-9_\-]/g, '_');
    const archiveFolder = path.join(ARCHIVES_DIR, `${safeName}_${Date.now()}`);
    fs.mkdirSync(archiveFolder, { recursive: true });

    // Copy database file
    fs.copyFileSync(DB_PATH, path.join(archiveFolder, 'prod.db'));

    // Copy uploads
    const archiveUploads = path.join(archiveFolder, 'uploads');
    fs.mkdirSync(archiveUploads, { recursive: true });
    if (fs.existsSync(UPLOADS_DIR)) {
      const files = fs.readdirSync(UPLOADS_DIR);
      files.forEach(f => {
        fs.copyFileSync(path.join(UPLOADS_DIR, f), path.join(archiveUploads, f));
      });
    }

    // Mark season as ended with archive path
    db.prepare("UPDATE seasons SET ended_at = datetime('now'), archive_path = ? WHERE id = ?")
      .run(archiveFolder, active.id);

    // Wipe operational data (keep users, machines, lines, config)
    db.prepare('DELETE FROM downtime_logs').run();
    db.prepare('DELETE FROM production_sessions').run();
    db.prepare('DELETE FROM line_programs').run();
    db.prepare('DELETE FROM operator_line_assignments').run();
    db.prepare('DELETE FROM alert_log').run();
    db.prepare('DELETE FROM audit_log').run();
    db.prepare('UPDATE lines SET active_today = 0').run();

    if (req.app.get('io')) {
      req.app.get('io').emit('season:ended', { season_id: active.id, name: active.name });
    }

    res.json({ message: `Season "${active.name}" archived successfully`, archive_path: archiveFolder });
  } catch (err) {
    console.error('Season archive error:', err);
    res.status(500).json({ error: 'Failed to archive season: ' + err.message });
  }
});

// GET /api/seasons/:id
router.get('/:id', authenticateToken, (req, res) => {
  const season = db.prepare('SELECT * FROM seasons WHERE id = ?').get(req.params.id);
  if (!season) return res.status(404).json({ error: 'Season not found' });
  res.json(season);
});

module.exports = router;
