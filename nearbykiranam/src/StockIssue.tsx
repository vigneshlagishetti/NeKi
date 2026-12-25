import { useState } from "react";
import { PackageX } from "lucide-react";
import {
  amount,
  bill,
  cost,
  Line,
  loose,
  money,
  Order,
  unavailableIds,
} from "./model";
import { merchant, Photo, Pop, QuickAddProduct, useApp } from "./shared";

function PriceChange({ order, lines }: { order: Order; lines: Line[] }) {
  const total = bill(lines);
  const difference = total - order.total;
  const prepaid = order.method === "Demo prepaid";
  return (
    <div className="revision-price">
      <div className="row between">
        <span>New total</span>
        <b>
          {difference !== 0 && <s>{money(order.total)}</s>} {money(total)}
        </b>
      </div>
      <small>
        {difference === 0
          ? "No change in price"
          : prepaid
            ? (difference < 0
                ? "Demo refund on approval · "
                : "Demo charge on approval · ") + money(Math.abs(difference))
            : money(Math.abs(difference)) +
              (difference < 0 ? " less at pickup" : " more at pickup")}
      </small>
    </div>
  );
}

export function StockIssue({
  order,
  item,
  baseLines,
  close,
  stage,
  submit,
  cancel,
}: {
  order: Order;
  item: Line;
  baseLines?: Line[];
  close: () => void;
  stage?: (lines: Line[], note?: string) => void;
  submit: (lines: Line[], note?: string) => void;
  cancel: () => void;
}) {
  const { state } = useApp();
  const working = baseLines || order.lines;
  const rest = working.filter((l) => l.id !== item.id);
  const [replace, setReplace] = useState(!rest.length);
  const [choice, setChoice] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const available = state.products
    .filter(
      (p) =>
        p.active &&
        p.stock > (p.reserved || 0) &&
        !working.some((l) => l.id === p.id) &&
        !order.lines.some((l) => l.id === p.id),
    )
    .sort((a, b) => Number(b.cat === item.cat) - Number(a.cat === item.cat));
  const product = available.find((p) => String(p.id) === choice);
  const qty = Number(quantity);
  const limit = product
    ? Math.min(
        product.stock - (product.reserved || 0),
        loose(product) ? 100000 : 999,
      )
    : 0;
  const lines = replace
    ? product &&
      Number.isSafeInteger(qty) &&
      qty > 0 &&
      qty <= limit &&
      cost(product, qty) > 0
      ? [...rest, { ...product, qty, packed: false }]
      : []
    : rest;
  return (
    <Pop title="Out of stock" close={close}>
      <div className="stack stock-issue">
        <div className="row">
          <Photo p={item} />
          <div className="grow">
            <b>{item.name}</b>
            <small>
              #{order.id} · {amount(item, item.qty)}
            </small>
          </div>
          <b>{money(cost(item, item.qty))}</b>
        </div>
        {rest.length > 0 ? (
          <div
            className="order-filters"
            role="group"
            aria-label="Choose a solution"
          >
            <button aria-pressed={!replace} onClick={() => setReplace(false)}>
              Remove item
            </button>
            <button aria-pressed={replace} onClick={() => setReplace(true)}>
              Replace item
            </button>
          </div>
        ) : (
          <p>This is the only item. Offer a replacement or cancel the order.</p>
        )}
        {replace && (
          <>
            {available.length ? (
              <>
                <label>
                  Replacement
                  <select
                    aria-label="Replacement"
                    value={choice}
                    onChange={(e) => {
                      const value = e.target.value;
                      const next = available.find((p) => String(p.id) === value);
                      setChoice(value);
                      setQuantity(
                        next && loose(next)
                          ? String(loose(item) ? item.qty : 500)
                          : "1",
                      );
                    }}
                  >
                    <option value="">Choose an available product</option>
                    {available.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {money(p.price)} / {p.unit}
                      </option>
                    ))}
                  </select>
                </label>
                {product && (
                  <label>
                    {loose(product) ? "Weight in grams" : "Quantity"}
                    <input
                      type="number"
                      min="1"
                      step="1"
                      max={limit}
                      value={quantity}
                      onChange={(e) => setQuantity(e.target.value)}
                    />
                    <small>
                      {amount(product, limit)} available{" "}
                      {lines.length
                        ? "· " + money(cost(product, qty))
                        : "· Check the quantity"}
                    </small>
                  </label>
                )}
              </>
            ) : (
              <p>No other products are listed yet.</p>
            )}
            <QuickAddProduct
              onAdded={(added) => {
                setChoice(String(added.id));
                setQuantity(
                  loose(added) ? String(Math.min(added.stock, 500)) : "1",
                );
              }}
            />
          </>
        )}
        <label>
          Note to shopper (optional)
          <input
            maxLength={140}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Only Aashirvaad available today"
          />
        </label>
        {lines.length > 0 && <PriceChange order={order} lines={lines} />}
        <small>
          Only this order will change, after the customer approves. Update
          Inventory separately if the shelf is empty.
        </small>
        {stage && rest.length > 0 && (
          <button
            type="button"
            className="outline"
            disabled={!lines.length}
            onClick={() => stage(lines, note.trim() || undefined)}
          >
            Mark out of stock &amp; continue packing
          </button>
        )}
        <button
          className="primary"
          disabled={!lines.length}
          onClick={() => submit(lines, note.trim() || undefined)}
        >
          Send for customer approval
        </button>
        {!rest.length && (
          <button className="cancel-link" onClick={cancel}>
            Cancel order
          </button>
        )}
      </div>
    </Pop>
  );
}

