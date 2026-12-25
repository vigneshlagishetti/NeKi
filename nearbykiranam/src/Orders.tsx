import { useState } from "react";
import { Check, ScanLine, Share2, CircleX } from "lucide-react";
import { OrderSteps, updatesFor } from "./Tracking";
import { StockIssue, ReviewChange } from "./StockIssue";
import { downloadOrderReceiptPdf } from "./receiptPdf";
import {
  useApp,
  merchant,
  Photo,
  Pop,
  QR,
  Scanner,
  EditItems,
  payload,
} from "./shared";
import {
  Order,
  Line,
  money,
  amount,
  cost,
  terminal,
  unchangedLine,
  unavailableIds,
  time,
  bill,
} from "./model";
export function Items({
  lines,
  pack,
  issue,
  order,
  stagedMissing,
}: {
  lines: Line[];
  pack?: (id: number) => void;
  issue?: (id: number) => void;
  order?: Order;
  stagedMissing?: number[];
}) {
  return (
    <div>
      {lines.map((l) => (
        <div className="item row" key={l.id}>
          <Photo p={l} />
          <div className="grow">
            {l.name}
            <small>{amount(l, l.qty)}</small>
          </div>
          <b>{money(cost(l, l.qty))}</b>
          {stagedMissing?.includes(l.id) ? (
            <span className="on-hold">Out of stock (draft)</span>
          ) : order && !unchangedLine(order, l) ? (
            <span className="on-hold">
              {unavailableIds(order).includes(l.id) ? "Out of stock" : "In review"}
            </span>
          ) : pack ? (
            <div className="pack-actions">
              <button
                className={l.packed ? "primary" : "outline"}
                aria-label={l.packed ? "Unpack " + l.name : undefined}
                onClick={() => pack(l.id)}
              >
                {l.packed ? <Check /> : "Pack"}
              </button>
              {!l.packed && issue && (
                <button className="stock-link" onClick={() => issue(l.id)}>
                  Out of stock
                </button>
              )}
            </div>
          ) : (
            l.packed && <Check color="seagreen" />
          )}
        </div>
      ))}
    </div>
  );
}
export function Requests({
  review,
  manageInventory,
}: {
  review?: (id: string) => void;
  manageInventory?: () => void;
}) {
  const { state, act, ask } = useApp();
  const [edit, E] = useState("");
  return (
    <>
      {state.requests.map((r) => (
        <div className="card stack" key={r.id}>
          <b>
            {merchant
              ? r.user.name + " · " + r.user.phone
              : r.quote
                ? "Your list is priced"
                : "Waiting for shop review"}
          </b>
          <span>{r.note}</span>
          {r.photo && (
            <a href={"/api/photo/" + r.id} target="_blank" rel="noreferrer">
              <img
                className="listphoto"
                src={"/api/photo/" + r.id}
                alt="Open grocery list"
              />
            </a>
          )}
          {r.quote && (
            <>
              {merchant && (
                <small className="stock-available">
                  Quoted · Stock held temporarily until customer approves
                </small>
              )}
              <Items lines={r.quote} />
            </>
          )}
          {merchant ? (
            <button className="outline" onClick={() => E(r.id)}>
              {r.quote ? "Update quote" : "Prepare quote"}
            </button>
          ) : (
            r.quote && (
              <button className="primary" onClick={() => review?.(r.id)}>
                Review basket · {money(bill(r.quote))}
              </button>
            )
          )}
          {edit === r.id && (
            <Pop title="Price this list" close={() => E("")}>
              <EditItems
                initial={r.quote || []}
                requestId={r.id}
                allocated={r.allocated}
                note={r.note}
                manageInventory={() => {
                  E("");
                  manageInventory?.();
                }}
                send={(l) =>
                  act(
                    {
                      op: "quote",
                      request: r.id,
                      rev: r.version,
                      lines: payload(l),
                    },
                    () => E(""),
                  )
                }
              />
            </Pop>
          )}
          <button
            onClick={() => {
              ask(
                r.quote && !merchant ? "Decline this quote?" : "Close this request?",
                r.quote
                  ? "Any temporarily held stock will return to store inventory immediately."
                  : "The shopping list will leave both queues.",
                r.quote && !merchant ? "Decline quote" : "Close request",
                () => act({ op: "dismiss", request: r.id, rev: r.version }),
              );
            }}
          >
            {r.quote && !merchant
              ? "Decline quote & release hold"
              : r.quote
                ? "Release hold & close"
                : "Close request"}
          </button>
        </div>
      ))}
    </>
  );
}
function VerifyPickup({ o }: { o: Order }) {
  const { act, notice } = useApp();
  const [scanning, setScanning] = useState(false);
  const [verified, setVerified] = useState(false);
  const [proof, setProof] = useState("");
  const [receipt, setReceipt] = useState("");
  const order = { id: o.id, version: o.version };
  function verify(value: string) {
    setScanning(false);
    setProof("");
    act({ ...order, op: "verify", proof: value }, () => {
      setProof(value);
      setVerified(true);
    });
  }
  return (
    <aside className="stack">
      <strong>Pickup verification · #{o.id}</strong>
      {verified ? (
        <>
          <b role="status">✓ Code verified for #{o.id}</b>
          {o.paid ? (
            <span>Paid · {money(o.paid)}</span>
          ) : (
            <label>
              Collect {money(o.total)} before handover
              <select
                value={receipt}
                onChange={(e) => setReceipt(e.target.value)}
              >
                <option value="">Confirm payment received</option>
                <option value="Cash">Cash received</option>
                <option value="UPI">UPI payment verified</option>
              </select>
            </label>
          )}
          <button
            className="primary"
            disabled={!o.paid && !receipt}
            onClick={() =>
              act({ ...order, op: "collect", proof, receipt }, () =>
                notice("Pickup confirmed · Hand over #" + o.id),
              )
            }
          >
            Complete pickup
          </button>
          <button
            onClick={() => {
              setProof("");
              setVerified(false);
              setReceipt("");
            }}
          >
            Reset verification
          </button>
        </>
      ) : (
        <>
          <button className="outline" onClick={() => setScanning(!scanning)}>
            <ScanLine /> {scanning ? "Stop scanner" : "Scan pickup QR"}
          </button>
          {scanning && <Scanner read={verify} />}
          <form
            className="stack"
            onSubmit={(e) => {
              e.preventDefault();
              verify(proof);
            }}
          >
            <label>
              Or enter the customer's 6-digit PIN
              <input
                placeholder="Pickup PIN"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={proof}
                onChange={(e) => setProof(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <button className="primary" disabled={!/^\d{6}$/.test(proof)}>
              Verify PIN
            </button>
          </form>
        </>
      )}
    </aside>
  );
}

function CancelOrder({
  o,
  initialReason,
  close,
  submit,
}: {
  o: Order;
  initialReason: string;
  close: () => void;
  submit: (reason: string) => void;
}) {
  const reasons = merchant
    ? ["Out of stock", "Shop closing early", "Customer requested cancellation"]
    : ["Ordered by mistake", "Can't collect in time", "Need to change items"];
  const [reason, setReason] = useState(initialReason);
  return (
    <Pop title={"Cancel #" + o.id + "?"} close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (reason.trim()) submit(reason.trim());
        }}
      >
        <p>
          {o.paid
            ? "A refund of " + money(o.paid) + " will be simulated."
            : "There will be no charge."}{" "}
          The pickup code will stop working.
        </p>
        <div className="reason-chips">
          {reasons.map((r) => (
            <button
              type="button"
              key={r}
              aria-pressed={r === reason}
              onClick={() => setReason(r)}
            >
              {r}
            </button>
          ))}
        </div>
        <label>
          Reason for cancellation
          <textarea
            required
            rows={2}
            placeholder="Select a reason or write your own"
            value={reason}
            maxLength={90}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        <button className="primary destructive" disabled={!reason.trim()}>
          Confirm cancellation
        </button>
        <button type="button" onClick={close}>
          Keep order
        </button>
      </form>
    </Pop>
  );
}
export function Ticket({
  o,
  reorder,
  onCancelled,
}: {
  o: Order;
  reorder?: (ls: Line[]) => void;
  onCancelled?: () => void;
}) {
  const { act, notice, ask, state } = useApp();
  const [cancelReason, setCancelReason] = useState<string>();
  const [issueId, setIssueId] = useState<number>();
  const [staged, setStaged] = useState<{
    missing: number[];
    lines: Line[];
    notes: string[];
  }>();
  const item = o.lines.find((l) => l.id === issueId && !l.packed);
  const failed = o.status === "Cancelled" || o.status === "No-show";
  const [expanded, expand] = useState(false);
  const [edit, E] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const done = terminal(o),
    ready = o.status === "Ready",
    packing = ["Accepted", "Packing"].includes(o.status);
  const canIssue = merchant && packing && (!o.proposal || o.by === "Store");
  const send = (op: string, data = {}, after?: () => void) =>
    act({ op, id: o.id, version: o.version, ...data }, after);
  const count = o.lines.filter((l) => l.packed).length;
  return (
    <article className="card stack ticket" data-status={o.status}>
      <div className="row between">
        <h3>#{o.id}</h3>
        <span className="pill">{o.status}</span>
      </div>
      {merchant && (
        <b>
          {o.user.name} · {o.user.phone}
        </b>
      )}
      <small>
        {done
          ? "Ordered " + time(o.created)
          : "Pickup " + time(o.slot) + " · " + o.bag}{" "}
        {merchant &&
          !done &&
          (o.atStore
            ? " · Customer at counter"
            : o.arrival
              ? " · On the way"
              : "")}
      </small>
      {o.proposal && (
        <ReviewChange
          order={o}
          lines={o.proposal}
          resolve={(approve) =>
            send("resolve", { approve, total: bill(o.proposal!) })
          }
        />
      )}
      {failed && (
        <div className="cancel-info">
          <CircleX />
          <div>
            <b>
              {o.status === "Cancelled"
                ? "Cancellation reason"
                : "Missed pickup"}
            </b>
            <p>{o.reason}</p>
            <small>
              {o.method === "Demo prepaid"
                ? "Demo refund · " + money(o.total)
                : "No payment taken"}
            </small>
          </div>
        </div>
      )}
      {done && !merchant && (
        <button
          className="summary-line"
          aria-expanded={expanded}
          onClick={() => expand(!expanded)}
        >
          <Photo p={o.lines[0]} />
          <span className="grow">
            <b>
              {o.lines[0].name}
              {o.lines.length > 1 ? " + " + (o.lines.length - 1) + " more" : ""}
            </b>
            <small>{expanded ? "Hide details" : "View details"}</small>
          </span>
          <strong>{money(o.total)}</strong>
        </button>
      )}
      {(!done || merchant || expanded) && (
        <>
          {!merchant && (!done || o.status === "Collected") && (
            <OrderSteps order={o} />
          )}
          {!merchant &&
            !done &&
            (Date.now() >= o.slot + 7200000 ? (
              <aside>Pickup code expired. Please contact the shop.</aside>
            ) : o.pass && o.pin ? (
              <div className="pass pickup-pass">
                <QR value={o.pass} />
                <div className="pickup-pass-meta stack">
                  <strong>Pickup pass · #{o.id}</strong>
                  <small>Pickup PIN</small>
                  <h2>{o.pin}</h2>
                  <b>
                    {ready
                      ? "Ready for pickup"
                      : "Wait for the shop to mark your bag ready."}
                  </b>
                  <small>
                    Show this QR or PIN at the counter by{" "}
                    {time(o.slot + 7200000)}.
                  </small>
                </div>
              </div>
            ) : (
              <aside>Pickup pass unavailable. Refresh to try again.</aside>
            ))}
          {!done && (
            <>
              <progress value={count} max={o.lines.length} />
              <small>
                {count} of {o.lines.length} items packed
              </small>
            </>
          )}
          {merchant && staged && staged.missing.length > 0 && !o.proposal && (
            <aside className="stack review-change">
              <b>
                Draft stock issues ({staged.missing.length}) ·{" "}
                {o.lines
                  .filter((l) => staged.missing.includes(l.id))
                  .map((l) => l.name)
                  .join(", ")}
              </b>
              <small>
                New total {money(bill(staged.lines))} (held locally until you
                send for customer approval)
              </small>
              <div className="row">
                <button
                  type="button"
                  className="primary grow"
                  onClick={() =>
                    send(
                      "propose",
                      {
                        unavailables: staged.missing,
                        lines: payload(staged.lines),
                        ...(staged.notes.length
                          ? { note: staged.notes.join(" · ").slice(0, 140) }
                          : {}),
                      },
                      () => setStaged(undefined),
                    )
                  }
                >
                  Send all for approval
                </button>
                <button type="button" onClick={() => setStaged(undefined)}>
                  Clear
                </button>
              </div>
            </aside>
          )}
          <Items
            lines={o.lines}
            order={o}
            stagedMissing={staged?.missing}
            issue={canIssue ? setIssueId : undefined}
            pack={
              merchant && packing && (!o.proposal || state.packDuringReview)
                ? (id) => send("pack", { product: id })
                : undefined
            }
          />
          <div className="row between">
            <b>
              {failed
                ? "Original total"
                : o.method + " · " + (o.paid ? "Paid" : "Due")}
            </b>
            <strong>{money(o.total)}</strong>
          </div>
        </>
      )}
      {canIssue && item && (
        <StockIssue
          key={item.id}
          order={o}
          item={item}
          baseLines={staged?.lines || (o.by === "Store" ? o.proposal : undefined)}
          close={() => setIssueId(undefined)}
          cancel={() => {
            setIssueId(undefined);
            setCancelReason("Out of stock");
          }}
          stage={
            !o.proposal
              ? (lines, note) => {
                  setStaged((prev) => ({
                    missing: [...(prev?.missing || []), item.id],
                    lines,
                    notes: note ? [...(prev?.notes || []), note] : prev?.notes || [],
                  }));
                  setIssueId(undefined);
                }
              : undefined
          }
          submit={(lines, note) => {
            const missingAll = staged
              ? [...staged.missing, item.id]
              : [item.id];
            const notesAll = [
              ...(staged?.notes || []),
              ...(note ? [note] : []),
            ]
              .join(" · ")
              .slice(0, 140);
            send(
              "propose",
              {
                unavailables: missingAll,
                lines: payload(lines),
                ...(notesAll ? { note: notesAll } : {}),
              },
              () => {
                setStaged(undefined);
                setIssueId(undefined);
              },
            );
          }}
        />
      )}
      {!merchant && !done ? (
        <div className="ticket-actions">
          {!ready && !o.proposal && (
            <button className="outline" onClick={() => E(true)}>
              Add forgotten items
            </button>
          )}
          <button
            className="outline"
            disabled={o.atStore}
            onClick={() => send(o.arrival ? "arrived" : "arrival")}
          >
            {o.atStore
              ? "Shop notified · At the counter"
              : o.arrival
                ? "I've arrived"
                : "I'm on my way"}
          </button>
        </div>
      ) : (
        !done &&
        !ready &&
        !o.proposal && (
          <button className="outline" onClick={() => E(true)}>
            Suggest a replacement
          </button>
        )
      )}
      {edit && (
        <Pop
          title={merchant ? "Update the bag" : "Add items"}
          close={() => E(false)}
        >
          <EditItems
            initial={o.lines}
            locked={!merchant}
            forOrder={merchant}
            withNote={merchant}
            send={(l, note) =>
              send(
                "propose",
                { lines: payload(l), ...(note ? { note } : {}) },
                () => E(false),
              )
            }
          />
        </Pop>
      )}
      {merchant && o.status === "Submitted" && (
        <button className="primary" onClick={() => send("accept")}>
          Accept order
        </button>
      )}
      {merchant && packing && count === o.lines.length && !o.proposal && (
        <button className="primary" onClick={() => send("ready")}>
          Mark ready
        </button>
      )}
      {ready &&
        (merchant ? (
          <>
            <VerifyPickup key={o.version} o={o} />
            {Date.now() > o.slot + 1800000 && (
              <button
                onClick={() =>
                  ask(
                    "Mark pickup missed?",
                    "This closes #" +
                      o.id +
                      " and releases the reserved items.",
                    "Mark missed",
                    () => send("missed", { reason: "Missed pickup" }),
                  )
                }
              >
                Mark no-show
              </button>
            )}
          </>
        ) : (
          <div className="pass">
            {o.family ? (
              <>
                <button
                  className="outline"
                  onClick={async () => {
                    const url = location.origin + "/#pass=" + o.family;
                    try {
                      if (navigator.share)
                        await navigator.share({
                          text: "Collect NeKi order " + o.id,
                          url,
                        });
                      else {
                        await navigator.clipboard.writeText(url);
                        notice("Family pass link copied");
                      }
                    } catch {
                      notice("Sharing cancelled");
                    }
                  }}
                >
                  <Share2 /> Share family pass
                </button>
                <button onClick={() => send("share", { revoke: true })}>
                  Revoke pass
                </button>
              </>
            ) : (
              <button onClick={() => send("share")}>Create family pass</button>
            )}
          </div>
        ))}
      {!done && (merchant || o.status === "Submitted") && (
        <>
          <button className="cancel-link" onClick={() => setCancelReason("")}>
            Cancel order
          </button>
          {cancelReason !== undefined && (
            <CancelOrder
              o={o}
              initialReason={cancelReason}
              close={() => setCancelReason(undefined)}
              submit={(reason) =>
                send("cancel", { reason }, () => {
                  setCancelReason(undefined);
                  onCancelled?.();
                })
              }
            />
          )}
        </>
      )}
      {done && (!merchant || o.status === "Collected") && (
        <div className="ticket-actions">
          {done && !merchant && (
            <button className="outline" onClick={() => reorder?.(o.lines)}>
              Order again
            </button>
          )}
          {o.status === "Collected" && (
            <button
              className="outline"
              disabled={receiptBusy}
              onClick={async () => {
                setReceiptBusy(true);
                try {
                  await downloadOrderReceiptPdf({
                    order: o,
                    store: state.store,
                    settings: state.settings,
                  });
                  notice("PDF receipt downloaded");
                } catch {
                  notice("Could not generate PDF receipt", true);
                } finally {
                  setReceiptBusy(false);
                }
              }}
            >
              {receiptBusy ? "Preparing PDF..." : "Download receipt (PDF)"}
            </button>
          )}
        </div>
      )}
      <details>
        <summary>Order history</summary>
        {updatesFor(o)
          .reverse()
          .map((h) => (
            <small key={h.key}>
              {h.at ? time(h.at) + " · " : ""}
              {h.message}
            </small>
          ))}
      </details>
    </article>
  );
}
