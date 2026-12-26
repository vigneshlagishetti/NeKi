# NearbyKiranam (NeKi)

**Tap. Pack. Pick.** NeKi helps customers order groceries from a neighbourhood kirana shop and collect a packed bag in store. Pooja Kiranam is the first shop in the pilot.

## Run locally

Use Node 24 and npm. From the repository root:

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the [Pooja Kiranam storefront](http://127.0.0.1:3177/) or the [merchant dashboard](http://127.0.0.1:3177/merchant). This local demo uses a visible verification code and simulated payments; use fictional customer details.

## Project map

- `src/` — customer storefront, merchant workspace, order updates and photo-list matching.
- `server/` — API, shop rules, authentication, inventory and local data storage.
- `tests/` — checkout, platform and business-rule checks.
- `docs/` — product decisions, architecture, run handoff and order-flow rules.

## Project guides

- [Product brief](docs/PRODUCT.md)
- [Current run guide and verified status](docs/HANDOFF.md)
- [Order and inventory rules](docs/ORDER-FLOW.md)
- [Single-shop POC plan](docs/poc/PLAN.md)
- [Full platform plan](docs/platform/PLAN.md)
