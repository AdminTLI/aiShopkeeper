# WhatsApp AI Shopkeeper Backend

Serverless Node.js backend for the WhatsApp AI Shopkeeper (Sierra Leone). Handles seller onboarding, buyer negotiation via Gemini with RAG, and MVP payment flow with a 24-hour outbound message failsafe.

## Tech stack

- Node.js, Express
- Supabase (PostgreSQL + RLS)
- Google Gemini AI
- Meta WhatsApp Cloud API
- Vercel (deployment)

## Setup

1. **Environment**: Copy `.env.example` to `.env` and set:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
   - `GEMINI_API_KEY`
   - `WEBHOOK_VERIFY_TOKEN`, `META_APP_SECRET`, `META_ACCESS_TOKEN`, `META_PHONE_NUMBER_ID`
   - `ONBOARDING_LINK` (optional, for viral receipt)

2. **Database**: Run `supabase/declarative.sql` once in the Supabase SQL Editor. See `supabase/README.md`.

3. **Meta**: Configure your WhatsApp app webhook URL to `https://<your-vercel-domain>/api/webhook` (or `/webhook`). Use the same `WEBHOOK_VERIFY_TOKEN` for verification.

## Local development

```bash
npm install
npm run dev   # or: node api/index.js (with a local server) / vercel dev
```

## Deploy

```bash
vercel
```

## Flows

- **Seller onboarding**: New number → create seller → ask business name → collect inventory (format: `[Item] - [Qty] - [Proposed] - [Floor]`).
- **Buyer**: Message with seller link (`ref_<seller_uuid>`) or existing session → RAG over seller inventory → Gemini negotiates in Krio/English → CHECKOUT JSON → payment instructions → seller replies PAID → fulfillment + viral receipt.
- **24h check**: Every outbound reply is aborted if `now - last_message_ts >= 23h59m`.
