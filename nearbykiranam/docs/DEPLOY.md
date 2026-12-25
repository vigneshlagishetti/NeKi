# Free Hosting, Database, Storage & Auth Setup

NeKi works locally out of the box on embedded PGlite, and connects directly to **100% Free Cloud tiers** for live mobile access over HTTPS (required for live camera scanning and PWA install).

## Recommended Free Stack
| Layer | Free Service | Free Allowance | Env Vars |
|---|---|---|---|
| **Database** | **Supabase PostgreSQL** (`ap-south-1` Mumbai) | 500 MB DB (unlimited tables/sessions) | `DATABASE_URL` |
| **Photo Storage** | **Supabase Storage** (`neki-media` bucket) | 1 GB Storage (product & shopping list photos) | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET` |
| **Customer Auth** | Built-in **Mobile + PIN** (`scrypt`) + **Supabase Email OTP & Google OAuth** | 50,000 MAUs free (zero SMS cost) | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_GOOGLE_AUTH=true` |
| **SMS OTP (Optional)** | **Bird** Messaging API | Paid per SMS once enabled | `BIRD_API_KEY`, `BIRD_WORKSPACE_ID`, `BIRD_CHANNEL_ID` |
| **App Server Host** | **Render Free** (`render.yaml`) or **Koyeb Free Docker** | Free Docker container + auto HTTPS | `PORT=3177`, `NODE_ENV=production`, `PUBLIC_ORIGIN` |

## Steps to Go Live
1. **Supabase**: Create a free project in **Mumbai (`ap-south-1`)**.
   - Copy **Connection Pooler URI** (port `6543`) into `DATABASE_URL`.
   - Copy **Project URL**, **anon public key**, and **service_role key** into `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`.
   - In **Authentication -> URL Configuration**, add `<YOUR_PUBLIC_ORIGIN>/auth/callback` to **Redirect URLs**.
   - (Optional) Enable **Google** provider under **Authentication -> Providers**.
2. **Deploy Container**: Connect your repo on **Render** (uses `render.yaml`) or **Koyeb** (uses `Dockerfile`), set the env vars above + private `NEKI_STAFF_PASSWORD` and `NEKI_ADMIN_PASSWORD`, and deploy.
3. On first boot, NeKi automatically creates all PostgreSQL tables (`user_sessions`, `otp_challenges`, `customer_accounts`, `stores`, `support_tickets`, etc.) and the private `neki-media` Storage bucket.
