# Single-store architecture

This document records the original proposal. See [the current architecture and run guide](../HANDOFF.md) for the implemented Vite, React, NestJS and PGlite pilot.

Use one Next.js PWA with customer and merchant routes, one NestJS API and PostgreSQL via Prisma. This proposed stack lets two browsers share real order data. Permissions are enforced in the API. Server-sent events (SSE) suit one-way status updates while commands use HTTP. A scheduled job in the API process handles expired holds and notification retries.

```mermaid
flowchart LR
  Shopper --> Web[Next.js PWA]
  Staff --> Web
  Web -->|HTTPS commands| API[NestJS]
  API -->|SSE status| Web
  API -->|Prisma| DB[(PostgreSQL)]
  API --> Photos[Private uploads]
  API --> Auth[Phone verification]
  API --> Pay[Payments]
  Pay -->|Signed callbacks| API
  Jobs[Scheduled tasks] --> DB
  Jobs --> Alerts[Notifications]
```

## Planned layout

```text
nearbykiranam/
  apps/
    web/
      app/(shop)/           home, products, list, cart, checkout, orders
      app/merchant/         login, queue, pickup, catalog, reports, settings
      components/           scanner, upload, price and quantity controls
      public/               icons and PWA assets
    api/src/
      auth/ stores/ catalog/ inventory/ slots/
      requests/ orders/ packing/ pickup/
      payments/ notifications/ reports/ jobs/
  packages/
    contracts/              validated DTOs, events and errors
    domain/                 pricing, units and transition rules
    database/prisma/        schema, migrations and seed
  tests/
    integration/            database and provider contracts
    e2e/                    independent shopper and staff sessions
  infrastructure/           local PostgreSQL and deployment config
  docs/                     product and architecture
    skills/nearbykiranam/     coding assistant handoff
```

See [actual files and progress](../HANDOFF.md). Use TypeScript, React, Tailwind and accessible components. Zustand is optional for draft cart state. The server owns all approved prices, order states and inventory. Keep database clients outside browser bundles.

## PostgreSQL design

Resolve a stable store UUID on the server via DEFAULT_STORE_ID. The example code PK1042 is public. Use store_id on shop records and composite references to keep parents and children in the same shop. Save UTC instants and display slots and reports in Asia/Kolkata.

| Tables | Key data and constraints |
|---|---|
| stores, hours, slots | Opening exceptions, booked count within capacity |
| users, memberships, sessions | Verified identity, expiry, staff role per shop |
| products, variants, aliases | Category, pack size, unit, price in paise, active state, Telugu and English names |
| stock, reservations, movements | On-hand, reserved base units, reason, actor and unique command |
| requests, attachments, quotes, quote_lines | Private photo key, owner, version, expiry and proposed items |
| orders, order_lines, amendments | Owner, store, reference, version, slot, status, rate snapshots, requested and packed amounts |
| payments, refunds, provider_events | Amounts, method, external references, unique event IDs and settlement state |
| pickup_passes, order_events, jobs | Proof verifier, expiry, consumption, history, retry count and deduplication key |

Index shop, status and creation time for staff queues. Index owner and creation time for order history. Enforce nonnegative inventory and valid reservation bounds in the database.

## Proposed endpoints under /api/v1

| Method and paths | Purpose |
|---|---|
| GET /store, /products, /slots | Public availability |
| POST /auth/otp/start, /auth/otp/verify, /auth/merchant, /auth/logout | Session management |
| POST /requests, /requests/:id/photos, /merchant/requests/:id/quote | Manual list review |
| POST /quotes, /orders | Reprice then submit approved quote ID, revision, slot and payment choice |
| GET /orders, /orders/:id, /orders/:id/events | Customer history, snapshot and updates |
| POST /orders/:id/actions | Add, approve, decline, cancel, signal arrival or manage delegated passes |
| GET /merchant/orders, /merchant/events, /merchant/reports | Queue and reporting |
| POST /merchant/orders/:id/actions | Accept, decline, pack, request change, ready or no-show |
| POST /payments, /webhooks/payments, /merchant/orders/:id/refunds | Payment attempts, verified callbacks and refunds |
| POST /merchant/pickup/verify, /merchant/pickup/complete | Preview then settle and consume proof |
| PATCH /merchant/store, POST /merchant/products, PATCH /merchant/products/:id, POST /merchant/stock | Shop settings and stock |

Derive actor from session. Check ownership, membership, shop and expected revision. Scope idempotency keys to actor and command. Return the original result on matching retries. Reject changed payloads. Use 409 for state conflicts, 422 for invalid amounts and 429 for excessive attempts.

## Configuration and recovery

- Same-origin HTTPS proxy with secure HTTP-only sessions, CSRF and origin checks, rate limits and redacted logs. Authorize each event stream. Refetch after reconnect and fall back to polling.
- Document DATABASE_URL, DEFAULT_STORE_ID, APP_ORIGIN, SESSION_SECRET, AUTH_MODE, PAYMENT_MODE and blank provider secrets. Label fake services and keep them limited to test and development. Reject fake modes in production.
- Suggested adapters include Firebase phone login, Razorpay and private image storage. Confirm provider requirements at integration. Start with in-app alerts. Get consent for external notifications.
- Validate image content, dimensions and size. Remove metadata, expire private links and document deletion periods. Exclude sensitive pages, pass links and APIs from offline caching.
- Save events with business changes in one transaction. Deliver after commit with bounded retries and visible failures. Never hold a stock transaction open across provider calls.

[Pilot checklist](PLAN.md) · [Order rules](../ORDER-FLOW.md) · [Expansion](../platform/ARCHITECTURE.md)
