// ============================================================
//  ROUTE — Inventory CRUD (Owner-only) + Logs + Stats
// ============================================================

'use strict';

const express  = require('express');
const router   = express.Router();
const Database = require('better-sqlite3');
const path     = require('path');
const { body, param, validationResult } = require('express-validator');

const { requireOwner } = require('../middleware/ownerAuth');

const DB_PATH = path.join(__dirname, '..', 'database', 'inventory.db');

function getDb() {
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

// All inventory routes require full owner verification
router.use(requireOwner);

// ─── GET /api/inventory ────────────────────────────────────
// Full list, supports ?search= and ?status=out|low|in
router.get('/', (req, res) => {
  const { search, status } = req.query;
  const db = getDb();

  try {
    let sql    = 'SELECT * FROM inventory WHERE 1=1';
    const args = [];

    if (search) {
      sql += ' AND (product_name LIKE ? OR barcode LIKE ? OR description LIKE ?)';
      const term = `%${search}%`;
      args.push(term, term, term);
    }

    if (status === 'out') {
      sql += ' AND quantity = 0';
    } else if (status === 'low') {
      sql += ' AND quantity BETWEEN 1 AND 5';
    } else if (status === 'in') {
      sql += ' AND quantity >= 6';
    }

    sql += ' ORDER BY updated_at DESC';

    const items = db.prepare(sql).all(...args);
    res.json({ items, count: items.length });
  } catch (err) {
    console.error('[INVENTORY/GET]', err.message);
    res.status(500).json({ error: 'Failed to fetch inventory.' });
  } finally {
    db.close();
  }
});

// ─── GET /api/inventory/stats ──────────────────────────────
router.get('/stats', (req, res) => {
  const db = getDb();
  try {
    const totals = db.prepare(`
      SELECT
        COUNT(*)                                         AS totalItems,
        COALESCE(SUM(quantity), 0)                       AS totalUnits,
        COALESCE(SUM(quantity * unit_price), 0)           AS totalValue,
        SUM(CASE WHEN quantity = 0 THEN 1 ELSE 0 END)      AS outOfStock,
        SUM(CASE WHEN quantity BETWEEN 1 AND 5 THEN 1 ELSE 0 END) AS lowStock,
        SUM(CASE WHEN quantity >= 6 THEN 1 ELSE 0 END)     AS inStock
      FROM inventory
    `).get();

    const salesToday = db.prepare(`
      SELECT COUNT(*) AS count
      FROM scan_logs
      WHERE action = 'sale' AND date(timestamp) = date('now')
    `).get();

    res.json({ ...totals, salesToday: salesToday.count });
  } catch (err) {
    console.error('[INVENTORY/STATS]', err.message);
    res.status(500).json({ error: 'Failed to fetch statistics.' });
  } finally {
    db.close();
  }
});

// ─── GET /api/inventory/logs ────────────────────────────────
router.get('/logs', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
  const db    = getDb();

  try {
    const logs = db.prepare(`
      SELECT sl.*, u.username AS scanned_by_name
      FROM scan_logs sl
      LEFT JOIN users u ON u.id = sl.scanned_by
      ORDER BY sl.timestamp DESC
      LIMIT ?
    `).all(limit);

    res.json({ logs });
  } catch (err) {
    console.error('[INVENTORY/LOGS]', err.message);
    res.status(500).json({ error: 'Failed to fetch logs.' });
  } finally {
    db.close();
  }
});

// ─── GET /api/inventory/:barcode ───────────────────────────
router.get(
  '/:barcode',
  [param('barcode').trim().notEmpty().isLength({ max: 64 })],
  (req, res) => {
    const db = getDb();
    try {
      const item = db.prepare('SELECT * FROM inventory WHERE barcode = ?').get(req.params.barcode);
      if (!item) return res.status(404).json({ error: 'Item not found.' });
      res.json({ item });
    } catch (err) {
      console.error('[INVENTORY/GET-ONE]', err.message);
      res.status(500).json({ error: 'Failed to fetch item.' });
    } finally {
      db.close();
    }
  }
);

