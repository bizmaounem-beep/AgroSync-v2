const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole, requireMinRole } = require('../middleware/roles');

const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', '..', 'uploads'),
  filename: (req, file, cb) => cb(null, `fault_${Date.now()}_${file.originalname}`)
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

// GET /api/downtime — list downtime logs
router.get('/', authenticateToken, (req, res) => {
  const { line_id, date, open_only, machine_id } = req.query;
  let query = `
    SELECT d.*, 
      st.name as stop_type_name, st.category, st.is_maintenance,
      u.full_name as operator_name,
      l.name as line_name,
      m.name as machine_name,
      m.id as machine_id
    FROM downtime_logs d
    JOIN stop_types st ON d.stop_type_id = st.id
    JOIN users u ON d.logged_by = u.id
    JOIN lines l ON d.line_id = l.id
    JOIN machines m ON l.machine_id = m.id
    WHERE 1=1
  `;
  const params = [];

  if (line_id) { query += ' AND d.line_id = ?'; params.push(line_id); }
  if (machine_id) { query += ' AND m.id = ?'; params.push(machine_id); }
  if (date) { query += ' AND date(d.started_at) = ?'; params.push(date); }
  if (open_only === 'true') { query += ' AND d.ended_at IS NULL'; }

  // Operators only see their own
  if (req.user.role === 'operator') {
    query += ' AND d.logged_by = ?';
    params.push(req.user.id);
  }
  // Pilots only see their machines
  if (req.user.role === 'pilot') {
    const machines = db.prepare('SELECT id FROM machines WHERE pilot_id = ?').all(req.user.id);
    const ids = machines.map(m => m.id);
    if (ids.length === 0) return res.json([]);
    query += ` AND m.id IN (${ids.map(() => '?').join(',')})`;
    params.push(...ids);
  }

  query += ' ORDER BY d.started_at DESC LIMIT 500';
  res.json(db.prepare(query).all(...params));
});

// POST /api/downtime/start — operator starts a downtime
router.post('/start', authenticateToken, upload.single('photo'), (req, res) => {
  const { line_id, stop_type_id, notes, session_id } = req.body;
  if (!line_id || !stop_type_id) return res.status(400).json({ error: 'line_id and stop_type_id required' });

  // Check no open downtime on this line
  const existing = db.prepare('SELECT id FROM downtime_logs WHERE line_id = ? AND ended_at IS NULL').get(line_id);
  if (existing) return res.status(409).json({ error: 'A downtime is already open on this line', existing_id: existing.id });

  const season = db.prepare("SELECT id FROM seasons WHERE ended_at IS NULL LIMIT 1").get();
  const photo_path = req.file ? `/uploads/${req.file.filename}` : null;

  const result = db.prepare(`
    INSERT INTO downtime_logs (line_id, stop_type_id, notes, photo_path, logged_by, session_id, season_id, started_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
  `).run(line_id, stop_type_id, notes || null, photo_path, req.user.id, session_id || null, season ? season.id : null);

  const downtime = db.prepare(`
    SELECT d.*, st.name as stop_type_name, l.name as line_name
    FROM downtime_logs d
    JOIN stop_types st ON d.stop_type_id = st.id
    JOIN lines l ON d.line_id = l.id
    WHERE d.id = ?
  `).get(result.lastInsertRowid);

  if (req.app.get('io')) {
    req.app.get('io').emit('downtime:started', downtime);
  }

  res.status(201).json(downtime);
});

