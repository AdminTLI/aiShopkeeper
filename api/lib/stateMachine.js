const { supabase } = require('./supabase');

const SESSION_STATES = {
  SELLER_ONBOARDING: 'seller_onboarding',
  COLLECTING_BUSINESS_NAME: 'collecting_business_name',
  COLLECTING_INVENTORY: 'collecting_inventory',
  BUYER_NEGOTIATION: 'buyer_negotiation',
  AWAITING_PAYMENT: 'awaiting_payment',
  AWAITING_PAID: 'awaiting_paid'
};

// Extract seller UUID from message text (e.g. "ref_550e8400-e29b-41d4-a716-446655440000" or link)
function extractSellerRef(text) {
  if (!text || typeof text !== 'string') return null;
  const match = text.trim().match(/ref_([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/);
  return match ? match[1] : null;
}

/**
 * Resolve whether the sender is a seller and what seller_id to use for the session.
 * @returns {Promise<{ isSeller: boolean, sellerId: string | null, seller?: object }>}
 */
async function resolveSenderRole(phone, messageText) {
  const { data: seller } = await supabase
    .from('sellers')
    .select('id, whatsapp_number, business_name, mobile_money_id')
    .eq('whatsapp_number', phone)
    .maybeSingle();

  if (seller) {
    return { isSeller: true, sellerId: seller.id, seller };
  }

  const ref = extractSellerRef(messageText);
  if (ref) {
    const { data: refSeller } = await supabase
      .from('sellers')
      .select('id')
      .eq('id', ref)
      .maybeSingle();
    if (refSeller) return { isSeller: false, sellerId: refSeller.id };
  }

  const { data: existingSession } = await supabase
    .from('active_sessions')
    .select('seller_id')
    .eq('customer_id', phone)
    .maybeSingle();

  if (existingSession) {
    return { isSeller: false, sellerId: existingSession.seller_id };
  }

  return { isSeller: false, sellerId: null };
}

/**
 * Create a new seller by phone (onboarding). Call when sender is not in sellers and we treat as new seller.
 * @returns {Promise<{ sellerId: string } | null>}
 */
async function createSellerForOnboarding(phone) {
  const { data, error } = await supabase
    .from('sellers')
    .upsert({ whatsapp_number: phone, updated_at: new Date().toISOString() }, { onConflict: 'whatsapp_number' })
    .select('id')
    .single();
  if (error) return null;
  return { sellerId: data.id };
}

/**
 * Ensure customer exists; get or create session and set last_message_ts.
 * @param {string} customerId - whatsapp_number of the message sender
 * @param {string} sellerId - UUID of the seller for this conversation
 * @param {number} lastMessageTs - Unix timestamp (ms) of the incoming message
 * @param {string} [initialState] - state to set if creating new session
 * @param {string} [initialContext] - context_summary if creating
 */
async function upsertCustomerAndSession(customerId, sellerId, lastMessageTs, initialState, initialContext) {
  const ts = new Date(lastMessageTs).toISOString();

  await supabase.from('customers').upsert(
    { whatsapp_number: customerId, updated_at: ts },
    { onConflict: 'whatsapp_number' }
  );

  const { data: existing } = await supabase
    .from('active_sessions')
    .select('session_id, state, context_summary, last_message_ts')
    .eq('customer_id', customerId)
    .eq('seller_id', sellerId)
    .maybeSingle();

  if (existing) {
    await supabase
      .from('active_sessions')
      .update({
        last_message_ts: ts,
        updated_at: ts
      })
      .eq('session_id', existing.session_id);
    return {
      sessionId: existing.session_id,
      state: existing.state,
      contextSummary: existing.context_summary,
      lastMessageTs: ts
    };
  }

  const { data: inserted } = await supabase
    .from('active_sessions')
    .insert({
      customer_id: customerId,
      seller_id: sellerId,
      last_message_ts: ts,
      state: initialState || SESSION_STATES.SELLER_ONBOARDING,
      context_summary: initialContext || null
    })
    .select('session_id, state, context_summary, last_message_ts')
    .single();

  return {
    sessionId: inserted.session_id,
    state: inserted.state,
    contextSummary: inserted.context_summary,
    lastMessageTs: inserted.last_message_ts
  };
}

/**
 * Update session state and optionally context_summary.
 */
async function updateSession(sessionId, updates) {
  const payload = { ...updates, updated_at: new Date().toISOString() };
  await supabase.from('active_sessions').update(payload).eq('session_id', sessionId);
}

/**
 * Get full session row.
 */
async function getSession(sessionId) {
  const { data } = await supabase
    .from('active_sessions')
    .select('*')
    .eq('session_id', sessionId)
    .single();
  return data;
}

/**
 * Get session by seller and state (e.g. for PAID from seller).
 */
async function getSessionBySellerAndState(sellerId, state) {
  const { data } = await supabase
    .from('active_sessions')
    .select('*')
    .eq('seller_id', sellerId)
    .eq('state', state)
    .limit(1)
    .maybeSingle();
  return data;
}

module.exports = {
  SESSION_STATES,
  extractSellerRef,
  resolveSenderRole,
  createSellerForOnboarding,
  upsertCustomerAndSession,
  updateSession,
  getSession,
  getSessionBySellerAndState
};
