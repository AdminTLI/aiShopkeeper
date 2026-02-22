const { supabase } = require('../supabase');
const { sendWhatsAppMessage } = require('../whatsapp');
const { SESSION_STATES, updateSession } = require('../stateMachine');

// Format: [Item Name] - [Quantity] - [Proposed Price] - [Floor Price]
const INVENTORY_REGEX = /^(.+?)\s*-\s*(\d+)\s*-\s*([\d.]+)\s*-\s*([\d.]+)$/;

function parseInventoryLine(text) {
  const t = text.trim();
  const m = t.match(INVENTORY_REGEX);
  if (!m) return null;
  const [, itemName, qty, proposed, floor] = m;
  const quantity = parseInt(qty, 10);
  const proposedPrice = parseFloat(proposed);
  const floorPrice = parseFloat(floor);
  if (quantity < 0 || proposedPrice < 0 || floorPrice < 0 || floorPrice > proposedPrice) return null;
  return { itemName: itemName.trim(), quantity, proposedPrice, floorPrice };
}

async function handleSellerOnboarding(phone, text, session, sellerId) {
  const state = session.state;
  const sessionId = session.sessionId;

  if (state === SESSION_STATES.SELLER_ONBOARDING) {
    await updateSession(sessionId, { state: SESSION_STATES.COLLECTING_BUSINESS_NAME });
    await sendWhatsAppMessage(phone, "Welcome! What's your business name?", { last_message_ts: session.lastMessageTs });
    return;
  }

  // Optional: if seller already has business_name (e.g. re-onboarding), skip to inventory
  if (state === SESSION_STATES.COLLECTING_BUSINESS_NAME && !text.trim()) {
    await sendWhatsAppMessage(phone, "Please send your business name (e.g. My Shop).", { last_message_ts: session.lastMessageTs });
    return;
  }

  if (state === SESSION_STATES.COLLECTING_BUSINESS_NAME) {
    const businessName = text.trim() || 'My Business';
    const { data: seller } = await supabase
      .from('sellers')
      .update({ business_name: businessName, updated_at: new Date().toISOString() })
      .eq('id', sellerId)
      .select('id')
      .single();

    if (!seller) {
      await sendWhatsAppMessage(phone, "We couldn't save your business name. Please try again.", { last_message_ts: session.lastMessageTs });
      return;
    }

    await updateSession(sessionId, { state: SESSION_STATES.COLLECTING_INVENTORY });
    const instr = `Thanks! Add your inventory one item per message in this exact format:\n*[Item Name] - [Quantity] - [Proposed Price] - [Floor Price]*\nExample: Rice - 10 - 5000 - 4500\nReply *Done* when finished.`;
    await sendWhatsAppMessage(phone, instr, { last_message_ts: session.lastMessageTs });
    return;
  }

  if (state === SESSION_STATES.COLLECTING_INVENTORY) {
    const done = text.trim().toLowerCase() === 'done';
    if (done) {
      await updateSession(sessionId, { state: SESSION_STATES.BUYER_NEGOTIATION });
      await sendWhatsAppMessage(phone, "You're all set! Share your shop link with customers to start selling.", { last_message_ts: session.lastMessageTs });
      return;
    }

    const parsed = parseInventoryLine(text);
    if (!parsed) {
      await sendWhatsAppMessage(phone, "Use this format: [Item Name] - [Quantity] - [Proposed Price] - [Floor Price]\nExample: Rice - 10 - 5000 - 4500", { last_message_ts: session.lastMessageTs });
      return;
    }

    const { error } = await supabase.from('inventory').insert({
      seller_id: sellerId,
      item_name: parsed.itemName,
      quantity_available: parsed.quantity,
      proposed_price: parsed.proposedPrice,
      floor_price: parsed.floorPrice
    });

    if (error) {
      await sendWhatsAppMessage(phone, "Couldn't add that item. Check format and try again.", { last_message_ts: session.lastMessageTs });
      return;
    }

    await sendWhatsAppMessage(phone, `Added: ${parsed.itemName} (${parsed.quantity} @ ${parsed.proposedPrice}, floor ${parsed.floorPrice}). Send another line or *Done*.`, { last_message_ts: session.lastMessageTs });
  }
}

module.exports = { handleSellerOnboarding, parseInventoryLine };
