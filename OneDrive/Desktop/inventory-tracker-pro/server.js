// ============================================================
//  INVENTORY TRACKER PRO — Express Application Entry Point
// ============================================================

'use strict';

require('dotenv').config();

const express    = require('express');
const helmet     = require('helmet');
const cors       = require('cors');
const morgan     = require('morgan');
const rateLimit  = require('express-rate-limit');
const path       = require('path');
const fs         = require('fs');

// Auto-initialize the database on first boot
const { initializeDatabase } = require('./database/init');
initializeDatabase();

// Route handlers
const authRoutes      = require('./routes/auth');
const inventoryRoutes = require('./routes/inventory');
const scanRoutes      = require('./routes/scan');

const app  = express();
const PORT = process.env.PORT || 3000;

// ─── Security Headers ─────────────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc  : ["'self'"],
        scriptSrc   : [
          "'self'",
          "'unsafe-inline'",          // Required for inline event handlers
          'unpkg.com',
          'cdnjs.cloudflare.com',
        ],
        styleSrc    : [
          "'self'",
          "'unsafe-inline'",
          'fonts.googleapis.com',
        ],
        fontSrc     : ["'self'", 'fonts.gstatic.com'],
        imgSrc      : ["'self'", 'data:', 'blob:'],
        mediaSrc    : ["'self'", 'blob:'],
        connectSrc  : ["'self'"],
        workerSrc   : ["'self'", 'blob:'],
        frameSrc    : ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false, // Required for camera access
  })
);

// ─── CORS ─────────────────────────────────────────────────
app.use(
  cors({
    origin     : process.env.CLIENT_ORIGIN || `http://localhost:${PORT}`,
    credentials: true,
    methods    : ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// ─── Logging ──────────────────────────────────────────────
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));
}

// ─── Body Parsers ─────────────────────────────────────────
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));

// ─── Rate Limiters ────────────────────────────────────────
const globalLimiter = rateLimit({
  windowMs       : 15 * 60 * 1000,   // 15 minutes
  max            : 500,
  standardHeaders: true,
  legacyHeaders  : false,
  message        : { error: 'Too many requests. Please wait and try again.' },
});

const authLimiter = rateLimit({
  windowMs       : 15 * 60 * 1000,
  max            : 20,
  standardHeaders: true,
  legacyHeaders  : false,
  message        : { error: 'Too many authentication attempts. Please wait 15 minutes.' },
  skipSuccessfulRequests: true,
});

app.use(globalLimiter);

// ─── Static Files ─────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public'), { etag: true }));

// ─── API Routes ───────────────────────────────────────────
app.use('/api/auth',      authLimiter,  authRoutes);
app.use('/api/inventory',               inventoryRoutes);
app.use('/api/scan',                    scanRoutes);

// ─── Health Check ─────────────────────────────────────────
app.get('/api/health', (req, res) => {
  res.json({
    status   : 'ok',
    version  : '1.0.0',
    timestamp: new Date().toISOString(),
    env      : process.env.NODE_ENV || 'development',
  });
});

// ─── SPA Fallback ─────────────────────────────────────────
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── Global Error Handler ─────────────────────────────────
app.use((err, req, res, _next) => {
  const status  = err.status || 500;
  const message = err.expose ? err.message : 'Internal server error';

  if (status >= 500) {
    console.error('[SERVER ERROR]', {
      message: err.message,
      path   : req.path,
      method : req.method,
      stack  : process.env.NODE_ENV === 'development' ? err.stack : undefined,
    });
  }

  res.status(status).json({
    error: message,
    ...(process.env.NODE_ENV === 'development' && { detail: err.message }),
  });
});

// ─── Start Server ─────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`\n🚀  InventoryTracker Pro`);
  console.log(`    URL : http://localhost:${PORT}`);
  console.log(`    Mode: ${process.env.NODE_ENV || 'development'}`);
  console.log(`    SMS : ${process.env.TWILIO_ACCOUNT_SID ? '✅ Twilio configured' : '⚠️  Twilio NOT configured (set .env vars)'}\n`);
});

module.exports = app;
