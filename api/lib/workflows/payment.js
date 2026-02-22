const { supabase } = require('../supabase');
const { sendWhatsAppMessage } = require('../whatsapp');
const { updateSession, SESSION_STATES } = require('../stateMachine');

const ONBOARDING_LINK = process.env.ONBOARDING_LINK || 'https://your-domain.com/join';

function isPaidCommand(text) {
  return text.trim().toLowerCase() === 'paid';
}

async function handlePaidFromSeller(phone, session, sellerId) {
  const itemId = session.pending_checkout_item_id;
  const agreedPrice = session.pending_checkout_agreed_price;
  if (!itemId) return;

  const { data: item } = await supabase
    .from('inventory')
    .select('id, item_name, quantity_available, seller_id')
    .eq('id', itemId)
    .eq('seller_id', sellerId)
    .single();

  if (!item || item.quantity_available < 1) {
    await sendWhatsAppMessage(phone, "That order is no longer valid or already fulfilled.", { last_message_ts: session.lastMessageTs });
    await updateSession(session.sessionId, {
      state: SESSION_STATES.BUYER_NEGOTIATION,
      pending_checkout_item_id: null,
      pending_checkout_agreed_price: null
    });
    return;
  }

  await supabase
    .from('inventory')
    .update({
      quantity_available: item.quantity_available - 1,
      updated_at: new Date().toISOString()
    })
    .eq('id', itemId)
    .eq('seller_id', sellerId);

  const customerId = session.customer_id;
  const { data: customer } = await supabase.from('customers').select('buyer_reputation').eq('whatsapp_number', customerId).single();
  const rep = (customer?.buyer_reputation ?? 0) + 1;
  await supabase.from('customers').update({ buyer_reputation: rep, updated_at: new Date().toISOString() }).eq('whatsapp_number', customerId);

  const { data: seller } = await supabase.from('sellers').select('business_name').eq('id', sellerId).single();
  const businessName = seller?.business_name || 'Shop';
  const date = new Date().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });

  const receipt = `✅ *Receipt*\n\n🛒 ${item.item_name}\n💰 ${agreedPrice}\n🏪 ${businessName}\n📅 ${date}\n\nThank you!\n\n---\n\nWant to automate your own WhatsApp sales? Set up your FREE AI Shopkeeper in 60 seconds:\n${ONBOARDING_LINK}`;

  await updateSession(session.sessionId, {
    state: SESSION_STATES.BUYER_NEGOTIATION,
    pending_checkout_item_id: null,
    pending_checkout_agreed_price: null
  });

  await sendWhatsAppMessage(customerId, receipt, { last_message_ts: session.lastMessageTs });
  await sendWhatsAppMessage(phone, `Payment confirmed. Order fulfilled. Customer will receive receipt.`, { last_message_ts: session.lastMessageTs });
}

module.exports = { isPaidCommand, handlePaidFromSeller, ONBOARDING_LINK };
