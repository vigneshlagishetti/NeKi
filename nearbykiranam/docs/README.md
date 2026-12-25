# NearbyKiranam · NeKi

**Tap. Pack. Pick.** Order groceries from Pooja Kiranam on your phone. Collect the packed bag on your way home.

This is an independent product. The first release serves one shop. The long-term platform lets each partner shop run its own storefront, control its prices and keep its relationship with regular customers.

## Start here

The local POC is implemented. From the project root, run `npm ci` on a clean checkout and `npm run dev`. Open [the storefront](http://127.0.0.1:3177/) or [the merchant dashboard](http://127.0.0.1:3177/merchant). Use fictional customer details. See [the run guide](HANDOFF.md) for service limitations and tests.

Open the parent nearbykiranam folder containing package.json as the workspace. The [handoff](HANDOFF.md) records what actually runs and the next task. The diagrams and checklists describe planned work.

| What you need | Read |
|---|---|
| Founder’s idea, decisions and success measures | [Product brief](PRODUCT.md) |
| Build the Pooja Kiranam pilot | [POC scope and checklist](poc/PLAN.md) · [POC architecture](poc/ARCHITECTURE.md) |
| Follow a bag from cart to collection | [Shared business rules and test cases](ORDER-FLOW.md) |
| Expand to partner shops | [Full platform plan](platform/PLAN.md) · [Full architecture](platform/ARCHITECTURE.md) |
| Resume in another coding assistant | [Agent entry point](AGENTS.md) · [Portable skill](skills/nearbykiranam/SKILL.md) |

## Prompt to paste into Antigravity or another coding assistant

> Open docs/AGENTS.md, docs/HANDOFF.md and docs/skills/nearbykiranam/SKILL.md in this workspace. Follow the linked POC documents. Inspect the actual files and resume the first unfinished milestone. Implement working code, run the relevant checks and record evidence in docs/HANDOFF.md. Continue through the POC while possible. Keep Pooja Kiranam as the direct entry. Never treat demo payments or OTPs as live. Preserve existing work and leave a precise next step if interrupted.

For platform work, replace “POC” with the specific platform milestone after the pilot. The skill is readable as plain Markdown even if the editor does not automatically discover it.

## Moving between machines

Copy the project including the lockfile and the entire docs folder. Omit installed dependencies, secrets, real customer data and build output. Restore packages with `npm ci` once a compatible Node environment is available. This restores dependencies only. Consult the handoff for available run commands.
