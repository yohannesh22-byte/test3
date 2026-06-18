// ============================================================
//  ROUTE — Authentication: Login, PIN Verification, Session
// ============================================================

'use strict';

const express   = require('express');
const router    = express.Router();
const bcrypt    = require('bcryptjs');
const jwt       = require('jsonwebtoken');
const { body, validationResult } = require('express-validator');
const Database  = require('better-sqlite3');
const path      = require('path');

const { authenticateToken } = require('../middleware/auth');

const DB_PATH = path.join(__dirname, '..', 'database', 'inventory.db');

function getDb() {
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

// ─── POST /api/auth/login ─────────────────────────────────
router.post(
  '/login',
  [
    body('username').trim().notEmpty().isLength({ max: 50 }).escape(),
    body('password').notEmpty().isLength({ max: 128 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Invalid input provided.' });
    }

    const { username, password } = req.body;

    try {
      const db   = getDb();
      const user = db.prepare('SELECT * FROM users WHERE username = ? AND is_active = 1').get(username);
      db.close();

      // Always run bcrypt to prevent timing-based username enumeration
      const dummyHash = '$2a$12$invalidhashfortimingattackpreventionXXXXXXXXXXXXXXXXXXX';
      const hashToCompare = user ? user.password_hash : dummyHash;
      const passwordValid = await bcrypt.compare(password, hashToCompare);

      if (!user || !passwordValid) {
        return res.status(401).json({ error: 'Invalid username or password.' });
      }

      const payload = {
        userId       : user.id,
        username     : user.username,
        role         : user.role,
        ownerVerified: false,
      };

      const token = jwt.sign(payload, process.env.JWT_SECRET, {
        expiresIn: process.env.JWT_EXPIRY || '8h',
        issuer   : 'inventory-tracker',
      });

      return res.json({
        token,
        user: {
          id           : user.id,
          username     : user.username,
          role         : user.role,
          ownerVerified: false,
        },
      });
    } catch (err) {
      console.error('[AUTH/LOGIN]', err.message);
      return res.status(500).json({ error: 'Authentication service error.' });
    }
  }
);

// ─── POST /api/auth/verify-pin ────────────────────────────
router.post(
  '/verify-pin',
  authenticateToken,
  [body('pin').notEmpty().isLength({ min: 1, max: 32 })],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'PIN is required.' });
    }

    // Workers cannot verify an owner PIN
    if (req.user.role !== 'owner') {
      return res.status(403).json({ error: 'Only owner accounts have a security PIN.' });
    }

    const { pin } = req.body;

    try {
      const db   = getDb();
      const user = db.prepare('SELECT * FROM users WHERE id = ? AND is_active = 1').get(req.user.userId);
      db.close();

      if (!user || !user.owner_pin_hash) {
        return res.status(403).json({ error: 'No PIN is configured for this account.' });
      }

      const pinValid = await bcrypt.compare(pin, user.owner_pin_hash);
      if (!pinValid) {
        return res.status(403).json({ error: 'Incorrect PIN. Please try again.' });
      }

      // Issue an elevated token with shorter lifespan
      const elevatedPayload = {
        userId       : user.id,
        username     : user.username,
        role         : user.role,
        ownerVerified: true,
      };

      const elevatedToken = jwt.sign(elevatedPayload, process.env.JWT_SECRET, {
        expiresIn: '4h',
        issuer   : 'inventory-tracker',
      });

      return res.json({
        token: elevatedToken,
        user : {
          id           : user.id,
          username     : user.username,
          role         : user.role,
          ownerVerified: true,
        },
      });
    } catch (err) {
      console.error('[AUTH/VERIFY-PIN]', err.message);
      return res.status(500).json({ error: 'PIN verification service error.' });
    }
  }
);

// ─── GET /api/auth/me ──────────────────────────────────────
router.get('/me', authenticateToken, (req, res) => {
  res.json({
    user: {
      id           : req.user.userId,
      username     : req.user.username,
      role         : req.user.role,
      ownerVerified: !!req.user.ownerVerified,
    },
  });
});

// ─── POST /api/auth/lock ──────────────────────────────────
// Voluntarily downgrade the current token back to worker-level view
// (e.g. owner clicks "Lock Owner View" without logging out entirely)
router.post('/lock', authenticateToken, (req, res) => {
  const payload = {
    userId       : req.user.userId,
    username     : req.user.username,
    role         : req.user.role,
    ownerVerified: false,
  };

  const token = jwt.sign(payload, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRY || '8h',
    issuer   : 'inventory-tracker',
  });

  res.json({ token });
});

module.exports = router;
