const express = require('express');
const router = express.Router();
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireMinRole } = require('../middleware/roles');

// Calculate MTBF and MTTR for a machine
function calcKPIs(machine_id, filters = {}) {
  const config = db.prepare('SELECT * FROM kpi_config WHERE machine_id = ?').get(machine_id) || { use_technical_only: 0 };

  let whereClause = 'WHERE l.machine_id = ? AND d.ended_at IS NOT NULL';
  const params = [machine_id];

  if (config.use_technical_only) {
    whereClause += ' AND st.is_maintenance = 1';
  }
  if (filters.date) {
    whereClause += ' AND date(d.started_at) = ?';
    params.push(filters.date);
  }
  if (filters.month) {
    whereClause += " AND strftime('%Y-%m', d.started_at) = ?";
    params.push(filters.month);
  }
  if (filters.season_id) {
    whereClause += ' AND d.season_id = ?';
    params.push(filters.season_id);
  }

  const faults = db.prepare(`
    SELECT d.duration_minutes, d.started_at, d.ended_at, d.line_id
    FROM downtime_logs d
    JOIN lines l ON d.line_id = l.id
    JOIN stop_types st ON d.stop_type_id = st.id
    ${whereClause}
    ORDER BY d.started_at ASC
  `).all(...params);

  if (faults.length === 0) return { mtbf: null, mttr: null, fault_count: 0, total_downtime_minutes: 0 };

  const total_downtime = faults.reduce((sum, f) => sum + (f.duration_minutes || 0), 0);
  const mttr = faults.length > 0 ? total_downtime / faults.length : 0;

  // MTBF: (Total operating time) / (Number of failures)
  // Operating time = time between fault end and next fault start
  let total_operating_time = 0;
  for (let i = 1; i < faults.length; i++) {
    const prevEnd = new Date(faults[i - 1].ended_at);
    const currStart = new Date(faults[i].started_at);
    const gap = (currStart - prevEnd) / 60000;
    if (gap > 0) total_operating_time += gap;
  }

  const mtbf = faults.length > 1 ? total_operating_time / (faults.length - 1) : null;

  return {
    mtbf: mtbf ? Math.round(mtbf * 100) / 100 : null,
    mttr: Math.round(mttr * 100) / 100,
    fault_count: faults.length,
    total_downtime_minutes: Math.round(total_downtime * 100) / 100
  };
}

// GET /api/kpi/machine/:id
router.get('/machine/:id', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { date, month, season_id } = req.query;
  const kpis = calcKPIs(req.params.id, { date, month, season_id });
  res.json(kpis);
});

// GET /api/kpi/all — summary for all machines
router.get('/all', authenticateToken, requireMinRole('supervisor'), (req, res) => {
  const { date, month } = req.query;
  const machines = db.prepare('SELECT * FROM machines WHERE is_active = 1').all();
  const results = machines.map(m => ({
    machine_id: m.id,
    machine_name: m.name,
    ...calcKPIs(m.id, { date, month })
  }));
  res.json(results);
});

// GET /api/kpi/lines — per-line breakdown
router.get('/lines', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const { machine_id, date, month } = req.query;
  let lineQuery = 'SELECT l.*, m.name as machine_name FROM lines l JOIN machines m ON l.machine_id = m.id WHERE l.is_active = 1';
  const params = [];
  if (machine_id) { lineQuery += ' AND l.machine_id = ?'; params.push(machine_id); }

  const lines = db.prepare(lineQuery).all(...params);

  const results = lines.map(line => {
    let whereClause = 'WHERE d.line_id = ? AND d.ended_at IS NOT NULL';
    const p = [line.id];
    if (date) { whereClause += ' AND date(d.started_at) = ?'; p.push(date); }
    if (month) { whereClause += " AND strftime('%Y-%m', d.started_at) = ?"; p.push(month); }

    const faults = db.prepare(`
      SELECT d.duration_minutes, d.started_at, d.ended_at
      FROM downtime_logs d
      JOIN stop_types st ON d.stop_type_id = st.id
      ${whereClause}
      ORDER BY d.started_at ASC
    `).all(...p);

    const total_downtime = faults.reduce((s, f) => s + (f.duration_minutes || 0), 0);
    const mttr = faults.length ? total_downtime / faults.length : null;
    let total_op = 0;
    for (let i = 1; i < faults.length; i++) {
      const gap = (new Date(faults[i].started_at) - new Date(faults[i - 1].ended_at)) / 60000;
      if (gap > 0) total_op += gap;
    }
    const mtbf = faults.length > 1 ? total_op / (faults.length - 1) : null;

    return {
      line_id: line.id,
      line_name: line.name,
      machine_name: line.machine_name,
      mtbf: mtbf ? Math.round(mtbf * 100) / 100 : null,
      mttr: mttr ? Math.round(mttr * 100) / 100 : null,
      fault_count: faults.length,
      total_downtime_minutes: Math.round(total_downtime * 100) / 100
    };
  });

  res.json(results);
});

// GET /api/kpi/dashboard — real-time snapshot for coordinator
router.get('/dashboard', authenticateToken, requireMinRole('supervisor'), (req, res) => {
  const today = new Date().toISOString().split('T')[0];

  const activeSessions = db.prepare(`
    SELECT ps.*, l.name as line_name, m.name as machine_name, u.full_name as operator_name
    FROM production_sessions ps
    JOIN lines l ON ps.line_id = l.id
    JOIN machines m ON l.machine_id = m.id
    JOIN users u ON ps.operator_id = u.id
    WHERE ps.ended_at IS NULL
  `).all();

  const openDowntimes = db.prepare(`
    SELECT d.*, l.name as line_name, m.name as machine_name, st.name as stop_type_name
    FROM downtime_logs d
    JOIN lines l ON d.line_id = l.id
    JOIN machines m ON l.machine_id = m.id
    JOIN stop_types st ON d.stop_type_id = st.id
    WHERE d.ended_at IS NULL
  `).all();

  const todayStats = db.prepare(`
    SELECT 
      COUNT(*) as total_faults,
      SUM(duration_minutes) as total_downtime,
      COUNT(DISTINCT line_id) as affected_lines
    FROM downtime_logs
    WHERE date(started_at) = ? AND ended_at IS NOT NULL
  `).get(today);

  const machines = db.prepare('SELECT * FROM machines WHERE is_active = 1').all();
  const kpiSummary = machines.map(m => ({
    machine_id: m.id,
    machine_name: m.name,
    ...calcKPIs(m.id, { date: today })
  }));

  res.json({ activeSessions, openDowntimes, todayStats, kpiSummary });
});

module.exports = router;
