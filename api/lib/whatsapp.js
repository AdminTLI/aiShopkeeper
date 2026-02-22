const axios = require('axios');

const META_ACCESS_TOKEN = process.env.META_ACCESS_TOKEN;
const META_PHONE_NUMBER_ID = process.env.META_PHONE_NUMBER_ID;

// 23 hours 59 minutes in milliseconds (strictly before 24h to avoid template fees)
const MAX_WINDOW_MS = (23 * 60 + 59) * 60 * 1000;

/**
 * Before every outbound send to Meta WhatsApp API, enforce 24h window.
 * If delta between now and last_message_ts >= 23h59m, do NOT send.
 * @param {string} to - Recipient phone (E.164 or WhatsApp id)
 * @param {string} text - Message body
 * @param {{ last_message_ts: string | Date }} session - Session with last_message_ts (ISO or Date)
 * @returns {Promise<{ sent: boolean, error?: string }>}
 */
async function sendWhatsAppMessage(to, text, session) {
  if (!session || !session.last_message_ts) {
    return { sent: false, error: 'No session or last_message_ts' };
  }

  const lastTs = typeof session.last_message_ts === 'string'
    ? new Date(session.last_message_ts).getTime()
    : (session.last_message_ts instanceof Date ? session.last_message_ts.getTime() : Number(session.last_message_ts));

  const now = Date.now();
  const deltaMs = now - lastTs;

  if (deltaMs >= MAX_WINDOW_MS) {
    console.warn('Outbound aborted: 24h window exceeded', { to, deltaMs, last_message_ts: session.last_message_ts });
    return { sent: false, error: '24h window exceeded' };
  }

  if (!META_ACCESS_TOKEN || !META_PHONE_NUMBER_ID) {
    return { sent: false, error: 'Missing META_ACCESS_TOKEN or META_PHONE_NUMBER_ID' };
  }

  const url = `https://graph.facebook.com/v21.0/${META_PHONE_NUMBER_ID}/messages`;
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: to.replace(/\D/g, ''),
    type: 'text',
    text: { body: text }
  };

  try {
    await axios.post(url, payload, {
      headers: {
        'Authorization': `Bearer ${META_ACCESS_TOKEN}`,
        'Content-Type': 'application/json'
      }
    });
    return { sent: true };
  } catch (err) {
    const msg = err.response?.data?.error?.message || err.message;
    console.error('Meta WhatsApp send error:', msg);
    return { sent: false, error: msg };
  }
}

module.exports = { sendWhatsAppMessage, MAX_WINDOW_MS };
