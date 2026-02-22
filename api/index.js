require('dotenv').config();
const express = require('express');
const crypto = require('crypto');

const app = express();

const WEBHOOK_VERIFY_TOKEN = process.env.WEBHOOK_VERIFY_TOKEN;
const META_APP_SECRET = process.env.META_APP_SECRET;

app.use(express.json());

function handleGetWebhook(req, res) {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === WEBHOOK_VERIFY_TOKEN) {
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
}

app.get('/webhook', handleGetWebhook);
app.get('/api/webhook', handleGetWebhook);

// ----- Signature verification -----
function verifyMetaSignature(payload, signature) {
  if (!META_APP_SECRET || !signature) return false;
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const expected = 'sha256=' + crypto
    .createHmac('sha256', META_APP_SECRET)
    .update(buf)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

function handlePostWebhook(req, res) {
  const signature = req.headers['x-hub-signature-256'];
  const rawBody = req.body && Buffer.isBuffer(req.body) ? req.body.toString('utf8') : (typeof req.body === 'string' ? req.body : JSON.stringify(req.body || {}));

  if (signature && !verifyMetaSignature(rawBody, signature)) {
    return res.sendStatus(403);
  }

  const body = JSON.parse(rawBody);

  if (body.object !== 'whatsapp_business_account') {
    return res.sendStatus(200);
  }

  res.status(200).send('OK');

  // Process entries asynchronously (after 200) to avoid Meta timeout
  const entries = body.entry || [];
  for (const entry of entries) {
    const changes = entry.changes || [];
    for (const change of changes) {
      if (change.field !== 'messages') continue;
      const value = change.value || {};
      const messages = value.messages || [];
      for (const msg of messages) {
        const from = msg.from;
        const timestamp = value.timestamp ? parseInt(value.timestamp, 10) * 1000 : Date.now();
        const text = (msg.text && msg.text.body) ? msg.text.body : '';
        const phone = normalizePhone(from);
        processIncomingMessage({ phone, timestamp, text, raw: msg, value }).catch((err) => {
          console.error('processIncomingMessage error:', err);
        });
      }
    }
  }
}

const rawJson = express.raw({ type: 'application/json' });
app.post('/webhook', rawJson, handlePostWebhook);
app.post('/api/webhook', rawJson, handlePostWebhook);

function normalizePhone(num) {
  const s = String(num).replace(/\D/g, '');
  return s || String(num);
}

async function processIncomingMessage({ phone, timestamp, text, raw, value }) {
  const {
    resolveSenderRole,
    createSellerForOnboarding,
    upsertCustomerAndSession,
    getSession,
    getSessionBySellerAndState,
    SESSION_STATES
  } = require('./lib/stateMachine');
  const { sendWhatsAppMessage } = require('./lib/whatsapp');
  const { handleSellerOnboarding } = require('./lib/workflows/sellerOnboarding');
  const { handleBuyerNegotiation } = require('./lib/workflows/buyerRag');
  const { isPaidCommand, handlePaidFromSeller } = require('./lib/workflows/payment');

  let { isSeller, sellerId, seller } = await resolveSenderRole(phone, text);

  if (!sellerId && !isSeller) {
    const created = await createSellerForOnboarding(phone);
    if (created) {
      sellerId = created.sellerId;
      isSeller = true;
    }
  }

  if (!sellerId) {
    await sendWhatsAppMessage(phone, 'Send the link from the seller you want to buy from.', { last_message_ts: new Date(timestamp).toISOString() });
    return;
  }

  const initialState = isSeller ? SESSION_STATES.SELLER_ONBOARDING : SESSION_STATES.BUYER_NEGOTIATION;
  const sessionData = await upsertCustomerAndSession(phone, sellerId, timestamp, initialState, null);
  const fullSession = await getSession(sessionData.sessionId);
  const sessionPayload = {
    sessionId: sessionData.sessionId,
    state: fullSession?.state ?? sessionData.state,
    contextSummary: fullSession?.context_summary ?? sessionData.contextSummary,
    lastMessageTs: sessionData.lastMessageTs,
    customer_id: fullSession?.customer_id,
    pending_checkout_item_id: fullSession?.pending_checkout_item_id,
    pending_checkout_agreed_price: fullSession?.pending_checkout_agreed_price ? Number(fullSession.pending_checkout_agreed_price) : null
  };

  if (isSeller && isPaidCommand(text)) {
    const awaitingSession = await getSessionBySellerAndState(sellerId, 'awaiting_payment');
    if (awaitingSession) {
      const sessionForPaid = {
        ...sessionPayload,
        customer_id: awaitingSession.customer_id,
        pending_checkout_item_id: awaitingSession.pending_checkout_item_id,
        pending_checkout_agreed_price: awaitingSession.pending_checkout_agreed_price ? Number(awaitingSession.pending_checkout_agreed_price) : null
      };
      await handlePaidFromSeller(phone, sessionForPaid, sellerId);
      return;
    }
  }

  if (isSeller) {
    await handleSellerOnboarding(phone, text, sessionPayload, sellerId);
    return;
  }

  if (sessionPayload.state === 'awaiting_payment') {
    await sendWhatsAppMessage(phone, 'Waiting for seller to confirm payment. They will reply PAID when received.', { last_message_ts: sessionPayload.lastMessageTs });
    return;
  }

  await handleBuyerNegotiation(phone, text, sessionPayload, sellerId);
}

if (require.main === module) {
  const port = process.env.PORT || 3000;
  app.listen(port, () => console.log('Webhook server listening on', port));
}

module.exports = app;
