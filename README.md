<p align="center">
  <a href="public/logo.svg" title="Open the NeKi brand mark">
    <img src="public/logo.svg" alt="NeKi shopping bag brand mark" width="76" height="76" />
  </a>
</p>

<h1 align="center">NearbyKiranam</h1>

<p align="center"><strong>Neighbourhood commerce for local grocery shops</strong></p>
<p align="center"><strong>Tap. Pack. Pick.</strong></p>

<p align="center">
  <a href="public/hero.webp" title="Open the full-size NeKi store illustration">
    <img src="public/hero.webp" alt="A local shopkeeper preparing a grocery pickup bag" width="960" />
  </a>
</p>

<p align="center"><sub>Click the artwork to open the full-size image.</sub></p>

**NeKi** is a local commerce platform for neighbourhood grocery shops. It gives customers a simple way to order ahead and gives shop teams tools to manage inventory, prepare orders and hand them over at the counter.

The first pilot is **Pooja Kiranam**. The product is designed to support additional independent stores while each shop controls its own catalogue, stock, pricing and customer orders.

> **Product principle:** help local shops serve online orders without losing the personal service and convenience of shopping nearby.

## Storefront imagery

<p align="center">
  <a href="public/0.webp" title="Milk catalogue image"><img src="public/0.webp" alt="Milk product image" width="112" /></a>
  <a href="public/1.webp" title="Atta catalogue image"><img src="public/1.webp" alt="Atta product image" width="112" /></a>
  <a href="public/2.webp" title="Sunflower oil catalogue image"><img src="public/2.webp" alt="Sunflower oil product image" width="112" /></a>
  <a href="public/3.webp" title="Basmati rice catalogue image"><img src="public/3.webp" alt="Basmati rice product image" width="112" /></a>
</p>

<p align="center"><sub>Hover over an image for its label, or click to view it at full size.</sub></p>

## Capabilities

- **Shopper storefront:** browse a store catalogue, search products, build a basket, choose a pickup time and follow order updates.
- **Inventory-aware ordering:** validate prices and available stock during quote and checkout flows; manage packaged products and loose goods with explicit units.
- **Shopping lists:** submit typed lists or photos. English and Telugu photo text can be extracted locally, edited and matched against the shop catalogue. An optional Gemini integration can assist with natural-language matching; deterministic matching remains available when the integration is not configured.
- **Merchant workspace:** manage incoming orders and shopping-list quotes, update products and stock, pack orders, resolve stock issues and verify pickup using a QR code or PIN.
- **Platform operations:** support multi-store data isolation, store onboarding and approval, staff roles, reporting, support workflows and subscription records.
- **Configurable integrations:** local embedded storage, PostgreSQL, optional cloud authentication and media storage, SMS and Razorpay payment integrations.

## Architecture

```mermaid
flowchart LR
  Shopper[Shopper storefront] --> Web[React and Vite]
  Staff[Merchant and admin workspaces] --> Web
  Web --> API[NestJS API]
  API --> DB[(PGlite or PostgreSQL)]
  API --> Media[Local, Supabase or R2 media]
  API -. optional .-> Gemini[Gemini services]
  API -. optional .-> Providers[Auth, SMS and payment providers]
```

| Area               | Technology                                 | Role                                                                                                |
| ------------------ | ------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Web                | React, TypeScript, Vite                    | Responsive shopper, merchant and platform-admin experiences                                         |
| API                | NestJS, TypeScript                         | Authentication, store isolation, catalogue, inventory, orders and platform operations               |
| Local data         | PGlite                                     | Zero-configuration PostgreSQL-compatible development and demo storage                               |
| Hosted data        | PostgreSQL through `DATABASE_URL`        | External database adapter for configured hosted environments                                        |
| Optional AI        | Google Gemini                              | Shopping-list assistance, scanning and merchant workflows, with non-AI fallbacks in supported flows |
| Optional providers | Supabase, Razorpay, Bird and Cloudflare R2 | Configurable authentication, payments, messaging and media storage                                  |
| Packaging          | Docker                                     | Container build and deployment configuration                                                        |

## Quick start

### Requirements

- Node.js 24
- npm

### Install and run

From the repository root:

```powershell
npm.cmd ci
npm.cmd run dev
```

On macOS or Linux, use `npm ci` and `npm run dev`. The development command builds the client and server, then starts the app on `http://127.0.0.1:3177`.

- [Shopper storefront](http://127.0.0.1:3177/)
- [Merchant workspace](http://127.0.0.1:3177/merchant)
- Platform administration: `http://127.0.0.1:3177/admin`

The server loads a local `.env` file when present. Start with `.env.example` for configuration names. Local PGlite data is stored at `./data` by default and persists between runs. Set `NEKI_DATA` to use a different local data directory.

### Local demo

Local development may use a visible demo verification code and simulated payment flows. Use fictional customer details. Configure private provider credentials and deployment-specific settings before enabling external services. Never commit `.env` or production secrets.

## Configuration

All optional integrations are disabled until their required environment variables are configured. See [.env.example](.env.example) and the [deployment guide](docs/DEPLOY.md) for the full list.

| Variable                                         | Purpose                                                      |
| ------------------------------------------------ | ------------------------------------------------------------ |
| `NEKI_DATA`                                    | Local PGlite data directory when `DATABASE_URL` is not set |
| `DATABASE_URL`                                 | Hosted PostgreSQL connection string                          |
| `GEMINI_API_KEY`                               | Enables Gemini-backed assistant and scanning features        |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`          | Supabase-backed customer authentication                      |
| `SUPABASE_SERVICE_ROLE_KEY`                    | Server-side Supabase media storage                           |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`     | Razorpay checkout and payment verification                   |
| `BIRD_API_KEY` and related `BIRD_*` values   | Optional Bird messaging integration                          |
| `NEKI_STAFF_PASSWORD`, `NEKI_ADMIN_PASSWORD` | Local/demo account setup or private deployment credentials   |

## Development commands

| Command               | Purpose                                         |
| --------------------- | ----------------------------------------------- |
| `npm run dev`       | Build and start the local application           |
| `npm run build`     | Prepare OCR assets and build server and web app |
| `npm run typecheck` | Check client and server TypeScript              |
| `npm test`          | Build and run the automated test suite          |
| `npm start`         | Start an existing build                         |
| `npm run web`       | Start Vite for frontend-only development        |

## Documentation

- [Product brief](docs/PRODUCT.md)
- [Current implementation, run instructions and verification notes](docs/HANDOFF.md)
- [Order, stock and pickup rules](docs/ORDER-FLOW.md)
- [Single-store POC plan](docs/poc/PLAN.md) and [architecture](docs/poc/ARCHITECTURE.md)
- [Multi-store platform plan](docs/platform/PLAN.md) and [architecture](docs/platform/ARCHITECTURE.md)
- [Assistant handoff instructions](docs/AGENTS.md)

## Project status

NearbyKiranam is in active development. The repository includes a local pilot and broader multi-store platform workflows. External providers, credentials, security settings, data retention, backups and operational processes must be configured and reviewed for each deployment. Local demo behavior is not a production payment or identity service.
