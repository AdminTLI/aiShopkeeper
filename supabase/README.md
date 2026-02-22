# Supabase setup

1. Create a project at [supabase.com](https://supabase.com).
2. In the Dashboard, go to **SQL Editor** → **New query**.
3. Paste the contents of `declarative.sql` and run it once.
4. Copy the project URL and the **service_role** key (Project Settings → API) into your `.env` as `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.
