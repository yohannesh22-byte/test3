// ============================================================
//  ROUTE — Barcode Scan Processing: Checkout & Lookup
// ============================================================

'use strict';

const express  = require('express');
const router   = express.Router();
const Database = require('better-sqlite3');
const path     = require('path');
const { body, validationResult } = require('express-validator');

const { authenticateToken } = require('../middleware/auth');
const { requireOwner }      = require('../middleware/ownerAuth');
const { sendSaleNotification } = require('../utils/twilio');

const DB_PATH = path.join(__dirname, '..', 'database', 'inventory.db');

function getDb() {
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}

// ─── POST /api/scan/checkout ────────────────────────────────
// Available to BOTH worker and owner roles (any authenticated user).
// Atomically: verify stock > 0 → decrement by 1 → log → respond
// → THEN fire Twilio SMS asynchronously (does not block response).
router.post(
  '/checkout',
  authenticateToken,
  [body('barcode').trim().notEmpty().isLength({ max: 64 }).escape()],
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'A valid barcode is required.' });
    }

    const { barcode } = req.body;
    const db = getDb();

    try {
      // ── Atomic transaction: read-check-write-log in one unit ──
      const runCheckout = db.transaction((code) => {
        const item = db.prepare('SELECT * FROM inventory WHERE barcode = ?').get(code);

        if (!item) {
          return { status: 404, payload: { error: 'No product registered with this barcode.' } };
        }

        if (item.quantity <= 0) {
          return {
            status : 409,
            payload: {
              error: 'Item is out of stock.',
              item : { productName: item.product_name, barcode: item.barcode, quantity: 0 },
            },
          };
        }

        const newQuantity = item.quantity - 1;

        db.prepare(`
          UPDATE inventory
          SET quantity = ?, updated_at = datetime('now')
          WHERE id = ?
        `).run(newQuantity, item.id);

        db.prepare(`
          INSERT INTO scan_logs
            (barcode, product_name, action, quantity_before, quantity_after, scanned_by, notes)
          VALUES (?, ?, 'sale', ?, ?, ?, 'Checkout scan')
        `).run(item.barcode, item.product_name, item.quantity, newQuantity, req.user.userId);

        return {
          status : 200,
          payload: {
            success: true,
            item   : {
              id          : item.id,
              barcode     : item.barcode,
              productName : item.product_name,
              quantity    : newQuantity,
            },
          },
        };
      });

      const result = runCheckout(barcode);

      // Respond to the client immediately — do not wait on Twilio
      res.status(result.status).json(result.payload);

      // ── Fire-and-forget SMS notification (post-commit) ──
      if (result.status === 200) {
        sendSaleNotification({
          productName   : result.payload.item.productName,
          barcode       : result.payload.item.barcode,
          remainingStock: result.payload.item.quantity,
          soldBy        : req.user.username,
        }).catch((err) => {
          console.error('[SCAN/CHECKOUT] Notification dispatch error:', err.message);
        });
      }
    } catch (err) {
      console.error('[SCAN/CHECKOUT]', err.message);
      res.status(500).json({ error: 'Checkout processing failed.' });
    } finally {
      db.close();
    }
  }
);

// ─── POST /api/scan/lookup ───────────────────────────────────
// Owner-only: scanning in "Add/Register Mode" checks whether a
// barcode already exists before opening the registration modal.
router.post(
  '/lookup',
  requireOwner,
  [body('barcode').trim().notEmpty().isLength({ max: 64 }).escape()],
  (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ error: 'A valid barcode is required.' });
    }

    const db = getDb();
    try {
      const item = db.prepare('SELECT * FROM inventory WHERE barcode = ?').get(req.body.barcode);

      db.prepare(`
        INSERT INTO scan_logs (barcode, product_name, action, scanned_by, notes)
        VALUES (?, ?, 'lookup', ?, 'Register-mode scan')
      `).run(req.body.barcode, item ? item.product_name : null, req.user.userId);

      res.json({ exists: !!item, item: item || null });
    } catch (err) {
      console.error('[SCAN/LOOKUP]', err.message);
      res.status(500).json({ error: 'Lookup failed.' });
    } finally {
      db.close();
    }
  }
);

module.exports = router;
