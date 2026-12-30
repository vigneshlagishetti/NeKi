<p align="center">
  <a href="public/logo.svg" title="Open the NeKi brand mark">
    <img src="public/logo.svg" alt="NeKi shopping bag brand mark" width="84" height="84" />
  </a>
</p>

<h1 align="center">NearbyKiranam (NeKi)</h1>

<p align="center">
  <strong>AI-First Neighbourhood Kirana Commerce Platform · English &amp; తెలుగు</strong><br/>
  <sub><b>Tap. Pack. Pick.</b> · Voice Copilot · Vision Camera · Dynamic Margin Engine · Corporate Security</sub>
</p>

<p align="center">
  <code>NestJS + React 19 + Vite</code> &nbsp;·&nbsp;
  <code>PostgreSQL / PGlite</code> &nbsp;·&nbsp;
  <code>Gemini Vision + Nano Banana</code> &nbsp;·&nbsp;
  <code>44 Automated Tests</code> &nbsp;·&nbsp;
  <code>WCAG &amp; Mobile-First PWA</code>
</p>

<p align="center">
  <a href="public/hero.webp" title="Open full-size NeKi store illustration">
    <img src="public/hero.webp" alt="A neighbourhood kirana shopkeeper preparing an order for counter pickup" width="920" />
  </a>
</p>

> **Product Principle:** Empower neighbourhood grocery stores with instant bilingual voice &amp; vision automation, dynamic wholesale-to-retail pricing, and enterprise-grade security — without losing the warmth and speed of local counter pickup.

---

## Three Dedicated Portals

<table align="center">
  <tr>
    <td align="center" width="33%">
      <a href="public/logo.svg"><img src="public/logo.svg" width="44" alt="Shopper storefront icon" /></a><br/>
      <strong>Customer Storefront</strong><br/>
      <sub><code>/shop/</code> &amp; <code>/</code></sub>
      <div align="left">
        <ul>
          <li>📷 <b>Visual Packet Search</b> — snap a grocery packet to find &amp; add to basket</li>
          <li>🎙️ <b>Ranked Voice Search</b> in English &amp; తెలుగు (<code>pindi</code>, <code>aavulu</code>, <code>bellam</code>)</li>
          <li>🥘 <b>AI Recipe &amp; Budget Combo</b> + Smart Reorder &amp; MRP Deals</li>
          <li>💳 Direct <b>UPI QR/UTR</b>, Razorpay &amp; Counter pay + live QR/PIN pickup pass</li>
        </ul>
      </div>
    </td>
    <td align="center" width="33%">
      <a href="public/merchant-logo.svg"><img src="public/merchant-logo.svg" width="44" alt="Merchant portal icon" /></a><br/>
      <strong>Merchant Operations</strong><br/>
      <sub><code>/merchant/</code></sub>
      <div align="left">
        <ul>
          <li>🗣️ <b>Vinsa Voice + Vision AI</b> — attach bills or packets, speak in EN/తెలుగు/Hindi</li>
          <li>📸 <b>Vinsa Camera &amp; 360° Sweep</b> with packet <code>EXP</code> extraction &amp; Amazon studio cutout</li>
          <li>📈 <b>Daily Rate &amp; Margin Desk</b> — % markup/margin rules, FIFO batches &amp; WAC</li>
          <li>🏷️ <b>Fixed MRP Versioning</b> — new MRP launches retire old MRP from customer view</li>
        </ul>
      </div>
    </td>
    <td align="center" width="33%">
      <a href="public/admin-logo.svg"><img src="public/admin-logo.svg" width="44" alt="Admin control tower icon" /></a><br/>
      <strong>Platform Control Tower</strong><br/>
      <sub><code>/admin/</code></sub>
      <div align="left">
        <ul>
          <li>🛡️ <b>Enterprise Security Posture</b> card + real-time brute-force lockout controls</li>
          <li>🤖 <b>AI Ops Copilot</b> — vets partner KYC apps, flags anomalies &amp; scores health</li>
          <li>🏛️ <b>Multi-Store Isolation</b>, staff RBAC (Owner/Manager/Packer/Cashier) &amp; disputes</li>
          <li>🗄️ Automated DB maintenance, order archiving &amp; compliance CSV exports</li>
        </ul>
      </div>
    </td>
  </tr>
</table>

---

## Featured Capabilities

### 🎙️ Vinsa Voice + Vision & Smart Camera
- **Multimodal Merchant Copilot (`/api/ai/voice-copilot`)**: Send voice/text together with a product or wholesale dealer bill photo — Vinsa identifies packets, links `sessionFocus` for follow-up commands (`"add 5 to this"`), commits dealer bill stock/rates/MRP changes with 1-tap confirmation, and executes multi-step pipelines across orders, inventory, tickets, staff, and ₹/Lakh reports.
- **Hands-Free AI Camera (`ScanStockModal`)**: Real-time barcode & packet reader, guided slow 360° multi-side capture with clickable angle-to-Main-Photo switcher, built-in `Camera Voice Commands` (`capture`, `360`, `save`, `MRP`), and local/Gemini `Nano Banana` **Amazon Studio Photo** white-background & hand removal.
- **Customer Visual Search (`/api/ai/customer-vision-search`)**: Privacy-sanitized shopper camera lookup matching strictly active store inventory (never exposing merchant cost or margin rules).