// PATCH /api/downtime/:id/end — operator ends a downtime
router.patch('/:id/end', authenticateToken, (req, res) => {
  const downtime = db.prepare('SELECT * FROM downtime_logs WHERE id = ?').get(req.params.id);
  if (!downtime) return res.status(404).json({ error: 'Downtime not found' });
  if (downtime.ended_at) return res.status(400).json({ error: 'Downtime already ended' });

  // Only the logger or pilot/supervisor can end it
  if (req.user.role === 'operator' && downtime.logged_by !== req.user.id) {
    return res.status(403).json({ error: 'Not your downtime' });
  }

  const now = new Date();
  const started = new Date(downtime.started_at + ' UTC');
  const duration_minutes = (now - started) / 60000;

  db.prepare(`
    UPDATE downtime_logs 
    SET ended_at = datetime('now'), duration_minutes = ?
    WHERE id = ?
  `).run(duration_minutes, req.params.id);

  const updated = db.prepare('SELECT * FROM downtime_logs WHERE id = ?').get(req.params.id);

  if (req.app.get('io')) {
    req.app.get('io').emit('downtime:ended', updated);
  }

  res.json(updated);
});

// PUT /api/downtime/:id — edit a downtime (pilot: today only; supervisor: any time)
router.put('/:id', authenticateToken, requireMinRole('pilot'), upload.single('photo'), (req, res) => {
  const downtime = db.prepare('SELECT * FROM downtime_logs WHERE id = ?').get(req.params.id);
  if (!downtime) return res.status(404).json({ error: 'Downtime not found' });

  // Pilot can only edit today's records
  if (req.user.role === 'pilot') {
    const today = new Date().toISOString().split('T')[0];
    if (!downtime.started_at.startsWith(today)) {
      return res.status(403).json({ error: 'Pilots can only edit today\'s downtime records' });
    }
  }

  const { stop_type_id, notes, started_at, ended_at } = req.body;
  const photo_path = req.file ? `/uploads/${req.file.filename}` : downtime.photo_path;

  // Convert inputs to UTC before saving to the DB
  const toUTCStr = (localStr) => {
    if (!localStr) return null;
    const dateObj = new Date(localStr.replace(' ', 'T'));
    if (isNaN(dateObj.getTime())) return localStr;
    return dateObj.toISOString().replace('T', ' ').slice(0, 19);
  };

  const newStartUTC = started_at ? toUTCStr(started_at) : downtime.started_at;
  const newEndUTC = ended_at ? toUTCStr(ended_at) : downtime.ended_at;

  let duration_minutes = downtime.duration_minutes;
  if (newStartUTC && newEndUTC) {
    duration_minutes = (new Date(newEndUTC + ' UTC') - new Date(newStartUTC + ' UTC')) / 60000;
  }

  // Audit log
  db.prepare(`
    INSERT INTO audit_log (entity, entity_id, action, changed_by, old_value, new_value, changed_at)
    VALUES ('downtime', ?, 'edit', ?, ?, ?, datetime('now'))
  `).run(req.params.id, req.user.id, JSON.stringify(downtime), JSON.stringify(req.body));

  db.prepare(`
    UPDATE downtime_logs 
    SET stop_type_id=?, notes=?, photo_path=?, started_at=?, ended_at=?, 
        duration_minutes=?, modified_by=?, modified_at=datetime('now')
    WHERE id=?
  `).run(
    stop_type_id || downtime.stop_type_id,
    notes !== undefined ? notes : downtime.notes,
    photo_path,
    newStartUTC, newEndUTC, duration_minutes,
    req.user.id, req.params.id
  );

  if (req.app.get('io')) {
    req.app.get('io').emit('downtime:updated', { id: parseInt(req.params.id) });
  }

  res.json({ message: 'Downtime updated' });
});

// GET /api/downtime/stop-types
router.get('/stop-types', authenticateToken, (req, res) => {
  const showAll = req.query.all === 'true' && req.user.role !== 'operator';
  let query = 'SELECT * FROM stop_types';
  if (!showAll) {
    query += ' WHERE is_active = 1';
  }
  query += ' ORDER BY category, name';
  const types = db.prepare(query).all();
  res.json(types);
});

