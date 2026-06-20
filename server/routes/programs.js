const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole, requireMinRole } = require('../middleware/roles');

// Multer storage configuration for label images
const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', '..', 'uploads'),
  filename: (req, file, cb) => {
    cb(null, `label_${Date.now()}_${file.originalname}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// ─── Catalogue Routes ────────────────────────────────────────────────────────

// GET /api/programs — Retrieve the list of static catalogue programs
router.get('/', authenticateToken, (req, res) => {
  const programs = db.prepare('SELECT * FROM programs ORDER BY created_at DESC').all();
  res.json(programs);
});

// POST /api/programs — Create a static catalogue program with optional top/bottom label image uploads
router.post('/', authenticateToken, requireMinRole('pilot'), upload.fields([
  { name: 'top_label_image', maxCount: 1 },
  { name: 'bottom_label_image', maxCount: 1 }
]), (req, res) => {
  const { name, clamshell_weight } = req.body;
  if (!name || !clamshell_weight) {
    return res.status(400).json({ error: 'Name and clamshell weight are required' });
  }

  const top_label_image_path = req.files && req.files['top_label_image'] ? `/uploads/${req.files['top_label_image'][0].filename}` : null;
  const bottom_label_image_path = req.files && req.files['bottom_label_image'] ? `/uploads/${req.files['bottom_label_image'][0].filename}` : null;

  try {
    const result = db.prepare('INSERT INTO programs (name, clamshell_weight, top_label_image_path, bottom_label_image_path) VALUES (?, ?, ?, ?)')
      .run(name, clamshell_weight, top_label_image_path, bottom_label_image_path);
    res.status(201).json({ id: result.lastInsertRowid, message: 'Catalogue program created' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// DELETE /api/programs/:id — Delete a program from the catalogue
router.delete('/:id', authenticateToken, requireMinRole('pilot'), (req, res) => {
  try {
    db.prepare('DELETE FROM programs WHERE id = ?').run(req.params.id);
    res.json({ message: 'Catalogue program deleted' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// ─── Daily Line Program Assignment Routes ─────────────────────────────────────

// GET /api/programs/assignments — Fetch daily assignments (optionally filtered by date)
router.get('/assignments', authenticateToken, (req, res) => {
  const { date } = req.query;
  let query = `
    SELECT lp.*, p.name as program_name, p.clamshell_weight, p.top_label_image_path, p.bottom_label_image_path,
           l.name as line_name, m.name as machine_name,
           u.full_name as operator_name, s.name as season_name
    FROM line_programs lp
    JOIN programs p ON lp.program_id = p.id
    JOIN lines l ON lp.line_id = l.id
    JOIN machines m ON l.machine_id = m.id
    JOIN users u ON lp.operator_id = u.id
    LEFT JOIN seasons s ON lp.season_id = s.id
    WHERE 1=1
  `;
  const params = [];

  if (date) {
    query += ' AND lp.date = ?';
    params.push(date);
  }

  if (req.user.role === 'pilot') {
    const machines = db.prepare('SELECT id FROM machines WHERE pilot_id = ?').all(req.user.id);
    const ids = machines.map(m => m.id);
    if (ids.length === 0) return res.json([]);
    query += ` AND l.machine_id IN (${ids.map(() => '?').join(',')})`;
    params.push(...ids);
  }

  query += ' ORDER BY lp.date DESC, lp.created_at DESC';
  res.json(db.prepare(query).all(...params));
});

// POST /api/programs/assignments — Assign a catalogue program to a line
router.post('/assignments', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { program_id, line_id, operator_id, date, target_qty } = req.body;
  if (!program_id || !line_id || !operator_id || !date) {
    return res.status(400).json({ error: 'program_id, line_id, operator_id, and date are required' });
  }

  const today = new Date().toISOString().split('T')[0];
  if (date < today) {
    return res.status(400).json({ error: 'Assignment date cannot be in the past' });
  }

  const season = db.prepare("SELECT id FROM seasons WHERE ended_at IS NULL LIMIT 1").get();
  try {
    const result = db.prepare(`
      INSERT INTO line_programs (program_id, line_id, operator_id, date, target_qty, season_id)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(program_id, line_id, operator_id, date, target_qty || null, season ? season.id : null);

    res.status(201).json({ id: result.lastInsertRowid, message: 'Program assigned to line successfully' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// PATCH /api/programs/assignments/:id/send — Send program to operator line
router.patch('/assignments/:id/send', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const assignment = db.prepare('SELECT * FROM line_programs WHERE id = ?').get(req.params.id);
  if (!assignment) return res.status(404).json({ error: 'Assignment not found' });
  if (assignment.is_started) return res.status(400).json({ error: 'Assignment already sent to line' });

  try {
    db.prepare("UPDATE line_programs SET is_started = 1, started_at = datetime('now') WHERE id = ?").run(req.params.id);

    // Auto-assign the operator to the line today
    db.prepare(`
      INSERT OR REPLACE INTO operator_line_assignments (operator_id, line_id, assigned_by, assigned_date)
      VALUES (?, ?, ?, ?)
    `).run(assignment.operator_id, assignment.line_id, req.user.id, assignment.date);

    if (req.app.get('io')) {
      const line = db.prepare('SELECT machine_id FROM lines WHERE id = ?').get(assignment.line_id);
      req.app.get('io').emit('program:sent', { 
        assignment_id: parseInt(req.params.id), 
        line_id: assignment.line_id,
        machine_id: line ? line.machine_id : null
      });
    }

    res.json({ message: 'Program sent to line' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// PUT /api/programs/assignments/:id — Edit daily run assignment (e.g., adjust program, operator, date)
router.put('/assignments/:id', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { program_id, line_id, operator_id, date } = req.body;
  const assignment = db.prepare('SELECT * FROM line_programs WHERE id = ?').get(req.params.id);
  if (!assignment) return res.status(404).json({ error: 'Assignment not found' });
  if (assignment.is_started) return res.status(400).json({ error: 'Cannot edit an active/sent program assignment' });

  const today = new Date().toISOString().split('T')[0];
  if (date && date < today) {
    return res.status(400).json({ error: 'Assignment date cannot be in the past' });
  }

  try {
    db.prepare(`
      UPDATE line_programs 
      SET program_id = ?, line_id = ?, operator_id = ?, date = ?
      WHERE id = ?
    `).run(
      program_id !== undefined ? program_id : assignment.program_id,
      line_id !== undefined ? line_id : assignment.line_id,
      operator_id !== undefined ? operator_id : assignment.operator_id,
      date !== undefined ? date : assignment.date,
      req.params.id
    );
    res.json({ message: 'Assignment updated' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// DELETE /api/programs/assignments/:id — Delete a daily run assignment
router.delete('/assignments/:id', authenticateToken, requireMinRole('pilot'), (req, res) => {
  try {
    db.prepare('DELETE FROM line_programs WHERE id = ?').run(req.params.id);
    res.json({ message: 'Assignment deleted' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

module.exports = router;
