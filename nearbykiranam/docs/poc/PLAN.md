# Pooja Kiranam · pilot build checklist

This is the original target backlog. See [the implementation checkpoint](../HANDOFF.md) for delivered features, different technical choices and remaining work.

Prove one complete order between a shopper phone and a staff tablet first. Then cover local shopping and prepayment. Each checkbox requires evidence. See [architecture](ARCHITECTURE.md), [acceptance scenarios](../ORDER-FLOW.md) and [progress](../HANDOFF.md).

## P0 · Start the store

- [ ] Configure npm workspaces, TypeScript, PostgreSQL migrations, environment template and repeatable synthetic seed. Add dev, build, lint, typecheck, test and browser-test commands.
- [ ] Seed one shop, slots, staff test account, packet milk, loose sugar and unavailable stock. Add API health check.
- [ ] Update a price as authenticated staff. Verify it in a guest browser after restart. Public writes must fail.

## P1 · Place an order

- [ ] Open / directly into Pooja Kiranam with hours, pickup address, earliest available window, categories, search and product details. No GPS, store selector or login wall.
- [ ] Preserve guest cart on refresh and login. At /checkout verify name and mobile, reconfirm the current quote and slot and choose pay at store.
- [ ] Reserve items and capacity once. Show the order reference and handle paused shop, full slot, changed rate, empty and sold-out cases. Verify T02–T04.

## P2 · Pack and collect

- [ ] /merchant shows new, packing, ready and completed orders. Allow acceptance, decline, line checklist and ready notification.
- [ ] /orders/[id] shows live progress, pickup window, “On my way”, QR and PIN. /orders supports history and repeat purchase at current availability and rates.
- [ ] /merchant/pickup supports scanning, PIN fallback, counter cash or verified UPI receipt, completion and receipt. Test cancellation and no-show. Verify T01, T08–T12 and T14.

## P3 · Local grocery features

- [ ] Support Telugu and English aliases, loose product purchase by amount or weight and bag preference.
- [ ] /list saves items for later checkout. Accept private list photos and unlisted requests. Staff convert requests to priced quotes for customer review.
- [ ] Add forgotten items, approved substitutions and revocable family pickup passes. Verify T05, T07, T08 and T13.
- [ ] Provide merchant catalog, stock adjustments, hours, order pause, and capacity.

## P4 · Prepaid and readiness

- [ ] Add sandbox prepayment, retries, signed callbacks, reconciliation, refunds and prepaid edit differences. Verify T06, T07 and T15.
- [ ] Add store reports separating outstanding dues, captures, refunds, no-shows and completed sales. Calculate margin only with cost inputs.
- [ ] Installable PWA with original icons, accessible phone and tablet UI, offline status and online-only transactions.
- [ ] Run T01–T15 in separate shopper and staff sessions with database assertions. Check a physical phone camera and time a real bag handoff.
- [ ] Before trading, confirm prices, address, actual inventory, walk-in stock process, hours, cancellation rules, staff access, provider accounts and restore procedure. Disable demo identities and payments.

Partner stores, GPS, subscription plans, credit and AI belong in the [expansion plan](../platform/PLAN.md).