// PUT /api/downtime/categories/rename — supervisor only
router.put('/categories/rename', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { oldName, newName } = req.body;
  if (!oldName || !newName) return res.status(400).json({ error: 'oldName and newName required' });
  
  const trimmedOld = oldName.trim();
  const trimmedNew = newName.trim();
  if (!trimmedNew) return res.status(400).json({ error: 'newName cannot be empty' });

  db.prepare('UPDATE stop_types SET category = ? WHERE category = ?').run(trimmedNew, trimmedOld);
  res.json({ message: `Category renamed from '${trimmedOld}' to '${trimmedNew}'` });
});

// POST /api/downtime/stop-types — supervisor only
router.post('/stop-types', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { name, category, is_maintenance, icon } = req.body;
  if (!name) return res.status(400).json({ error: 'Name required' });
  const result = db.prepare('INSERT INTO stop_types (name, category, is_maintenance, icon, created_by) VALUES (?, ?, ?, ?, ?)')
    .run(name, category || 'operational', is_maintenance ? 1 : 0, icon || null, req.user.id);
  res.status(201).json({ id: result.lastInsertRowid });
});

// PUT /api/downtime/stop-types/:id — supervisor only
router.put('/stop-types/:id', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { name, category, is_maintenance, is_active, icon } = req.body;
  const st = db.prepare('SELECT * FROM stop_types WHERE id = ?').get(req.params.id);
  if (!st) return res.status(404).json({ error: 'Stop type not found' });
  db.prepare('UPDATE stop_types SET name=?, category=?, is_maintenance=?, is_active=?, icon=? WHERE id=?')
    .run(name || st.name, category || st.category,
      is_maintenance !== undefined ? (is_maintenance ? 1 : 0) : st.is_maintenance,
      is_active !== undefined ? (is_active ? 1 : 0) : st.is_active,
      icon !== undefined ? icon : st.icon,
      req.params.id);
  res.json({ message: 'Stop type updated' });
});

// DELETE /api/downtime/stop-types/:id — supervisor only
router.delete('/stop-types/:id', authenticateToken, requireRole('supervisor'), (req, res) => {
  db.prepare('UPDATE stop_types SET is_active = 0 WHERE id = ?').run(req.params.id);
  res.json({ message: 'Stop type deactivated' });
});

// POST /api/downtime/:id/acknowledge-alert
router.post('/:id/acknowledge', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { level } = req.body;
  db.prepare(`
    UPDATE alert_log SET acknowledged_at = datetime('now'), acknowledged_by = ?
    WHERE downtime_id = ? AND level = ? AND acknowledged_at IS NULL
  `).run(req.user.id, req.params.id, level);
  res.json({ message: 'Alert acknowledged' });
});

// POST /api/downtime/sessions/start — operator starts a production session
router.post('/sessions/start', authenticateToken, (req, res) => {
  const { line_id, program_id } = req.body;
  if (!line_id) return res.status(400).json({ error: 'line_id required' });

  const existing = db.prepare('SELECT id FROM production_sessions WHERE line_id = ? AND ended_at IS NULL').get(line_id);
  if (existing) return res.status(409).json({ error: 'Session already active', session_id: existing.id });

  const season = db.prepare("SELECT id FROM seasons WHERE ended_at IS NULL LIMIT 1").get();
  const result = db.prepare(`
    INSERT INTO production_sessions (line_id, operator_id, program_id, season_id)
    VALUES (?, ?, ?, ?)
  `).run(line_id, req.user.id, program_id || null, season ? season.id : null);

  if (req.app.get('io')) {
    req.app.get('io').emit('session:started', { session_id: result.lastInsertRowid, line_id: parseInt(line_id) });
  }

  res.status(201).json({ session_id: result.lastInsertRowid });
});

// PATCH /api/downtime/sessions/:id/end
router.patch('/sessions/:id/end', authenticateToken, (req, res) => {
  db.prepare("UPDATE production_sessions SET ended_at = datetime('now') WHERE id = ?").run(req.params.id);
  if (req.app.get('io')) {
    req.app.get('io').emit('session:ended', { session_id: parseInt(req.params.id) });
  }
  res.json({ message: 'Session ended' });
});

module.exports = router;