export function ReviewChange({
  order,
  lines,
  resolve,
}: {
  order: Order;
  lines: Line[];
  resolve: (approve: boolean) => void;
}) {
  const answer = order.by === (merchant ? "Shopper" : "Store");
  const missingIds = unavailableIds(order);
  const missingList = order.lines.filter((l) => missingIds.includes(l.id));
  const changes = lines.filter(
    (l) => !order.lines.some((old) => old.id === l.id && old.qty === l.qty),
  );
  const removed = order.lines.filter(
    (l) => !lines.some((next) => next.id === l.id),
  );
  return (
    <aside className="stack review-change">
      <div>
        <b>
          {missingList.length ? (
            <>
              <PackageX size={18} />{" "}
              {missingList.length === 1
                ? `${missingList[0].name} is out of stock`
                : `${missingList.length} items are out of stock`}
            </>
          ) : (
            order.by + " proposed a change"
          )}
        </b>
        <small>
          {answer
            ? "Review the changes before approving."
            : merchant
              ? "Waiting for the customer’s approval."
              : "Waiting for the shop’s approval."}
        </small>
        {order.proposalNote && (
          <div className="proposal-note">
            <b>Message from shop:</b> {order.proposalNote}
          </div>
        )}
      </div>
      {removed.map((l) => (
        <div key={l.id}>
          Remove <b>{l.name}</b> · {amount(l, l.qty)}
        </div>
      ))}
      {changes.map((l) => {
        const original = order.lines.find((old) => old.id === l.id);
        return (
          <div className="row" key={l.id}>
            <Photo p={l} />
            <div className="grow">
              {original
                ? "Update"
                : missingList.length > 0
                  ? "Replace with"
                  : "Add"}{" "}
              <b>{l.name}</b>
              <small>
                {original && amount(l, original.qty) + " → "}
                {amount(l, l.qty)} · {money(cost(l, l.qty))}
              </small>
            </div>
          </div>
        );
      })}
      <PriceChange order={order} lines={lines} />
      <div className="row">
        {answer && (
          <button className="primary grow" onClick={() => resolve(true)}>
            Approve changes
          </button>
        )}
        <button onClick={() => resolve(false)}>
          {answer ? "Decline" : "Withdraw request"}
        </button>
      </div>
    </aside>
  );
}
