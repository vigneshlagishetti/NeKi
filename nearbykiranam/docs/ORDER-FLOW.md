# Order rules and acceptance scenarios

Shared by the [pilot](poc/PLAN.md) and [platform](platform/PLAN.md). Confirm slot lengths, hold periods, weight increments, cancellation and refund terms with the owner before trading.

## Fulfilment state

```mermaid
stateDiagram-v2
  [*] --> Submitted
  Submitted --> Accepted: Merchant accepts
  Submitted --> Cancelled: Declined or cancelled
  Accepted --> Packing
  Accepted --> Cancelled
  Packing --> Packing: Pick or revise
  Packing --> Ready: Confirm packed bag
  Packing --> Cancelled
  Ready --> Collected: Valid proof and settled bill
  Ready --> NoShow: Window and grace elapsed
  Ready --> Cancelled: Staff returns bag
  Collected --> [*]
  Cancelled --> [*]
  NoShow --> [*]
```

### Quote and checkout

1. Each order has one customer, shop and window. Guests can browse. Verify identity before checkout or sending a private list to staff. A public shop code or phone number never grants collection rights.
2. A typed or photo list becomes a staff-prepared quote. Extract photo text into an editable request and match it against the selected shop's catalogue and available stock. Keep unmatched or unclear items out of the suggested quote until staff resolve them. Show the full cart and require approval of the current revision.
3. Store money in integer paise, packs in pieces and loose goods in grams. At ₹48/kg, ₹30 buys 625 g at 1 g precision. With 10 g steps, round down to 620 g and show ₹29.76. Round line costs half-up to paise. Reject quantities below minimum.
4. Atomically validate hours, quote version, slot and stock. Reserve in consistent SKU order with conditional updates. Roll back the whole basket if one line fails. Available equals on-hand less reserved. Walk-in adjustments must respect reservations or flag a discrepancy.
5. Submit counter orders immediately. For prepaid create a durable checkout ID and time-limited hold. Submit only after verified capture. Expire unpaid holds and free stock and slot once. Late captures go to refund review without reviving expired reservations.

### Packing and revisions

Staff accept, pack all items and mark ready. Prevent over-packing. Show progress from saved quantities. “On my way” changes arrival information only.

Before Ready, allow additions and substitutions through a versioned proposal. Show old and new lines and the price difference. Reserve extras provisionally. Reject stale approvals. On acceptance swap reservations atomically and reset affected packed lines. On refusal or expiry release extras and retain the last approved basket. For unavailable originals offer removal or cancellation.

Adjust counter dues or require verified supplemental payment for prepaid increases. Record decreases as refunds due. Block Ready until all approved lines are packed, changes resolved and prepaid increases collected. Send a ready alert after commit.

### Money and pickup

Track pending, failed, captured, refund pending, partially refunded and refunded entries independently from fulfilment. Calculate dues from the approved bill and verified ledger. Check signature, account, amount, currency, order and payment references. Deduplicate provider events. A browser redirect or screenshot cannot mark a payment complete.

Issue the time-limited QR and six-digit PIN when the order is submitted. Keep both stable through packing. Staff can verify only after Ready. Check the proof again at completion, restrict guesses and tie the PIN to the selected order. Shared family passes are revocable and expose no history or contact details. Record actual cash or confirmed counter UPI before releasing the bag. Clear every pass on collection, cancellation or no-show.

Lock the order on completion. Recheck proof, shop, version, Ready state and settlement. Commit collection, consume all related proofs, decrement both on-hand and reserved quantities, and log staff identity once. Hand over only on confirmed success. After connection loss fetch the committed state before retrying.

Allow self-cancellation before acceptance and staff-managed cancellation later. After the pickup grace period staff may declare a no-show. Invalidate passes, release reservations and slot, inspect returned goods and quarantine spoiled stock. Start required refunds once and expose unresolved balances.

## Acceptance tests to implement

Use two browser sessions and database assertions. These are specifications, not executed results.

| ID | Exercise | Expected result |
|---|---|---|
| T01 | Buy two of five milk packs at pickup | On-hand/reserved moves 5/0 → 5/2 → 3/0. One receipt |
| T02 | Two shoppers race for the last packet or slot | One winner. No partial holds for the loser |
| T03 | Retry after checkout timeout | One reference, reservation and payment attempt |
| T04 | Staff changes rate after add to cart | Shopper explicitly accepts new total |
| T05 | Submit list then approve stale quote | Rejected. Photo private to authorized participants |
| T06 | Duplicate callback, wrong amount or late capture | No duplicate charge credited. Reject mismatch and reconcile late funds |
| T07 | Decline replacement then approve removal | No unwanted item. Revised balance and refund visible |
| T08 | Invalid, revoked, expired and simultaneous owner/family scans | Invalid attempts fail. Only one valid collection succeeds |
| T09 | Scan unpaid counter bag | Show dues. Block handover until receipt |
| T10 | Disconnect stream and restart while packing | Correct progress and history after reconnect |
| T11 | Decline, cancel or mark no-show | Stock and capacity reconciled once. Refund and proof status traceable |
| T12 | Change owner or store ID | No access to another order, attachment, stream or pickup |
| T13 | Search పంచదార and panchadara, buy ₹30 at ₹48/kg | Same SKU. Correct quantity and rounded total |
| T14 | Reorder a discontinued item | Show availability issue and require new review |
| T15 | Prepaid order with add-on | Verified payments cover final bill. No second counter charge |
