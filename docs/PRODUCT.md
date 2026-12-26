# NearbyKiranam · Product brief

**NeKi** is the short name. **Pooja Kiranam** is the founder’s general store and first pilot. **Tap. Pack. Pick.** is the proposed tagline.

## The idea

A customer can send a shopping list before leaving work. The shopkeeper confirms the bill, packs the groceries and marks the bag ready. The customer pays online or at collection, proves they have the pickup pass and leaves without waiting for someone to find each item.

The shopkeeper wants to keep regular customers who are switching to online shopping. The business question is whether advance orders increase repeat purchases and profit enough to justify packing time, payment fees and uncollected bags.

## A typical order

1. A shopper opens the Pooja Kiranam link. They search for “panchadara”, choose ₹30 of loose sugar and add a milk packet.
2. They type a shopping list or attach a photo. NeKi extracts photo text into an editable list and checks product names against that shop's catalogue and live stock. Staff review unmatched lines, prepare the quote, and the shopper approves quantities, substitutions and the total.
3. The shopper confirms a pickup window and payment method. Staff mark the bag ready after packing every item. The shopper can follow the order from a floating tracker and see each event in their account.
4. A family member receives an optional one-use pass. Staff scan it, verify payment, retrieve the correct bag and record collection. The original pass can no longer be used.

## Decisions to preserve

| Decision | Pilot | Later |
|---|---|---|
| Shop entry | Direct Pooja storefront, guest browsing | Shop code, QR, search, saved Home Store and optional nearby discovery |
| Fulfilment | Customer pickup only | Expand across stores first. Delivery is optional future research |
| Payment | Prepaid or cash/UPI at collection | Approved Khata accounts may pay later under separate credit terms |
| Lists | Local English/Telugu photo OCR, text editing and catalogue/stock matching; staff review uncertain lines | Better semantic suggestions, more languages and voice lists with customer confirmation |
| Operations | Shopper and shopkeeper views | Add store staff roles and platform administration |
| Identity | Original NeKi experience | Independent merchant storefronts within NeKi |

“Postpaid” in the pilot means settling at the counter before handover. A running credit balance introduces separate financial and operational risks and belongs to the later phase.

## Design direction

Build for one-handed use on an inexpensive phone and for busy staff with wet or occupied hands. Lead with the store name, open status, realistic pickup time and search. Show price, quantity and unit together. Keep a visible basket total. Use large controls, accessible text labels, keyboard navigation and status text alongside colour. Offer PIN entry if scanning fails. Keep staff views readable on tablets and desktop.

Suggested visual direction is emerald green, mango orange accents, warm white, Outfit headings and Manrope body text. Check colour contrast. Use original or licensed product images. Avoid generic stock claims, artificial countdowns and unverified discounts.

## Pilot scorecard

For a proposed 30-day trial, compare with similar trading days before the trial. Track daily placed and collected orders separately. Measure repeat buyers among customers who have had enough time to return. Record packing minutes, arrival-to-handover time, accuracy, stock-outs and missed pickups.

Proposed targets for discussion are 100 first customers, 15–20 orders per day by day 30, at least 30% returning customers, packing under 15 minutes, handover under one minute, at least 98% accurate bags and fewer than 5% uncollected. These are hypotheses.

Estimate contribution per collected order as collected sales less refunds, item costs, packing labour, packaging, fees and shop-funded discounts, counting each deduction once. Include no-show wastage in the period total. Compare overall shop profit and walk-in wait times to the baseline. Do not count a regular customer's switch from counter shopping as entirely new revenue.

[POC delivery plan](poc/PLAN.md) · [Expansion plan](platform/PLAN.md)
