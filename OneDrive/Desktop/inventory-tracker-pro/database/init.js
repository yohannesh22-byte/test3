// ============================================================
//  DATABASE INITIALIZATION — SQLite Schema + Seed Data
//  Run standalone: node database/init.js
//  Auto-imported by server.js on first boot
// ============================================================

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const Database = require('better-sqlite3');
const bcrypt   = require('bcryptjs');
const path     = require('path');
const fs       = require('fs');

const DB_DIR  = path.join(__dirname);
const DB_PATH = path.join(DB_DIR, 'inventory.db');

function initializeDatabase() {
  // Ensure the database directory exists
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }

  const isNew = !fs.existsSync(DB_PATH);
  const db    = new Database(DB_PATH);

  // ─── Performance & Safety Pragmas ────────────────────────
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('synchronous = NORMAL');
  db.pragma('cache_size = -8000');

  // ─── USERS TABLE ─────────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      username         TEXT    UNIQUE NOT NULL,
      password_hash    TEXT    NOT NULL,
      owner_pin_hash   TEXT,
      role             TEXT    NOT NULL DEFAULT 'worker'
                               CHECK(role IN ('owner', 'worker')),
      phone_number     TEXT,
      is_active        INTEGER NOT NULL DEFAULT 1,
      created_at       DATETIME DEFAULT (datetime('now')),
      updated_at       DATETIME DEFAULT (datetime('now'))
    );
  `);

  // ─── INVENTORY TABLE ──────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS inventory (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      barcode       TEXT    UNIQUE NOT NULL,
      product_name  TEXT    NOT NULL,
      description   TEXT,
      quantity      INTEGER NOT NULL DEFAULT 0 CHECK(quantity >= 0),
      unit_price    REAL    NOT NULL DEFAULT 0.0,
      created_at    DATETIME DEFAULT (datetime('now')),
      updated_at    DATETIME DEFAULT (datetime('now'))
    );
  `);

  // ─── SCAN LOGS TABLE ──────────────────────────────────────
  db.exec(`
    CREATE TABLE IF NOT EXISTS scan_logs (
      id               INTEGER PRIMARY KEY AUTOINCREMENT,
      barcode          TEXT    NOT NULL,
      product_name     TEXT,
      action           TEXT    NOT NULL
                                CHECK(action IN ('sale','register','lookup','update')),
      quantity_before  INTEGER,
      quantity_after   INTEGER,
      scanned_by       INTEGER REFERENCES users(id) ON DELETE SET NULL,
      notes            TEXT,
      timestamp        DATETIME DEFAULT (datetime('now'))
    );
  `);

  // ─── INDEXES ──────────────────────────────────────────────
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_inventory_barcode
      ON inventory(barcode);
    CREATE INDEX IF NOT EXISTS idx_inventory_quantity
      ON inventory(quantity);
    CREATE INDEX IF NOT EXISTS idx_scan_logs_timestamp
      ON scan_logs(timestamp DESC);
    CREATE INDEX IF NOT EXISTS idx_scan_logs_barcode
      ON scan_logs(barcode);
    CREATE INDEX IF NOT EXISTS idx_scan_logs_action
      ON scan_logs(action);
    CREATE INDEX IF NOT EXISTS idx_users_username
      ON users(username);
  `);

  // ─── SEED DEFAULT OWNER ───────────────────────────────────
  const existingOwner = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get('admin');

  if (!existingOwner) {
    const passwordHash = bcrypt.hashSync('admin123', 12);
    const pinHash      = bcrypt.hashSync('1234', 12);

    db.prepare(`
      INSERT INTO users (username, password_hash, owner_pin_hash, role, phone_number)
      VALUES (?, ?, ?, 'owner', ?)
    `).run(
      'admin',
      passwordHash,
      pinHash,
      process.env.OWNER_PHONE || '+10000000000'
    );

    console.log('✅  Default owner created');
    console.log('    Username : admin');
    console.log('    Password : admin123');
    console.log('    Owner PIN: 1234');
    console.log('    ⚠️  Change these credentials before deploying to production!\n');
  }

  // ─── SEED DEFAULT WORKER ──────────────────────────────────
  const existingWorker = db
    .prepare('SELECT id FROM users WHERE username = ?')
    .get('worker1');

  if (!existingWorker) {
    const workerHash = bcrypt.hashSync('worker123', 12);

    db.prepare(`
      INSERT INTO users (username, password_hash, role)
      VALUES (?, ?, 'worker')
    `).run('worker1', workerHash);

    console.log('✅  Default worker created');
    console.log('    Username : worker1');
    console.log('    Password : worker123\n');
  }

  // ─── SEED SAMPLE INVENTORY ────────────────────────────────
  const inventoryCount = db
    .prepare('SELECT COUNT(*) AS n FROM inventory')
    .get().n;

  if (inventoryCount === 0) {
    const sampleItems = [
      {
        barcode: '012345678905',
        name   : 'Wireless Noise-Cancelling Headphones',
        desc   : 'Over-ear Bluetooth 5.3 headphones with ANC and 30h battery',
        qty    : 18,
        price  : 89.99,
      },
      {
        barcode: '123456789012',
        name   : '7-in-1 USB-C Hub',
        desc   : 'USB-C docking station: HDMI 4K, 3×USB-A, SD, PD 100W',
        qty    : 4,
        price  : 49.95,
      },
      {
        barcode: '234567890128',
        name   : 'Mechanical Keyboard — Compact 65%',
        desc   : 'Hot-swap tactile switches, RGB backlight, PBT keycaps',
        qty    : 0,
        price  : 129.00,
      },
      {
        barcode: '345678901234',
        name   : 'Full-HD Webcam 1080p',
        desc   : 'Autofocus, dual microphone, wide-angle 90° lens, plug-and-play',
        qty    : 2,
        price  : 74.99,
      },
      {
        barcode: '456789012340',
        name   : 'XL Desk Mouse Pad',
        desc   : '900×400mm stitched-edge gaming mouse pad, waterproof surface',
        qty    : 31,
        price  : 22.50,
      },
      {
        barcode: '567890123456',
        name   : 'Adjustable Laptop Stand',
        desc   : 'Aluminium 6-angle laptop riser, fits 10–17" laptops',
        qty    : 3,
        price  : 38.00,
      },
      {
        barcode: '678901234562',
        name   : 'Cable Management Kit (50pc)',
        desc   : 'Assorted velcro ties, clips, and cable boxes',
        qty    : 55,
        price  : 14.99,
      },
    ];

    const insertItem = db.prepare(`
      INSERT INTO inventory (barcode, product_name, description, quantity, unit_price)
      VALUES (@barcode, @name, @desc, @qty, @price)
    `);

    const insertMany = db.transaction((items) => {
      for (const item of items) insertItem.run(item);
    });

    insertMany(sampleItems);
    console.log(`✅  Seeded ${sampleItems.length} sample inventory items\n`);
  }

  db.close();
  console.log(`🗄️  Database ready: ${DB_PATH}`);
}

// Run immediately if executed directly (npm run init-db)
if (require.main === module) {
  initializeDatabase();
}

module.exports = { initializeDatabase };
