const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole, requireMinRole } = require('../middleware/roles');

// GET /api/lines — filtered by role
router.get('/', authenticateToken, (req, res) => {
  const { machine_id } = req.query;
  let lines;

  if (req.user.role === 'operator') {
    // Show only lines assigned to this operator today OR lines for their machine
    const today = new Date().toISOString().split('T')[0];
    lines = db.prepare(`
      SELECT l.*, m.name as machine_name,
        ola.id as assignment_id,
        ps.id as active_session_id,
        ps.started_at as session_started,
        p.id as pending_program_id,
        p.name as pending_program_name,
        p.clamshell_weight as pending_program_weight,
        p.top_label_image_path as pending_program_top_image,
        p.bottom_label_image_path as pending_program_bottom_image,
        lp.target_qty as pending_program_qty
      FROM lines l
      JOIN machines m ON l.machine_id = m.id
      LEFT JOIN operator_line_assignments ola 
        ON ola.line_id = l.id AND ola.operator_id = ? AND ola.assigned_date = ?
      LEFT JOIN production_sessions ps 
        ON ps.line_id = l.id AND ps.ended_at IS NULL
      LEFT JOIN line_programs lp 
        ON lp.line_id = l.id AND lp.date = ? AND lp.is_started = 1
      LEFT JOIN programs p 
        ON lp.program_id = p.id
      WHERE l.is_active = 1 AND l.active_today = 1
      ORDER BY lp.created_at DESC, l.name
    `).all(req.user.id, today, today);
  } else if (req.user.role === 'pilot') {
    const pilot = db.prepare("SELECT id FROM machines WHERE pilot_id = ?").all(req.user.id);
    const machineIds = pilot.map(m => m.id);
    if (machineIds.length === 0) return res.json([]);
    
    const placeholders = machineIds.map(() => '?').join(',');
    lines = db.prepare(`
      SELECT l.*, m.name as machine_name,
        ps.id as active_session_id,
        u.full_name as operator_name
      FROM lines l
      JOIN machines m ON l.machine_id = m.id
      LEFT JOIN production_sessions ps ON ps.line_id = l.id AND ps.ended_at IS NULL
      LEFT JOIN users u ON ps.operator_id = u.id
      WHERE l.is_active = 1 AND l.machine_id IN (${placeholders})
      ORDER BY m.name, l.name
    `).all(...machineIds);
  } else {
    const query = machine_id
      ? 'SELECT l.*, m.name as machine_name FROM lines l JOIN machines m ON l.machine_id = m.id WHERE l.machine_id = ? AND l.is_active = 1 ORDER BY l.name'
      : 'SELECT l.*, m.name as machine_name FROM lines l JOIN machines m ON l.machine_id = m.id WHERE l.is_active = 1 ORDER BY m.name, l.name';
    lines = machine_id ? db.prepare(query).all(machine_id) : db.prepare(query).all();
  }

  res.json(lines);
});

// POST /api/lines — supervisor only
router.post('/', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { name, machine_id } = req.body;
  if (!name || !machine_id) return res.status(400).json({ error: 'Name and machine_id required' });
  const result = db.prepare('INSERT INTO lines (name, machine_id) VALUES (?, ?)').run(name, machine_id);
  res.status(201).json({ id: result.lastInsertRowid, message: 'Line created' });
});

// PUT /api/lines/:id — supervisor+
router.put('/:id', authenticateToken, requireMinRole('supervisor'), (req, res) => {
  const { name, is_active } = req.body;
  const line = db.prepare('SELECT * FROM lines WHERE id = ?').get(req.params.id);
  if (!line) return res.status(404).json({ error: 'Line not found' });
  db.prepare('UPDATE lines SET name=?, is_active=? WHERE id=?')
    .run(name || line.name, is_active !== undefined ? is_active : line.is_active, req.params.id);
  res.json({ message: 'Line updated' });
});

// PATCH /api/lines/:id/active-today — pilot+ (enable/disable line for today)
router.patch('/:id/active-today', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { active_today } = req.body;
  db.prepare('UPDATE lines SET active_today = ? WHERE id = ?').run(active_today ? 1 : 0, req.params.id);
  
  // Broadcast via Socket.IO if available
  if (req.app.get('io')) {
    req.app.get('io').emit('line:status-changed', { line_id: parseInt(req.params.id), active_today });
  }
  
  res.json({ message: 'Line status updated' });
});

// GET /api/lines/:id/assignments — today's operator assignments
router.get('/:id/assignments', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  const assignments = db.prepare(`
    SELECT ola.*, u.full_name, u.username, u.photo_path
    FROM operator_line_assignments ola
    JOIN users u ON ola.operator_id = u.id
    WHERE ola.line_id = ? AND ola.assigned_date = ?
  `).all(req.params.id, today);
  res.json(assignments);
});

// POST /api/lines/:id/assignments — pilot can assign operators
router.post('/:id/assignments', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { operator_id } = req.body;
  const today = new Date().toISOString().split('T')[0];
  try {
    db.prepare(`
      INSERT OR IGNORE INTO operator_line_assignments (operator_id, line_id, assigned_by, assigned_date)
      VALUES (?, ?, ?, ?)
    `).run(operator_id, req.params.id, req.user.id, today);
    res.status(201).json({ message: 'Operator assigned to line' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// DELETE /api/lines/:id/assignments/:operator_id
router.delete('/:id/assignments/:operator_id', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  db.prepare(`
    DELETE FROM operator_line_assignments 
    WHERE line_id = ? AND operator_id = ? AND assigned_date = ?
  `).run(req.params.id, req.params.operator_id, today);
  res.json({ message: 'Assignment removed' });
});

// DELETE /api/lines/:id — supervisor only
router.delete('/:id', authenticateToken, requireRole('supervisor'), (req, res) => {
  db.prepare('UPDATE lines SET is_active = 0 WHERE id = ?').run(req.params.id);
  res.json({ message: 'Line deactivated' });
});

module.exports = router;