// ─── POST /api/inventory ───────────────────────────────────
// Register a new product (Add/Register Mode)
router.post(
  '/',
  [
    body('barcode').trim().notEmpty().isLength({ max: 64 }).escape(),
    body('productName').trim().notEmpty().isLength({ max: 200 }).escape(),
    body('description').optional({ checkFalsy: true }).trim().isLength({ max: 1000 }).escape(),
    body('quantity').isInt({ min: 0, max: 1000000 }),
    body('unitPrice').optional().isFloat({ min: 0, max: 10000000 }),
  ],
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Invalid input.', details: errors.array() });
    }

    const { barcode, productName, description, quantity, unitPrice } = req.body;
    const db = getDb();

    try {
      const existing = db.prepare('SELECT id FROM inventory WHERE barcode = ?').get(barcode);
      if (existing) {
        return res.status(409).json({ error: 'A product with this barcode already exists.' });
      }

      const result = db.prepare(`
        INSERT INTO inventory (barcode, product_name, description, quantity, unit_price)
        VALUES (?, ?, ?, ?, ?)
      `).run(barcode, productName, description || null, quantity, unitPrice || 0);

      db.prepare(`
        INSERT INTO scan_logs (barcode, product_name, action, quantity_before, quantity_after, scanned_by, notes)
        VALUES (?, ?, 'register', 0, ?, ?, 'New product registered')
      `).run(barcode, productName, quantity, req.user.userId);

      const newItem = db.prepare('SELECT * FROM inventory WHERE id = ?').get(result.lastInsertRowid);
      res.status(201).json({ item: newItem });
    } catch (err) {
      console.error('[INVENTORY/POST]', err.message);
      res.status(500).json({ error: 'Failed to register product.' });
    } finally {
      db.close();
    }
  }
);

// ─── PUT /api/inventory/:id ─────────────────────────────────
router.put(
  '/:id',
  [
    param('id').isInt(),
    body('productName').optional().trim().isLength({ max: 200 }).escape(),
    body('description').optional({ checkFalsy: true }).trim().isLength({ max: 1000 }).escape(),
    body('quantity').optional().isInt({ min: 0, max: 1000000 }),
    body('unitPrice').optional().isFloat({ min: 0, max: 10000000 }),
  ],
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'Invalid input.', details: errors.array() });
    }

    const db = getDb();
    try {
      const existing = db.prepare('SELECT * FROM inventory WHERE id = ?').get(req.params.id);
      if (!existing) {
        return res.status(404).json({ error: 'Item not found.' });
      }

      const productName = req.body.productName ?? existing.product_name;
      const description  = req.body.description ?? existing.description;
      const quantity     = req.body.quantity     ?? existing.quantity;
      const unitPrice    = req.body.unitPrice    ?? existing.unit_price;

      db.prepare(`
        UPDATE inventory
        SET product_name = ?, description = ?, quantity = ?, unit_price = ?,
            updated_at = datetime('now')
        WHERE id = ?
      `).run(productName, description, quantity, unitPrice, req.params.id);

      if (Number(quantity) !== existing.quantity) {
        db.prepare(`
          INSERT INTO scan_logs (barcode, product_name, action, quantity_before, quantity_after, scanned_by, notes)
          VALUES (?, ?, 'update', ?, ?, ?, 'Manual quantity adjustment')
        `).run(existing.barcode, productName, existing.quantity, quantity, req.user.userId);
      }

      const updated = db.prepare('SELECT * FROM inventory WHERE id = ?').get(req.params.id);
      res.json({ item: updated });
    } catch (err) {
      console.error('[INVENTORY/PUT]', err.message);
      res.status(500).json({ error: 'Failed to update product.' });
    } finally {
      db.close();
    }
  }
);

// ─── DELETE /api/inventory/:id ──────────────────────────────
router.delete('/:id', [param('id').isInt()], (req, res) => {
  const db = getDb();
  try {
    const existing = db.prepare('SELECT * FROM inventory WHERE id = ?').get(req.params.id);
    if (!existing) {
      return res.status(404).json({ error: 'Item not found.' });
    }

    db.prepare('DELETE FROM inventory WHERE id = ?').run(req.params.id);

    db.prepare(`
      INSERT INTO scan_logs (barcode, product_name, action, quantity_before, quantity_after, scanned_by, notes)
      VALUES (?, ?, 'update', ?, 0, ?, 'Product deleted')
    `).run(existing.barcode, existing.product_name, existing.quantity, req.user.userId);

    res.json({ message: 'Product deleted successfully.' });
  } catch (err) {
    console.error('[INVENTORY/DELETE]', err.message);
    res.status(500).json({ error: 'Failed to delete product.' });
  } finally {
    db.close();
  }
});

module.exports = router;
