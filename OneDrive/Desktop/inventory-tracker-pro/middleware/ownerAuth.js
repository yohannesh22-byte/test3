// ============================================================
//  MIDDLEWARE — Owner Authorization (role + PIN verified)
// ============================================================

'use strict';

const jwt = require('jsonwebtoken');

/**
 * Full owner gate: requires role === 'owner' AND ownerVerified === true.
 * Both conditions must be present in the JWT payload.
 * A worker with a manipulated frontend variable cannot pass this check
 * because the token signature would be invalid without the server secret.
 */
function requireOwner(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token      = authHeader && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7)
    : null;

  if (!token) {
    return res.status(401).json({ error: 'Authorization token required.' });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET, {
      issuer: 'inventory-tracker',
    });

    // Gate 1: Must be owner role
    if (decoded.role !== 'owner') {
      return res.status(403).json({
        error: 'Owner role required for this action.',
        code : 'INSUFFICIENT_ROLE',
      });
    }

    // Gate 2: Owner PIN must have been verified in this session
    if (!decoded.ownerVerified) {
      return res.status(403).json({
        error: 'Owner PIN verification required.',
        code : 'PIN_REQUIRED',
      });
    }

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

module.exports = { requireOwner };
