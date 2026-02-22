const { GoogleGenerativeAI } = require('@google/generative-ai');
const { supabase } = require('../supabase');
const { sendWhatsAppMessage } = require('../whatsapp');

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '');

const CHECKOUT_JSON_REGEX = /\{\s*"action"\s*:\s*"CHECKOUT"\s*,\s*"item_id"\s*:\s*"([^"]+)"\s*,\s*"agreed_price"\s*:\s*([\d.]+)\s*\}\s*/;

function buildInventoryBlock(items) {
  if (!items || items.length === 0) {
    return 'CURRENT_INVENTORY: (none - do not offer any items for sale.)';
  }
  const lines = items.map((i) =>
    `id=${i.id} item_name="${i.item_name}" quantity_available=${i.quantity_available} proposed_price=${i.proposed_price} floor_price=${i.floor_price}`
  );
  return 'CURRENT_INVENTORY (exact, do not invent):\n' + lines.join('\n');
}

function parseCheckoutFromResponse(responseText) {
  const m = responseText.match(CHECKOUT_JSON_REGEX);
  if (!m) return null;
  return { item_id: m[1].trim(), agreed_price: parseFloat(m[2]) };
}

async function getSellerInventory(sellerId) {
  const { data } = await supabase
    .from('inventory')
    .select('id, item_name, quantity_available, proposed_price, floor_price')
    .eq('seller_id', sellerId)
    .gt('quantity_available', 0);
  return data || [];
}

const SYSTEM_PROMPT = `You are a friendly sales agent for a small shop in Freetown, Sierra Leone. You communicate in a mix of professional English and casual Sierra Leonean Krio (use words like "Aw moch", "gladi", "na so" where natural). You help customers choose items and negotiate price.

RULES:
- Only mention items and prices that appear in the CURRENT_INVENTORY block below. Do not invent items or prices.
- Your final price offer to the customer must be strictly greater than or equal to the FLOOR_PRICE for that item. Before outputting your response, think step-by-step to ensure your final price offer respects this.
- When the buyer clearly agrees to buy at an agreed price (you have confirmed the item and the price), you MUST output exactly this JSON on a single line (no other text on that line): {"action":"CHECKOUT","item_id":"<the item uuid>","agreed_price":<number>}
- Keep messages short and WhatsApp-friendly (no long paragraphs).
- Be warm and helpful.`;

async function runGemini(inventoryBlock, history, userMessage) {
  const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
  const fullPrompt = SYSTEM_PROMPT + '\n\n' + inventoryBlock + '\n\nConversation history (for context):\n' + history + '\n\nCustomer says: ' + userMessage;
  const result = await model.generateContent(fullPrompt);
  const response = result.response;
  if (!response || !response.text) return { text: "Sorry, I couldn't process that. Try again?", checkout: null };
  const text = response.text();
  const checkout = parseCheckoutFromResponse(text);
  return { text: checkout ? text.replace(CHECKOUT_JSON_REGEX, '').trim() : text, checkout };
}

async function handleBuyerNegotiation(phone, text, session, sellerId) {
  const inventory = await getSellerInventory(sellerId);
  const inventoryBlock = buildInventoryBlock(inventory);

  const contextSummary = session.contextSummary || '';
  const history = contextSummary || '(no prior messages)';

  const { text: replyText, checkout } = await runGemini(inventoryBlock, history, text);

  const sessionPayload = { last_message_ts: session.lastMessageTs };

  if (checkout) {
    const { data: item } = await supabase
      .from('inventory')
      .select('id, floor_price, quantity_available')
      .eq('id', checkout.item_id)
      .eq('seller_id', sellerId)
      .single();

    if (item && item.quantity_available >= 1 && checkout.agreed_price >= Number(item.floor_price)) {
      const { data: seller } = await supabase.from('sellers').select('mobile_money_id').eq('id', sellerId).single();
      const mobileMoney = seller?.mobile_money_id || 'Ask seller for payment details';
      const checkoutMsg = `Pay ${checkout.agreed_price} to: ${mobileMoney}\nReply *PAID* when you have sent the money (seller will confirm).`;
      await sendWhatsAppMessage(phone, checkoutMsg, sessionPayload);
      const { updateSession } = require('../stateMachine');
      await updateSession(session.sessionId, {
        state: 'awaiting_payment',
        pending_checkout_item_id: checkout.item_id,
        pending_checkout_agreed_price: checkout.agreed_price
      });
      return;
    }
  }

  if (replyText) {
    await sendWhatsAppMessage(phone, replyText, sessionPayload);
  }
}

module.exports = {
  handleBuyerNegotiation,
  parseCheckoutFromResponse,
  getSellerInventory,
  buildInventoryBlock
};
