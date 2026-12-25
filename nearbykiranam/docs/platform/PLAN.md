# Full project · partner network

Expand the [pilot](../poc/PLAN.md) in place. Each merchant controls their catalog, prices, hours, staff, payments and customer relationships. The platform owner runs onboarding and support.

## The end-to-end experience

A merchant applies, confirms shop details and configures inventory and pickup capacity. Once approved they receive a Kiranam ID, QR poster and shareable storefront link. A customer scans it and saves that shop as Home Store. Another shop can be found by name or location. The customer reviews one shop's cart, confirms a slot and pays the correct merchant. Staff pack and hand over the bag using the [shared order rules](../ORDER-FLOW.md). The owner reconciles receipts and refunds. Support sees only details required for an assigned case.

## F1 · Shops by invitation

- [ ] Merchant application, approval, suspension and reactivation. Verify shop details, hours, settlement configuration and permission to publish.
- [ ] Issue unique store ID, QR and link such as /store/PK1042. Support code entry without GPS. Preserve existing Pooja links.
- [ ] Add owner, manager, packer and cashier memberships. Isolate orders, stock, reports, uploads, payments, exports and events.
- [ ] Support product import with validation preview, barcode lookup and opening stock reconciliation. Trial with willing partners.

**Exit test** — Two stores sell the same item at different prices. Staff from A cannot read, change, collect or refund B's orders. Switching stores restores separate carts.

## F2 · Discovery and retention

- [ ] Search by name, locality and postal code. Offer nearby results on request. Show opening state, distance when available and earliest pickup.
- [ ] Save, switch and forget a Home Store. An explicit shop link takes priority. Explain a closed store without transferring its basket.
- [ ] Add favourites, opt-in restock alerts, reorder reminders, language preferences and support tickets. Preserve a merchant's own storefront without competing promotions.

**Exit test** — A shopper denying location permission completes checkout. A shopper with a closed Home Store can order elsewhere without losing the earlier cart.

## F3 · Operations and revenue

- [ ] Add audited support access, case histories and partner health reporting. Suspend new orders while preserving existing obligations.
- [ ] Match payments and refunds daily. Give each store its own statements and exception queue.
- [ ] Experiment with subscriptions after validating willingness to pay. Isolate grocery payments from software billing. Define trial, renewal, grace and cancellation. Pricing remains an owner decision.
- [ ] Add expiry batches, supplier purchases, cost-based margins, inventory alerts and point-of-sale synchronization.

**Exit test** — Replay a day including failed payments and refunds. Merchant statements match verified receipts. Failed subscription billing cannot block pickup or refunds.

## F4 · Optional experiments

| Need | Candidate | Evidence |
|---|---|---|
| Shorter list review | Photo and voice suggestions with customer approval | Corrections and staff minutes saved |
| Monthly repeat orders | Shared family carts and saved ration lists | Repeat purchases and edit conflicts |
| Slow stock | Merchant-funded bundles and opt-in offers | Contribution after discounts |
| Trusted credit | Store-specific Khata limits, repayments and disputes | Overdue balances and ledger accuracy |
| Faster product entry | Barcode enrichment from licensed sources | Time per verified SKU |

Confirm terms, customer consent, access and applicable obligations before introducing credit. Treat delivery as a separate decision with its own costs. Keep pickup central.

[Architecture and rollout](ARCHITECTURE.md) · [Pilot scorecard](../PRODUCT.md)