### 📊 Kirana Economics & Inventory Intelligence
- **Dynamic Margin Engine**: Supports Manual, `+Markup %`, `Gross Margin %`, and `+Min Profit` rules with configurable rounding (`nearest_1`, `ceil_1`, `nearest_5`), **Sticky Floor** (`holdOnDrop`), MRP clamping, and FIFO batch Weighted Average Cost (`WAC`).
- **Promos & Wholesale Hierarchy**: Built-in support for **BOGO**, **Free Gift**, **Bundle Pricing** (e.g. Buy 2 for ₹150), and multi-tier `Case / Sheet × Items per Pack` wholesale stock expansion.
- **Zero-Hallucination Bilingual Index**: Phonetic skeleton matching + `KIRANA_LEXICON` + Gemini Telugu/English indexer covering loose kg goods and packaged items.

### 🛡️ Corporate Security & Compliance
- **Cryptographic Storage**: Salted `scrypt` passwords/PINs, `SHA-256` hashed session cookies in `user_sessions`, and **AES-256-GCM** encrypted TOTP 2FA secrets (`NEKI_MASTER_KEY`).
- **Zero-Trust Transport & API Guards**: `Content-Security-Policy` (HTML + strict `default-src 'none'` on API), HSTS, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy`, `X-Robots-Tag: noindex, nofollow`, recursive JSON `__proto__` stripping, and form-POST CSRF blocking.
- **Binary Upload Inspection & Rate Hardening**: Decoded base64 **magic-byte verification** (`JPEG`/`PNG`/`WebP`/`GIF`/`HEIC` only; raw SVG blocked), per-IP & per-target OTP throttling, constant-time (`timingSafeEqual`) pickup PIN checks with 5-attempt lockout, SSE socket caps, and instant session revocation when staff are deactivated.

> [!IMPORTANT]
> Production deployments should always configure strong non-default `NEKI_ADMIN_PASSWORD`, `NEKI_STAFF_PASSWORD`, a dedicated 32+ char `NEKI_MASTER_KEY`, `PUBLIC_ORIGIN=https://...`, and `RAZORPAY_WEBHOOK_SECRET` (if Razorpay is enabled). Client builds ship with `sourcemap: false`.

---

## System Architecture

```mermaid
flowchart LR
  Shopper["Shopper Web & PWA"] --> UI["React 19 + TypeScript + Vite"]
  Staff["Merchant & Admin Portals"] --> UI
  UI --> API["NestJS API & Security Middleware"]
  API --> DB[("PostgreSQL or Embedded PGlite")]
  API --> Media["Local Bytea, Supabase Storage or Cloudflare R2"]
  API --> Vision["Tesseract OCR, jsQR, Sharp Studio Cutout"]
  API -. "optional cloud AI" .-> Gemini["Google Gemini Interactions & Nano Banana"]
  API -. "optional integrations" .-> Ext["Supabase Auth, Razorpay, Bird SMS, Web Push"]
```

<details>
<summary><b>Storefront Catalogue Preview</b> (click to expand)</summary>
<br/>
<p align="center">
  <a href="public/0.webp" title="Milk"><img src="public/0.webp" alt="Milk" width="104" /></a>
  <a href="public/1.webp" title="Atta"><img src="public/1.webp" alt="Whole wheat atta" width="104" /></a>
  <a href="public/2.webp" title="Oil"><img src="public/2.webp" alt="Sunflower oil" width="104" /></a>
  <a href="public/3.webp" title="Basmati Rice"><img src="public/3.webp" alt="Basmati rice" width="104" /></a>
  <a href="public/5.webp" title="Detergent & Home Care"><img src="public/5.webp" alt="Home care" width="104" /></a>
  <a href="public/8.webp" title="Pulses & Staples"><img src="public/8.webp" alt="Pulses & staples" width="104" /></a>
</p>
</details>

---

## Quick Start

### Requirements
- **Node.js 24** and **npm**

### Install & Run

```powershell
# Windows PowerShell
npm.cmd ci
npm.cmd run dev
```

```bash
# macOS / Linux
npm ci
npm run dev
```

By default, NeKi builds client & server bundles and starts locally on `http://127.0.0.1:3177`:

| Portal | URL | Purpose |
| :--- | :--- | :--- |
| **Customer Storefront** | `http://127.0.0.1:3177/` | Shop groceries, visual/voice search, upload lists & track orders |
| **Merchant Portal** | `http://127.0.0.1:3177/merchant` | Pack orders, AI camera/360° scan, Voice Copilot, rates & batches |
| **Platform Admin** | `http://127.0.0.1:3177/admin` | Multi-store approvals, security posture, compliance & audits |

> [!TIP]
> Embedded **PGlite** stores local data at `./data` cleanly with zero database setup (override via `NEKI_DATA`). Leave `DATABASE_URL` empty locally, or point it to PostgreSQL for cloud persistence.

