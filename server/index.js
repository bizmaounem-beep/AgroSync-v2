const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const db = require('./db');
const { JWT_SECRET } = require('./middleware/auth');
const { authenticateToken } = require('./middleware/auth');

// Route imports
const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const machineRoutes = require('./routes/machines');
const lineRoutes = require('./routes/lines');
const programRoutes = require('./routes/programs');
const downtimeRoutes = require('./routes/downtime');
const kpiRoutes = require('./routes/kpi');
const seasonRoutes = require('./routes/seasons');
const exportRoutes = require('./routes/export');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const PORT = process.env.PORT || 3000;

// ─── Middleware ──────────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Static files
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/uploads', express.static(path.join(__dirname, '..', 'uploads')));

// Make io accessible in routes
app.set('io', io);

// ─── API Routes ──────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/machines', machineRoutes);
app.use('/api/lines', lineRoutes);
app.use('/api/programs', programRoutes);
app.use('/api/downtime', downtimeRoutes);
app.use('/api/kpi', kpiRoutes);
app.use('/api/seasons', seasonRoutes);
app.use('/api/export', exportRoutes);

app.get('/api/health', (req, res) => {
  const season = db.prepare("SELECT * FROM seasons WHERE ended_at IS NULL LIMIT 1").get();
  res.json({ status: 'ok', time: new Date().toISOString(), active_season: season });
});

// SPA fallback
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api') && !req.path.startsWith('/uploads')) {
    res.sendFile(path.join(__dirname, '..', 'public', 'index.html'));
  }
});

// ─── Socket.IO Auth & Connection ─────────────────────────────────────────────
// Map of userId -> socketId for targeted alerts
const userSockets = new Map();

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Auth token required'));
  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return next(new Error('Invalid token'));
    socket.user = user;
    next();
  });
});

io.on('connection', (socket) => {
  const { id, role, full_name } = socket.user;
  userSockets.set(id, socket.id);
  console.log(`🔌 Connected: ${full_name} (${role})`);

  socket.join(`role:${role}`);
  socket.join(`user:${id}`);

  socket.on('disconnect', () => {
    userSockets.delete(id);
    console.log(`⚡ Disconnected: ${full_name}`);
  });
});

// ─── Escalation Engine ───────────────────────────────────────────────────────
const ESCALATION_CHECK_INTERVAL = 60 * 1000; // every 60 seconds

function runEscalationCheck() {
  try {
    // Get all open downtimes
    const openDowntimes = db.prepare(`
      SELECT d.*, 
        l.machine_id,
        m.pilot_id,
        ec.threshold_minutes,
        strftime('%s', 'now') - strftime('%s', d.started_at) as elapsed_seconds
      FROM downtime_logs d
      JOIN lines l ON d.line_id = l.id
      JOIN machines m ON l.machine_id = m.id
      LEFT JOIN escalation_config ec ON ec.machine_id = m.id
      WHERE d.ended_at IS NULL
    `).all();

    openDowntimes.forEach(dt => {
      const threshold = dt.threshold_minutes || 30;
      const elapsedMinutes = (dt.elapsed_seconds || 0) / 60;

      // Level 1: Alert pilot if not already done
      if (elapsedMinutes >= threshold && !dt.escalated_pilot) {
        db.prepare('UPDATE downtime_logs SET escalated_pilot = 1 WHERE id = ?').run(dt.id);
        db.prepare(`
          INSERT INTO alert_log (downtime_id, level, sent_at)
          VALUES (?, 'pilot', datetime('now'))
        `).run(dt.id);

        const alertData = {
          type: 'escalation',
          level: 'pilot',
          downtime_id: dt.id,
          line_id: dt.line_id,
          machine_id: dt.machine_id,
          elapsed_minutes: Math.round(elapsedMinutes),
          threshold_minutes: threshold,
          message: `⚠️ Downtime alert: Line has been stopped for ${Math.round(elapsedMinutes)} minutes!`
        };

        // Notify the machine's pilot specifically
        if (dt.pilot_id) {
          io.to(`user:${dt.pilot_id}`).emit('alert:escalation', alertData);
        }
        io.to('role:pilot').emit('alert:escalation', alertData);
        console.log(`🚨 ESCALATION L1 → downtime #${dt.id} (${Math.round(elapsedMinutes)} min)`);
      }

      // Level 2: Escalate to supervisor if pilot hasn't acknowledged
      if (elapsedMinutes >= threshold * 2 && dt.escalated_pilot && !dt.escalated_supervisor) {
        // Check if pilot acknowledged
        const ack = db.prepare(`
          SELECT id FROM alert_log 
          WHERE downtime_id = ? AND level = 'pilot' AND acknowledged_at IS NOT NULL
        `).get(dt.id);

        if (!ack) {
          db.prepare('UPDATE downtime_logs SET escalated_supervisor = 1 WHERE id = ?').run(dt.id);
          db.prepare(`
            INSERT INTO alert_log (downtime_id, level, sent_at)
            VALUES (?, 'supervisor', datetime('now'))
          `).run(dt.id);

          const alertData = {
            type: 'escalation',
            level: 'supervisor',
            downtime_id: dt.id,
            line_id: dt.line_id,
            machine_id: dt.machine_id,
            elapsed_minutes: Math.round(elapsedMinutes),
            message: `🚨 URGENT: Downtime unattended for ${Math.round(elapsedMinutes)} minutes! Pilot did not respond.`
          };

          io.to('role:supervisor').emit('alert:escalation', alertData);
          console.log(`🆘 ESCALATION L2 → SUPERVISOR for downtime #${dt.id}`);
        }
      }
    });
  } catch (err) {
    console.error('Escalation check error:', err);
  }
}

setInterval(runEscalationCheck, ESCALATION_CHECK_INTERVAL);

// ─── Start Server ─────────────────────────────────────────────────────────────
db.initPromise.then(() => {
  server.listen(PORT, '0.0.0.0', () => {
    const interfaces = require('os').networkInterfaces();
    let localIP = 'localhost';
    Object.values(interfaces).flat().forEach(i => {
      if (i.family === 'IPv4' && !i.internal) localIP = i.address;
    });

    console.log('\n╔══════════════════════════════════════════════════╗');
    console.log('║         AgroSync Production Manager v1.0         ║');
    console.log('╚══════════════════════════════════════════════════╝');
    console.log(`\n  🖥️  Local:    http://localhost:${PORT}`);
    console.log(`  🌐  Network:  http://${localIP}:${PORT}`);
    console.log(`\n  📋  Default login:  admin / Admin@1234`);
    console.log(`  ⚙️  Escalation check: every 60 seconds\n`);
  });
}).catch(err => {
  console.error('❌ Failed to initialize database:', err);
  process.exit(1);
});

module.exports = { app, io };
