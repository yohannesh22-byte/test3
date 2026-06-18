// ============================================================
//  MIDDLEWARE — JWT Authentication (any authenticated user)
// ============================================================

'use strict';

const jwt = require('jsonwebtoken');

/**
 * Verifies the Bearer token present in Authorization header.
 * Attaches decoded payload to req.user on success.
 * Rejects with 401 if missing or 403 if invalid/expired.
 */
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token      = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ error: 'Authorization token required.' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      issuer  : 'inventory-tracker',
      complete: false,
    });
    req.user = decoded;
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({
        error: 'Session expired. Please sign in again.',
        code : 'TOKEN_EXPIRED',
      });
    }
    return res.status(403).json({
      error: 'Invalid or tampered access token.',
      code : 'TOKEN_INVALID',
    });
  }
}

module.exports = { authenticateToken };
