---
name: nearbykiranam
description: Build, review or resume NearbyKiranam (NeKi) features for Pooja Kiranam or the later partner platform. Use for this project's catalog, grocery requests, money, stock, packing, pickup and store isolation workflows.
---

# Work on NeKi

Use the nearbykiranam directory containing package.json as the project root. Read [README](../../README.md) and [handoff](../../HANDOFF.md). If the skill was copied elsewhere, find these files in the open nearbykiranam workspace. Inspect package scripts, migrations, tests and pending edits before trusting the recorded state. Keep the current user request in control.

## Choose the right scope

- For customer experience, brand or business questions, read the [product brief](../../PRODUCT.md).
- For pilot implementation use the [POC plan](../../poc/PLAN.md) and [POC design](../../poc/ARCHITECTURE.md). Open directly into Pooja Kiranam. An internal store key does not require a shop picker.
- For partner onboarding, discovery or platform operations use the [platform plan](../../platform/PLAN.md) and [platform design](../../platform/ARCHITECTURE.md). Keep old Pooja links and orders working.
- For any change affecting quantities, availability, quotes, checkout, settlement or pickup, consult the [order contract](../../ORDER-FLOW.md) and select matching failure cases.

## Implement and verify

1. For a continuation request, start at the earliest incomplete dependency of the requested milestone. Preserve functioning code. Keep new decisions distinct from founder requirements.
2. Deliver a usable path through screens, API, database and tests. Keep example prices, simulated providers and live integrations distinguishable. Never expose credentials or copy customer uploads into fixtures.
3. Compute money and identity server-side. Scope every operation by shop and actor. An order number, mobile number or public shop code cannot authorize collection. Validate both payment and pickup proof.
4. For a changed flow, verify the shopper and merchant views in separate sessions. Include stale data, failed authorization or retry behavior appropriate to the change. Verify persistence after refresh. Run available type, unit, integration and browser checks relevant to the change.
5. Record completed milestone IDs, files changed, actual commands and outcomes, service mode, unresolved risks and next step in docs/HANDOFF.md. Leave unfinished tests visible. Update the owning document if the design changed.

For documentation-only work, check links, diagrams and cross-document consistency. A plan or mockup alone is never evidence that checkout works.
