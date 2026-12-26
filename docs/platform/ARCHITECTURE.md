# Multi-store architecture

Extend the pilot's modular NestJS API and PostgreSQL database. Retain the customer PWA. Separate merchant and platform frontends when release schedules or access requirements justify it. Move slow imports, retries and reports into workers.

```mermaid
flowchart TB
  C[Shopper PWA] --> Edge[HTTPS gateway]
  M[Merchant portal] --> Edge
  A[Platform admin] --> Edge
  Edge --> IAM[Identity and shop authorization]
  IAM --> Directory[Directory and discovery]
  IAM --> Sales[Catalog, inventory, orders and pickup]
  IAM --> Ops[Partners, support and billing]
  Directory --> DB[(PostgreSQL)]
  Sales --> DB
  Ops --> DB
  Sales --> Storage[Private images]
  DB -->|Committed events| Worker[Background workers]
  Worker --> Comms[Notifications and live updates]
  Worker --> Gateway[Payment and refund providers]
  Gateway -->|Verified event| Inbox[Callback inbox]
  Inbox --> DB
```

Persist business changes and pending events together. Workers claim events, retry safely and quarantine persistent failures for review. Live clients refetch after missed updates. Add a shared broker such as Redis when multiple API replicas need to distribute events. PostgreSQL stays authoritative for money, inventory and passes.

## Repository evolution

| Location | Responsibility |
|---|---|
| apps/web | Existing storefront, Home Store and search |
| apps/merchant | Extract pilot staff screens when needed. Add onboarding, teams and statements |
| apps/admin | Partner review, support, audit and billing exceptions |
| apps/api/src | Add directory, access policy, subscriptions, settlement and support modules |
| apps/worker | Notifications, reconciliation, reminders, imports and deletion jobs |
| packages/domain, contracts and database | Shared transition rules, schemas and migrations |
| packages/ui | Original accessible components and design tokens |
| tests and infrastructure | Isolation tests, deployment, backups and recovery |

## Routing and tenancy

1. Prefer an explicit store link or entered ID, then a saved Home Store, then discovery. Keep direct Pooja entry during the pilot.
2. Map public codes to immutable internal IDs. Avoid assigning expired codes to unrelated stores. Add /api/v1/stores/{storeId} routes while maintaining original Pooja URLs.
3. Check shop membership and role on each staff request. Check order owner and shop on customer requests. A public code grants access only to public information.
4. Scope each query, event subscription, cache key, export, worker task and photo link. Keep carts separate by customer or browser and store. Reject mixed-store baskets.

Use indexed locality and postal code first. Add PostGIS for radius queries when needed. Request location only on demand and avoid retaining precise coordinates. Recheck prices, availability and hours during checkout.

| Scope | Records |
|---|---|
| Platform | Identities, directory, partner applications, plans and access audits |
| Merchant | Memberships, inventory, prices, slots, orders, payments, customer relationships and optional credit ledger |
| Customer | Home Store, favourites, preferences and authorized orders |
| Provider | Merchant account mapping, attempts, refunds and unique callback IDs |

Use store_id and composite references throughout shop data. Add PostgreSQL row-level policies with transaction-local shop context and non-bypass application roles as defense in depth. Test connection reuse between shops. Background jobs carry the same verified context. Support access is case-limited, time-bound and audited.

## Roles and financial boundaries

Packers access assigned queues and packing progress. Cashiers verify pickup and receipts. Managers handle inventory, slots and approved exceptions. Owners manage staff, payment settings and reports. Platform administrators handle partner approvals and support. One owner may hold all shop roles.

Decide merchant of record, provider onboarding, settlement destination, refunds and dispute ownership before live partner transactions. Use provider-supported merchant routing. Resolve destination server-side from the shop and original transaction. Keep an append-only payment journal with reversals. Keep platform subscriptions separate. Do not assume permission to pool merchant funds.

## Migration and rollback

1. Back up Pooja data. Restore in staging and record stock, orders, captured amounts, refunds and active passes.
2. Reuse Pooja's shop ID in the directory. Backfill missing references, find orphan records and enforce constraints. Preserve order snapshots and pickup windows.
3. Introduce memberships and scoped routes behind feature flags. Run [T01–T15](../ORDER-FLOW.md) across two shops, including changed IDs, stale sessions, jobs, events, photos and callbacks.
4. Invite one additional shop. Roll back new onboarding or discovery with flags while keeping paid orders, callbacks, refunds and pickups available. Never overwrite live trading records to undo a feature.
5. Open discovery after direct links, independent carts and the location-denied journey work on phones.

## Delivery and recovery

Separate development, staging and production. Run migration checks, type checks, unit tests, PostgreSQL integration and browser journeys in CI. Deploy backward-compatible migrations before dependent code. Use HTTPS, managed secrets, private uploads, scheduled backups and restore rehearsals. Agree on recovery time and data-loss tolerance with the owner.

Monitor queue lag, stock conflicts, expired holds, refund age, callback failures and pickup verification failures by shop. Log request IDs without PINs, raw passes, phone numbers or photos. After a restore, reconcile provider transactions before reopening collection.

[Expansion phases](PLAN.md) · [Pilot design](../poc/ARCHITECTURE.md)
