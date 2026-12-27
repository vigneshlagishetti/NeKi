# Resume NearbyKiranam

**Active phase** — Full multi-store platform (F1–F3) built in place on NestJS + PGlite + React/Vite. P0–P3 pilot flows and F1–F3 partner onboarding, store isolation, RBAC, discovery, batches, ledger statements, subscriptions, support tickets, and platform admin are implemented with local/sandbox auth and payment adapters.

## Running the project

When NeKi is already running, both `npm run dev` and `npm start` print the existing links and exit without rebuilding or opening the database. To apply backend code changes, press Ctrl+C in the terminal hosting the original process, then run `npm run dev`. Avoid pointing two ports at a single embedded database.

Open the repository root containing package.json. Use Node 24 and npm. On Windows use npm.cmd if PowerShell blocks npm.ps1. Skip installation if dependencies are already present.

```powershell
npm.cmd ci
npm.cmd run dev
```

This builds the site and starts a loopback-only API serving the compiled web assets. Open [Pooja Kiranam](http://127.0.0.1:3177/) and [merchant](http://127.0.0.1:3177/merchant) in separate tabs. The browser can hold both sessions. Run only one process for a database directory. After an existing build, use `npm start`. For hot UI updates, run `npm run web` in another terminal with the API running on its default port.

1. Use a fictional Indian mobile number starting with 6–9. Checkout shows a local demo code on screen. There is no SMS. No real phone number is needed.
2. The merchant sign-in screen displays the local demo password when the default is active. To change it set NEKI_STAFF_PASSWORD privately in .env and restart. Never reuse a real password here.
3. Add a product, select a window and choose counter payment or simulated prepaid. Staff accept, pack every line and tap Mark ready. The floating tracker and My account → Order updates show progress. Notifications are in-app.
4. My orders displays a QR and six-digit PIN immediately after submission. Once Ready, staff scan the QR or enter the PIN on the matching order. Confirm counter receipt if needed, then select Complete pickup. Only hand over a test bag after successful completion. Check history and download the receipt.
5. Try a typed or photo shopping list. Shoppers can import a .txt/.csv file up to 1 MB; the first 5,000 characters are checked. A photo is scanned locally into editable English/Telugu text, then checked against the selected shop's active catalogue and live stock. The shopper reviews extracted text before sending. In merchant Shopping lists, the quote editor can add matched, available products and leaves unmatched, out-of-stock and unclear loose quantities out of the quote. Staff review the original photo and resolve unmatched lines if needed. Customers approve the quote in My orders.
6. Try cancelling a submitted order as the customer or an open order as the merchant. Choose a reason or type one and confirm. Check My orders → Cancelled and merchant Queue → Cancelled. The reason and payment outcome remain visible after refresh. Prepaid refunds are simulated. Cancelled orders have no pickup pass.
7. With both tabs open, use View on an update bubble to jump to an order or grocery list. The shopper can also revisit order events in My account → Order updates. Notifications run inside the app.

## Actual code

- src/Shop.tsx, Merchant.tsx, Orders.tsx and shared.tsx implement the React and TypeScript interfaces. src/Tracking.tsx handles progress, the account feed and in-app alerts. Customer flows open in dialogs. Vite builds the frontend with custom responsive CSS. No Next.js or Tailwind setup is required.
- server/main.ts hosts NestJS, local authentication, private photo access, SSE invalidation, idempotency records, storage and static assets. server/shop.ts enforces stock, money, role and state transitions. src/model.ts holds types, sample inventory and pricing functions.
- Embedded PostgreSQL (PGlite) stores a transactional JSONB document per shop plus separate operations and photos tables. The default data directory persists across restarts. Sessions, OTPs and rate limits are in memory. Store data is seeded only once. Use a new NEKI_DATA path for a separate demo without deleting existing records.
- No monorepo setup, Prisma or standalone database service is required for this pilot. The [proposed architecture](poc/ARCHITECTURE.md) describes a later target for relational tables and worker jobs.
- UI requests use /api/state, /api/events, /api/action, /api/photo/:id and /api/health. Live updates prompt an authorized snapshot refresh. The service worker shows an offline message. Checkout requires connectivity.

## Verification

- Node 24.13.1 on Windows. `npm run typecheck` and `npm test` passed. Seven test groups include the Vite build, NestJS API, private list permissions, stale pricing, competition for stock, retries, persistence through restart, immediate pass issuance, QR decoding and API verification, PIN entry, add-ons, family pass revocation, account update privacy and no-show handling.
- tests/checkout.mjs launches isolated databases and Chrome with separate shopper and merchant sessions on port 3196. The mobile buyer orders ₹30 of loose sugar, the desktop merchant packs it, invalid proof and unsettled collection are blocked, and successful pickup reaches the shopper. Width checks cover 320, 390, 768, 1024 and 1366 CSS pixels. tests/rules.mjs exercises domain cases directly.
- Desktop and mobile Chrome previews checked. No physical device camera, installed PWA, remote phone, production provider callback or load-test verification.
- Browser coverage includes both cancellation paths, history after refresh, payment messages, quote alerts in both directions and a cancellation while the shopper is viewing active orders.
- Merchant stock is read from saved on-hand inventory. New products start at zero until staff enter a real count. The quote editor shows availability and links to Inventory for zero-stock products.
- Merchants can edit unit labels when no order holds the product. Use kg for loose goods, with stock counted in grams. Other unit labels such as 100 g, 500 ml or 6 pcs count packaged units. Changing a unit resets its on-hand value so staff can enter a count using the new unit.
- Startup regression verified with both npm launch commands against an existing server and a duplicate launch in tests/checkout.mjs. server/launch.mjs checks health before building. server/main.ts binds the port before opening PGlite. vite.config.mjs filters only the two browser-only Lucide directive warnings.

## Latest list matching update (2026-12-25)

- Merchant areas are labeled Orders and Shopping lists, with helper text describing catalogue checkout vs custom text/photo requests. Photo requests show extracted text and per-item stock first, with the original photo collapsed below.
- Before OCR finishes, a typed note such as “25 lbs” is shown as a note only; it is not reported as an unmatched catalogue item. Stock matching starts after photo text has been extracted.
- English/Telugu OCR is loaded locally only when a shopper scans a photo. The extracted text is editable; exact catalogue/name-alias matches show current stock. The quote editor adds only matched, available items, and leaves unmatched, out-of-stock and unclear loose-goods quantities out until staff review.
- Older photo requests have a merchant rescan action. The saved OCR text becomes the stock-check input, any earlier customer note stays separately visible, and an older quote is cleared so its products cannot be mistaken for the contents of the photo.
- `npm run typecheck` and `npm run build` passed. A mobile Chrome smoke check scanned a generated list photo and matched milk, basmati rice and sunflower oil to current stock; OCR assets returned 200 with no browser errors. An isolated API smoke check confirmed an older photo request saves extracted text and advances its revision. The full automated test suite was not rerun.

## Latest inventory pricing update (2026-12-27)

- Inventory product editing now has buying/cost price, selling price, optional MRP, and per-SKU auto-pricing rules (`manual`, `markup_pct`, `margin_pct`, `min_profit`) with asymmetric drop protection (`holdOnDrop`: hold current selling price when dealer cost drops, or pass savings competitively), rounding (`nearest_1`, `ceil_1`, `nearest_5`, `exact`), cost basis (`latest` vs batch `wac`), and a live rate-change simulator.
- Changing MRP archives the previous value as inactive in the merchant product editor (up to 20 entries); price/cost updates append to `priceHistory` (up to 20 entries). The current MRP and factual savings below MRP (`Save ₹...`) are shown to customers; `costPrice`, `mrpHistory`, `pricingRule`, and `priceHistory` are omitted from customer product snapshots. The server rejects selling prices above MRP.
- Added the **Daily Rate & Margin Desk** (`bulk_reprice` op for Owner/Manager) with a bulk rate sheet, category rule presets, and the **AI Rate & Bill Copilot** (`POST /api/ai/pricing-copilot` via Gemini or deterministic fallback) supporting pasted dealer rate messages, scanned dealer bill photos, sticky-vs-competitive toggles, and portfolio margin/expiry alerts.
- Supplier batches track Weighted Average Cost (`computeBatchWac`), support optional auto-repricing on batch arrival, and deplete `remaining_qty` FIFO when orders are collected (`consumeBatchesFifo`).
- Added bilingual Telugu-English kirana lexicon + phonetic matching (`KIRANA_LEXICON`, `scoreProductSearch`, `autoEnrichProductAliases`), multi-match Quick Stock Update (so broad terms like `pindi` show Atta, Maida, Rice flour, Ragi flour, and Besan together), `POST /api/ai/smart-search`, `POST /api/ai/index-catalog` + `index_catalog` op, Telugu labels (`nameTe`) across customer & merchant views, an upgraded scrollable AI Restock Plan with 1-click `+ Batch` / `Quick +qty`, and a bounded scrollable Inventory list with category/stock filters.
- Verified with `tsc --noEmit`, `tsc -p server --noEmit`, `tsc -p server`, `vite build`, and the full automated suite (`tests/rules.mjs`, `tests/checkout.mjs`, `tests/platform.mjs`: 26/26 passed).

## Next work before any live pilot

Keep this demo on localhost with synthetic data. Its visible verification code, local password and simulated payments are unsuitable for real customers. A family pass link only points at the local machine. The API rejects production mode.

1. Start in server/main.ts. Separate identity and payment adapters, replace demo login with a real verification service, use durable staff accounts and sessions, and validate provider signatures, idempotent captures, late events and refunds in an authorized sandbox. T06 and provider portions of T15 remain open.
2. Migrate the shop document to indexed records with explicit holds, audit history and protected pickup verifiers before concurrent public use. Add retention rules for images, scheduled expiry of unanswered proposals, backups and restore tests. The pilot handles exceptions manually.
3. Enter owner-approved prices, hours, address and inventory. Use a protected HTTPS environment for physical phone, camera and delegated pass tests only after access controls are ready. Review the remaining T01–T15 cases. Do not claim production readiness from passing demo checks.

### Merchant UI & Daily Rate Desk Responsive Update
- Widened `Daily Rate & Margin Desk` modal (`dialog:has(.rate-desk-modal)`), fixed sticky modal header opacity (`#ffffff`) so tabs/content never clip visibly underneath, added a 3-step guide strip, made the bulk profit rule collapsible (`<details className="rate-preset-bar">`) with plain-language `"Keep price if cost drops"` wording, prevented zero-cost untouched rows from being marked modified when items with costs exist, and added Telugu labels + live profit/markup/shelf delta summary per card.
- Removed the global `max-width: 560px` constraint from `.merchant .card` (kept on `.merchant .login-portal-card`), placed `Quick stock update` and `AI Restock Plan` in a 2-column `.merchant-tools-grid` on desktop (`>= 880px`) collapsing to 1 column on mobile, styled inventory rows as `.inv-card` (retaining `.item`), made action buttons responsive (`.inv-actions-bar`), added horizontal swipeable `.merchant-tabs` on narrow mobile widths, and added card/button hover elevation.
- Added Inventory Store Pricing Pulse strip (`Dealer costs filled`, `Margin alerts`, `Avg markup`), 1-tap `−` / `+` card stock steppers, `Daily Rate & Margin Desk` bilingual filter (`scoreProductSearch`), `All` / `Needs Cost` / `Edited` quick chips, per-row `+5%` / `+8%` / `+10%` markup buttons, and 2-column responsive KPI cards for `Reports` & `Team` forms (fixed `.merchant .inv-card` specificity and single-line `.te-pill` on mobile `390x844`).
- Redesigned the signed-in Merchant topbar and store header: single-line top navigation (`Brand`, language toggle, bell, `AccountMenu` with Shop/Customer links), plus an emerald `.merchant-hero-card` Store Command Card featuring store monogram (`PK`), live status badge, compact `Shop view ↗` / `Install App` glass pills, and frosted 2×2 / 4-up KPI tiles, with uniform `.push-actions-grid` and `.ticket-actions-grid` button styling.
- Security hardening audit & patches: added `SafeApiExceptionFilter` (suppresses stack/internal leakage on 500s), disabled `X-Powered-By`, enforced strict CSP (`wasm-unsafe-eval` for Tesseract WASM, Razorpay script allowlist), `X-Permitted-Cross-Domain-Policies`, HSTS (on HTTPS), fixed API Host header & same-origin CORS/CSRF validation, rate-limited `/api/apply`, `/api/payments/razorpay/order`, `/api/scan-product`, and `/api/action`, bounded `attempts` map, closed cross-store `update_ticket` IDOR and cross-user `push_unsubscribe` IDOR, enforced RBAC financial stripping on `Packer`/`Cashier` state, upgraded legacy password/PIN hashes on login to `scrypt`, salted `otp_challenges` with HMAC-SHA256 + `timingSafeEqual`, silenced recovery code console logs in production, added CSV formula sanitization in `/api/export` and control-char sanitization in `str()`, removed exposed dev logs, and excluded `nearbykiranam/` in `.gitignore`/`.dockerignore`.
- Added AI Agents #1–#3 in `server/agents.ts` & `server/main.ts`: (1) `runSubstitutionAgent` (`POST /api/ai/substitutes`, wired into `StockIssue.tsx` Smart Substitutes picker), (2) `runQuoteBuilderAgent` (`POST /api/ai/quote-builder`, wired into `EditItems` `AI Auto-Fill Quote` button & substitute swaps), and (3) `runExpiryClearanceAgent` (`POST /api/ai/expiry-clearance`, wired into `MerchantClearanceAgent` with 1-click cost-safe `bulk_reprice` deals).
- Added Customer AI search & shopper agents: visible Voice (`te-IN`/`en-IN`) + `✨ AI` smart search + multi-item quick-basket bar directly inside `Shop.tsx` header `.search`, `runCustomerMealAgent` (`POST /api/ai/customer-meal` Dish, Festival & Budget planner), and `runCustomerReorderAgent` (`POST /api/ai/customer-reorder` Usual Staples + Below-MRP deals) inside an interactive `AI Helpers` modal.
