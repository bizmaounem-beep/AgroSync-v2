const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole, requireMinRole } = require('../middleware/roles');

// GET /api/machines
router.get('/', authenticateToken, (req, res) => {
  let machines;
  if (req.user.role === 'pilot') {
    machines = db.prepare(`
      SELECT m.*, u.full_name as pilot_name FROM machines m
      LEFT JOIN users u ON m.pilot_id = u.id
      WHERE m.pilot_id = ? AND m.is_active = 1
    `).all(req.user.id);
  } else {
    machines = db.prepare(`
      SELECT m.*, u.full_name as pilot_name FROM machines m
      LEFT JOIN users u ON m.pilot_id = u.id
      WHERE m.is_active = 1 ORDER BY m.name
    `).all();
  }
  res.json(machines);
});

// GET /api/machines/:id
router.get('/:id', authenticateToken, (req, res) => {
  const machine = db.prepare(`
    SELECT m.*, u.full_name as pilot_name FROM machines m
    LEFT JOIN users u ON m.pilot_id = u.id
    WHERE m.id = ?
  `).get(req.params.id);
  if (!machine) return res.status(404).json({ error: 'Machine not found' });
  res.json(machine);
});

// POST /api/machines — supervisor only
router.post('/', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { name, pilot_id } = req.body;
  if (!name) return res.status(400).json({ error: 'Machine name required' });
  const result = db.prepare('INSERT INTO machines (name, pilot_id) VALUES (?, ?)').run(name, pilot_id || null);
  res.status(201).json({ id: result.lastInsertRowid, message: 'Machine created' });
});

// PUT /api/machines/:id — supervisor only
router.put('/:id', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { name, pilot_id, is_active } = req.body;
  const machine = db.prepare('SELECT * FROM machines WHERE id = ?').get(req.params.id);
  if (!machine) return res.status(404).json({ error: 'Machine not found' });
  db.prepare('UPDATE machines SET name=?, pilot_id=?, is_active=? WHERE id=?')
    .run(name || machine.name, pilot_id !== undefined ? pilot_id : machine.pilot_id,
      is_active !== undefined ? is_active : machine.is_active, req.params.id);
  res.json({ message: 'Machine updated' });
});

// DELETE /api/machines/:id — supervisor only (soft delete)
router.delete('/:id', authenticateToken, requireRole('supervisor'), (req, res) => {
  db.prepare('UPDATE machines SET is_active = 0 WHERE id = ?').run(req.params.id);
  res.json({ message: 'Machine deactivated' });
});

// GET /api/machines/:id/escalation-config
router.get('/:id/escalation', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const config = db.prepare('SELECT * FROM escalation_config WHERE machine_id = ?').get(req.params.id);
  res.json(config || { threshold_minutes: 30 });
});

// PUT /api/machines/:id/escalation — supervisor only
router.put('/:id/escalation', authenticateToken, requireRole('supervisor'), (req, res) => {
  const { threshold_minutes } = req.body;
  db.prepare(`
    INSERT INTO escalation_config (machine_id, threshold_minutes, set_by, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(machine_id) DO UPDATE SET threshold_minutes=excluded.threshold_minutes,
    set_by=excluded.set_by, updated_at=excluded.updated_at
  `).run(req.params.id, threshold_minutes || 30, req.user.id);
  res.json({ message: 'Escalation config updated' });
});

// GET /api/machines/:id/kpi-config
router.get('/:id/kpi', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const config = db.prepare('SELECT * FROM kpi_config WHERE machine_id = ?').get(req.params.id);
  res.json(config || { use_technical_only: 0 });
});

// PUT /api/machines/:id/kpi — pilot+
router.put('/:id/kpi', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { use_technical_only } = req.body;
  db.prepare(`
    INSERT INTO kpi_config (machine_id, use_technical_only, set_by, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(machine_id) DO UPDATE SET use_technical_only=excluded.use_technical_only,
    set_by=excluded.set_by, updated_at=excluded.updated_at
  `).run(req.params.id, use_technical_only ? 1 : 0, req.user.id);
  res.json({ message: 'KPI config updated' });
});

module.exports = router;
