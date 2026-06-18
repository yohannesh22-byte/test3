// ============================================================
//  UTILITY — Twilio SMS Dispatcher
// ============================================================

'use strict';

let twilioClient = null;

function getClient() {
  if (twilioClient) return twilioClient;

  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN } = process.env;

  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN) {
    return null;
  }

  const twilio = require('twilio');
  twilioClient = twilio(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN);
  return twilioClient;
}

/**
 * Sends a real-time SMS alert when an item is sold.
 * Designed to be fired-and-awaited from the scan route AFTER
 * the database transaction has already committed, so a Twilio
 * outage never blocks or rolls back the inventory update.
 *
 * @param {Object} params
 * @param {string} params.productName
 * @param {string} params.barcode
 * @param {number} params.remainingStock
 * @param {string} params.soldBy
 * @returns {Promise<{success: boolean, sid?: string, error?: string}>}
 */
async function sendSaleNotification({ productName, barcode, remainingStock, soldBy }) {
  const client = getClient();
  const toNumber   = process.env.OWNER_PHONE;
  const fromNumber = process.env.TWILIO_PHONE;

  if (!client || !toNumber || !fromNumber) {
    console.warn('[TWILIO] Skipped — missing configuration (TWILIO_ACCOUNT_SID/AUTH_TOKEN/PHONE/OWNER_PHONE).');
    return { success: false, error: 'Twilio not configured' };
  }

  let stockLine;
  if (remainingStock === 0) {
    stockLine = '⚠️ NOW OUT OF STOCK';
  } else if (remainingStock <= 5) {
    stockLine = `⚠️ LOW STOCK — ${remainingStock} unit(s) remaining`;
  } else {
    stockLine = `${remainingStock} unit(s) remaining`;
  }

  const body =
    `🛒 SALE ALERT\n` +
    `Item: ${productName}\n` +
    `Barcode: ${barcode}\n` +
    `${stockLine}\n` +
    `Sold by: ${soldBy || 'Unknown'}\n` +
    `Time: ${new Date().toLocaleString('en-US')}`;

  try {
    const message = await client.messages.create({
      body,
      from: fromNumber,
      to  : toNumber,
    });
    console.log(`[TWILIO] SMS sent — SID: ${message.sid}`);
    return { success: true, sid: message.sid };
  } catch (err) {
    console.error('[TWILIO] Send failed:', err.message);
    return { success: false, error: err.message };
  }
}

module.exports = { sendSaleNotification };
