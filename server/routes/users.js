const express = require('express');
const router = express.Router();
const bcrypt = require('bcrypt');
const multer = require('multer');
const path = require('path');
const db = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { requireRole, requireMinRole } = require('../middleware/roles');

const storage = multer.diskStorage({
  destination: path.join(__dirname, '..', '..', 'uploads'),
  filename: (req, file, cb) => {
    cb(null, `user_${Date.now()}_${file.originalname}`);
  }
});
const upload = multer({ storage, limits: { fileSize: 5 * 1024 * 1024 } });

// GET /api/users — supervisor+
router.get('/', authenticateToken, requireMinRole('supervisor'), (req, res) => {
  const users = db.prepare('SELECT id, username, role, full_name, photo_path, is_active, created_at FROM users ORDER BY created_at DESC').all();
  res.json(users);
});

// GET /api/users/operators — pilot+ (for assignments)
router.get('/operators', authenticateToken, requireMinRole('pilot'), (req, res) => {
  const operators = db.prepare("SELECT id, username, full_name, photo_path FROM users WHERE role = 'operator' AND is_active = 1").all();
  res.json(operators);
});

// GET /api/users/pilots — supervisor+
router.get('/pilots', authenticateToken, requireMinRole('supervisor'), (req, res) => {
  const pilots = db.prepare("SELECT id, username, full_name FROM users WHERE role = 'pilot' AND is_active = 1").all();
  res.json(pilots);
});

// POST /api/users — supervisor only
router.post('/', authenticateToken, requireRole('supervisor'), upload.single('photo'), (req, res) => {
  const { username, password, role, full_name } = req.body;

  if (!username || !password || !role || !full_name) {
    return res.status(400).json({ error: 'All fields required' });
  }
  if (password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }
  const validRoles = ['operator', 'pilot', 'supervisor', 'coordinator'];
  if (!validRoles.includes(role)) {
    return res.status(400).json({ error: 'Invalid role' });
  }

  const hash = bcrypt.hashSync(password, 10);
  const photo_path = req.file ? `/uploads/${req.file.filename}` : null;

  try {
    const result = db.prepare(
      'INSERT INTO users (username, password_hash, role, full_name, photo_path) VALUES (?, ?, ?, ?, ?)'
    ).run(username, hash, role, full_name, photo_path);
    res.status(201).json({ id: result.lastInsertRowid, message: 'User created' });
  } catch (e) {
    if (e.message.includes('UNIQUE')) return res.status(409).json({ error: 'Username already exists' });
    throw e;
  }
});

// PUT /api/users/:id — supervisor only
router.put('/:id', authenticateToken, requireRole('supervisor'), upload.single('photo'), (req, res) => {
  const { username, password, role, full_name, is_active } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });

  if (password && password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  const hash = password ? bcrypt.hashSync(password, 10) : user.password_hash;
  const photo_path = req.file ? `/uploads/${req.file.filename}` : user.photo_path;

  db.prepare(`
    UPDATE users SET username=?, password_hash=?, role=?, full_name=?, photo_path=?, is_active=? WHERE id=?
  `).run(
    username || user.username,
    hash,
    role || user.role,
    full_name || user.full_name,
    photo_path,
    is_active !== undefined ? (is_active === 'true' || is_active === true ? 1 : 0) : user.is_active,
    req.params.id
  );

  res.json({ message: 'User updated' });
});

// DELETE /api/users/:id — supervisor only (soft delete)
router.delete('/:id', authenticateToken, requireRole('supervisor'), (req, res) => {
  db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(req.params.id);
  res.json({ message: 'User deactivated' });
});

// GET /api/users/me
router.get('/me', authenticateToken, (req, res) => {
  const user = db.prepare('SELECT id, username, role, full_name, photo_path FROM users WHERE id = ?').get(req.user.id);
  res.json(user);
});

module.exports = router;