---

## Commands & Automated Verification

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Build server + web app and launch local runtime |
| `npm run build` | Prepare local OCR assets (`eng` + `tel`) and compile `build/` + `dist/` |
| `npm run typecheck` | Typecheck frontend (`tsc --noEmit`) and backend (`tsc -p server --noEmit`) |
| `npm test` | Build and execute the entire test suite (`tests/*.mjs`) |
| `npm start` | Start an already-built distribution |
| `npm run web` | Start Vite frontend dev server with `/api` proxy |

<details>
<summary><b>Test Suites Coverage Matrix</b> (7 suites · 44 end-to-end & unit specs)</summary>

| Suite File | Scope Covered |
| :--- | :--- |
| [`tests/voice-all-paths.mjs`](tests/voice-all-paths.mjs) | 16 Voice Copilot tools, Voice+Vision packet/dealer-bill commit, Hindi/Telugu idioms, slot-filling, RBAC, Lakhs, multi-store isolation |
| [`tests/camera.mjs`](tests/camera.mjs) | Real-time Chromium live camera, 360° sweep, Amazon studio cutout, customer visual packet search, QR scanner & mobile 375px layout |
| [`tests/exhaustive.mjs`](tests/exhaustive.mjs) | Pricing engine permutations, Kirana lexicon, fixed MRP lifecycle, packet `EXP` OCR, AES-256-GCM/SHA-256 crypto, CSRF/SVG/proto shields |
| [`tests/rules.mjs`](tests/rules.mjs) | Order lifecycle invariants, stock reservations, substitutions, batch WAC/FIFO, password resets, Web Push & DB maintenance |
| [`tests/checkout.mjs`](tests/checkout.mjs) | End-to-end shopper checkout, TOTP 2FA setup & login, counter/demo payments, cancellations & missing-item proposals |
| [`tests/platform.mjs`](tests/platform.mjs) | Multi-store onboarding, GPS store discovery, disputes, support escalations, staff RBAC & OTP flows |
| [`tests/ai-evals.mjs`](tests/ai-evals.mjs) | Quantitative safety & accuracy evaluation harness across all 13 AI agents and MRP bill launch |

```bash
node --test --test-concurrency=2 tests/voice-all-paths.mjs tests/ai-evals.mjs tests/exhaustive.mjs tests/rules.mjs tests/checkout.mjs tests/platform.mjs tests/camera.mjs
```

</details>

---

## Configuration Reference

All cloud services remain disabled until configured via environment variables (see [`.env.example`](.env.example) and [`docs/DEPLOY.md`](docs/DEPLOY.md)).

<details>
<summary><b>Environment Variables</b> (Database, AI, Auth, Payments & Corporate Security)</summary>

| Variable | Area | Description |
| :--- | :--- | :--- |
| `PORT` / `NEKI_DATA` | Core | Server listen port (`3177`) and local PGlite storage folder (`./data`) |
| `DATABASE_URL` | Database | Hosted PostgreSQL connection string (`PG_SSL_REJECT_UNAUTHORIZED=true` supported) |
| `NEKI_ADMIN_ID`, `NEKI_ADMIN_PASSWORD`, `NEKI_STAFF_PASSWORD` | Credentials | Platform owner & default store owner credentials (set strong secrets in production) |
| `NEKI_MASTER_KEY` | Encryption | 32+ char master secret used for `AES-256-GCM` encryption of TOTP 2FA secrets at rest |
| `PUBLIC_ORIGIN` | Origin & TLS | Canonical HTTPS origin (`https://...`) for HSTS, OAuth redirects & strict host validation |
| `GEMINI_API_KEY`, `GEMINI_VISION_MODEL`, `GEMINI_AGENT_MODEL` | AI & Vision | Enables Google Gemini multimodal copilot, Telugu/English indexing & Nano Banana studio photos |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Cloud Auth/Media | Supabase email OTP, Google OAuth & private bucket media storage |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Media CDN | Cloudflare R2 S3-compatible storage for product & list imagery |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Payments | Live Razorpay checkout, automatic refunds & HMAC webhook verification |
| `BIRD_API_KEY`, `BIRD_WORKSPACE_ID`, `BIRD_CHANNEL_ID` | Messaging | Bird SMS OTP verification (`AUTH_ALLOW_DEMO_OTP=false` recommended in prod) |

</details>

---

## Project Documentation

- [Product Overview & Vision](docs/PRODUCT.md)
- [Engineering Handoff & Operations](docs/HANDOFF.md)
- [Order, Stock & Pickup Lifecycle](docs/ORDER-FLOW.md)
- [Deployment & Hosting Guide](docs/DEPLOY.md)
- [Single-Store POC Plan](docs/poc/PLAN.md) · [POC Architecture](docs/poc/ARCHITECTURE.md)
- [Multi-Store Platform Plan](docs/platform/PLAN.md) · [Platform Architecture](docs/platform/ARCHITECTURE.md)
- [Repository Agent Guide](docs/AGENTS.md)
