import { Fragment, useState } from "react";
import { Check, MessageCircle, ScanLine, Share2, CircleX } from "lucide-react";
import { OrderSteps, updatesFor } from "./Tracking";
import { StockIssue, ReviewChange } from "./StockIssue";
import { ListAvailability } from "./ListAvailability";
import { readShoppingListPhoto } from "./ocr";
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
  ListRequest,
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
              {unavailableIds(order).includes(l.id)
                ? "Out of stock"
                : "In review"}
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
  const { state, act, ask, notice } = useApp();
  const [edit, E] = useState("");
  const [photoScans, setPhotoScans] = useState<
    Record<string, { busy: boolean; progress: number; error?: boolean }>
  >({});
  async function scanPhoto(request: ListRequest) {
    setPhotoScans((current) => ({
      ...current,
      [request.id]: { busy: true, progress: 0 },
    }));
    try {
      const response = await fetch("/api/photo/" + request.id);
      if (!response.ok) throw new Error("Photo could not be opened");
      const blob = await response.blob();
      const file = new File([blob], "shopping-list-photo", {
        type: blob.type || "image/jpeg",
      });
      const text = (await readShoppingListPhoto(file, ({ progress }) =>
        setPhotoScans((current) => ({
          ...current,
          [request.id]: { busy: true, progress },
        })),
      ))
        .replace(/\r/g, "")
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .join("\n")
        .slice(0, 5000);
      if (!text) throw new Error("No readable text found");
      let saved = false;
      await act(
        {
          op: "list_text",
          request: request.id,
          rev: request.version,
          note: text,
        },
        () => {
          saved = true;
          setPhotoScans((current) => ({
            ...current,
            [request.id]: { busy: false, progress: 1 },
          }));
        },
      );
      if (!saved)
        setPhotoScans((current) => ({
          ...current,
          [request.id]: { busy: false, progress: 0, error: true },
        }));
    } catch {
      setPhotoScans((current) => ({
        ...current,
        [request.id]: { busy: false, progress: 0, error: true },
      }));
      notice("Could not read this photo. Open it or prepare the quote manually.", true);
    }
  }
  return (
    <>
      {state.requests.map((r) => (
        <Fragment key={r.id}>
          <div
            className={
              "card stack request-card " +
              (r.quote ? "quote-ready" : "quote-pending")
            }
          >
          <div className="row between wrap">
            <b>
              {merchant
                ? r.user.name + " · " + r.user.phone
                : r.quote
                  ? "Your list is priced"
                  : "Waiting for shop review"}
            </b>
            <span className={"inv-badge " + (r.quote ? "ok" : "low")}>
              {merchant
                ? r.quote
                  ? "Price sent"
                  : "New list"
                : r.quote
                  ? "Quote ready"
                  : "Sent to shop"}
            </span>
          </div>
          <small>
            {merchant
              ? r.photo
                ? r.photoScanned
                  ? "Photo shopping list"
                  : "Photo list · scan needed"
                : "Typed shopping list"
              : "Your list"}
          </small>
          {r.photo && merchant && !r.photoScanned && (
            <div className="photo-scan-action">
              {photoScans[r.id]?.busy ? (
                <div className="ocr-status" aria-live="polite">
                  <span>Reading photo and checking the shop catalogue…</span>
                  <progress value={photoScans[r.id].progress} max={1} />
                </div>
              ) : (
                <button
                  type="button"
                  className="outline"
                  onClick={() => scanPhoto(r)}
                >
                  {photoScans[r.id]?.error
                    ? "Try reading photo again"
                    : "Read photo text and match stock"}
                </button>
              )}
              {photoScans[r.id]?.error && (
                <small className="ocr-status warning">
                  Could not read the photo. You can open it below and prepare a
                  quote manually.
                </small>
              )}
            </div>
          )}
          {r.quote && (!r.photo || r.photoScanned) && (
            <div className="quote-highlight stack">
              <div className="row between wrap">
                <b>
                  {merchant
                    ? `Quoted items (${r.quote.length})`
                    : `Quoted items (${r.quote.length})`}
                </b>
                <strong className="quote-total">{money(bill(r.quote))}</strong>
              </div>
              <Items lines={r.quote} />
              {!merchant && (
                <button className="primary" onClick={() => review?.(r.id)}>
                  Review basket · {money(bill(r.quote))}
                </button>
              )}
            </div>
          )}
          {r.note !== "Photo list" && (
            <>
              {(!r.photo || r.photoScanned) &&
                (r.quote ? (
                  <details className="original-list-text">
                    <summary>View stock match details</summary>
                    <ListAvailability note={r.note} products={state.products} />
                  </details>
                ) : (
                  <ListAvailability note={r.note} products={state.products} />
                ))}
              <details className="original-list-text">
                <summary>
                  {r.photoScanned
                    ? merchant
                      ? "View extracted photo text"
                      : "View scanned list text"
                    : r.photo
                      ? merchant
                        ? "View customer's note (photo not scanned yet)"
                        : "View your note"
                      : "View list text"}
                </summary>
                <div className="request-note">{r.note}</div>
              </details>
            </>
          )}
          {r.customerNote && (
            <details className="original-list-text">
              <summary>Customer's note (kept separate from photo text)</summary>
              <div className="request-note">{r.customerNote}</div>
            </details>
          )}
          {r.photo && !r.photoScanned && (
            <small className="list-photo-hint">
              {merchant
                ? "This note is separate from the photo. Read the photo first to check its items against stock."
                : "The shop has not read this photo yet. Your note is kept separate from the photo text."}
            </small>
          )}
          {r.photo && (
            <details className="original-list-photo">
              <summary>
                {merchant
                  ? "Photo attached · view reference"
                  : "View uploaded list photo"}
              </summary>
              <small>
                Original photo is kept for review; extracted text is matched to
                stock.
              </small>
              <a href={"/api/photo/" + r.id} target="_blank" rel="noreferrer">
                <img
                  className="listphoto"
                  src={"/api/photo/" + r.id}
                  alt={
                    merchant
                      ? "Customer's original list photo"
                      : "Open grocery list"
                  }
                />
              </a>
            </details>
          )}
          {r.quote && r.photo && !r.photoScanned ? (
            <small className="list-photo-hint">
              This older quote is hidden until the photo is read. Reading the
              photo clears this quote so the shop can price the extracted items.
            </small>
          ) : null}
          {merchant &&
          (!r.photo || r.photoScanned || photoScans[r.id]?.error) ? (
            <button
              className={r.quote ? "outline" : "primary"}
              onClick={() => E(r.id)}
            >
              {photoScans[r.id]?.error && !r.photoScanned
                ? "Prepare quote manually from photo"
                : r.quote
                  ? "Update quote"
                  : "Prepare quote"}
            </button>
          ) : null}
          <button
            className="cancel-link"
            onClick={() => {
              ask(
                r.quote && !merchant
                  ? "Decline this quote?"
                  : "Close this request?",
                r.quote
                  ? "This list quote will be closed and items will return to stock."
                  : "This shopping list will be closed.",
                r.quote && !merchant ? "Decline quote" : "Close list",
                () => act({ op: "dismiss", request: r.id, rev: r.version }),
              );
            }}
          >
            {r.quote && !merchant ? "Decline quote" : "Close list"}
          </button>
          </div>
          {edit === r.id && (
            <Pop title="Match and price list" close={() => E("")}>
              <EditItems
                initial={r.photo && !r.photoScanned ? [] : r.quote || []}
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
        </Fragment>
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
            className="cancel-link"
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
  const [staged, setStaged] = useState<
    {
      missingId: number;
      missingName: string;
      replacement?: Line;
      note?: string;
    }[]
  >([]);
  const item = o.lines.find((l) => l.id === issueId && !l.packed);
  const failed = o.status === "Cancelled" || o.status === "No-show";
  const [expanded, expand] = useState(false);
  const [edit, E] = useState(false);
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [utr, setUtr] = useState("");
  const [showUpiBox, setShowUpiBox] = useState(false);
  const [refundUpi, setRefundUpi] = useState(o.customerUpi || "");
  const done = terminal(o),
    ready = o.status === "Ready",
    packing = ["Accepted", "Packing"].includes(o.status);
  const hasPendingProposals = Boolean(
    o.proposal || (o.stockProposals && o.stockProposals.length > 0),
  );
  const canIssue = merchant && packing && (!o.proposal || o.by === "Store");
  const send = (op: string, data = {}, after?: () => void) =>
    act({ op, id: o.id, version: o.version, ...data }, after);
  const count = o.lines.filter((l) => l.packed).length;
  const stagedLines = [
    ...o.lines.filter(
      (l) =>
        !staged.some((s) => s.missingId === l.id) &&
        !o.stockProposals?.some((sp) => sp.missingId === l.id),
    ),
    ...staged.map((s) => s.replacement).filter((x): x is Line => Boolean(x)),
    ...(o.stockProposals
      ?.map((sp) => sp.replacement)
      .filter((x): x is Line => Boolean(x)) || []),
  ];
  function submitStockIssues(
    items: {
      missingId: number;
      missingName: string;
      replacement?: Line;
      note?: string;
    }[],
  ) {
    send(
      "propose",
      {
        stockIssues: items.map((s) => ({
          missingId: s.missingId,
          ...(s.replacement
            ? { replacement: payload([s.replacement])[0] }
            : {}),
          ...(s.note ? { note: s.note } : {}),
        })),
      },
      () => {
        setStaged([]);
        setIssueId(undefined);
      },
    );
  }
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
      {o.stockProposals?.map((sp) => {
        const nextForSp = [
          ...o.lines.filter((l) => l.id !== sp.missingId),
          ...(sp.replacement ? [sp.replacement] : []),
        ];
        return (
          <ReviewChange
            key={sp.id}
            order={o}
            lines={nextForSp}
            singleProposal={sp}
            resolve={(approve) =>
              send("resolve", {
                proposalId: sp.id,
                approve,
                total: bill(nextForSp),
              })
            }
          />
        );
      })}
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
              {o.refundDue ? (
                o.method === "Demo prepaid" ? (
                  `Demo refund · ${money(o.refundDue)}`
                ) : o.method === "Razorpay" ? (
                  `Razorpay refund initiated · ${money(o.refundDue)}`
                ) : o.refundStatus === "Refunded" ? (
                  `UPI refund sent · ${money(o.refundDue)}`
                ) : (
                  `UPI refund pending · ${money(o.refundDue)} (shop to return via UPI)`
                )
              ) : o.method === "Demo prepaid" ? (
                "Demo refund · " + money(o.total)
              ) : (
                "No payment taken"
              )}
            </small>
            {Boolean(o.refundDue) && o.refundStatus === "Pending" && (
              <div className="stack">
                {merchant ? (
                  <>
                    {o.customerUpi && (
                      <small>
                        Send refund to customer UPI: <b>{o.customerUpi}</b>
                      </small>
                    )}
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        send("mark_upi_refund", {}, () =>
                          notice("UPI refund marked sent · #" + o.id),
                        )
                      }
                    >
                      Mark UPI refund sent ({money(o.refundDue!)})
                    </button>
                  </>
                ) : (
                  <form
                    className="row wrap"
                    onSubmit={(e) => {
                      e.preventDefault();
                      send("set_refund_upi", { customerUpi: refundUpi }, () =>
                        notice("Refund UPI ID saved for shop"),
                      );
                    }}
                  >
                    <input
                      required
                      placeholder="Your UPI ID for refund (e.g. name@upi)"
                      value={refundUpi}
                      onChange={(e) => setRefundUpi(e.target.value)}
                    />
                    <button type="submit" className="outline">
                      Save refund UPI
                    </button>
                  </form>
                )}
              </div>
            )}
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
          {!merchant && !done && o.paid >= o.total && (
            <aside className="paid-banner">
              <b>✓ Paid {money(o.total)} ({o.method})</b>
              <small>
                {ready
                  ? "Bag is ready! Show the Store Pickup QR or PIN below at the counter."
                  : "No more payment needed. Wait for READY, then show the Store QR or PIN below."}
              </small>
            </aside>
          )}
          {!done && o.paid < o.total && (() => {
            const due = o.total - o.paid;
            const upiId = state.store?.settlementUpi || "7997238424@ibl";
            const storeName = state.store?.name || "Pooja Kiranam";
            const upiUri = `upi://pay?${new URLSearchParams({
              pa: upiId,
              pn: storeName.slice(0, 50),
              am: (due / 100).toFixed(2),
              cu: "INR",
              tn: "NeKi Order #" + o.id,
            }).toString()}`;
            if (merchant) {
              return (o.upiRef || o.method === "UPI") ? (
                <aside className="stack upi-verify-box">
                  <div className="row between wrap">
                    <b>
                      {o.upiRef
                        ? `UPI Ref submitted: ${o.upiRef}`
                        : "Customer chose UPI payment"}
                    </b>
                    <span className="inv-badge low">{money(due)} due</span>
                  </div>
                  <small>
                    Verify {money(due)} received in <b>{upiId}</b>, then confirm:
                  </small>
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      send("confirm_upi", {}, () =>
                        notice("UPI payment verified · #" + o.id),
                      )
                    }
                  >
                    Confirm UPI received ({money(due)})
                  </button>
                </aside>
              ) : null;
            }
            const upiOpen = o.method === "UPI" || Boolean(o.upiRef) || showUpiBox;
            return (
              <div className="stack pay-mode-wrap">
                <div className="pay-mode-switch" role="tablist" aria-label="Choose how to pay">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={upiOpen}
                    className={"pay-mode-tab pay-online " + (upiOpen ? "active" : "")}
                    onClick={() => setShowUpiBox(true)}
                  >
                    <div className="row between" style={{ width: "100%" }}>
                      <b>Pay Online (UPI QR)</b>
                      <span className="mode-badge mode-online">
                        {upiOpen ? "ACTIVE" : "QR / APP"}
                      </span>
                    </div>
                    <small>Scan QR or GPay / PhonePe now</small>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!upiOpen}
                    disabled={Boolean(o.upiRef)}
                    className={"pay-mode-tab pay-store " + (!upiOpen ? "active" : "")}
                    onClick={() => {
                      if (o.method === "UPI" && !o.upiRef) {
                        send("switch_to_counter", {}, () => {
                          setShowUpiBox(false);
                          notice("Switched to Pay at Store (Offline)");
                        });
                      } else {
                        setShowUpiBox(false);
                      }
                    }}
                  >
                    <div className="row between" style={{ width: "100%" }}>
                      <b>Pay at Store (Offline)</b>
                      <span className="mode-badge mode-offline">
                        {!upiOpen ? "ACTIVE" : "CASH / SHOP"}
                      </span>
                    </div>
                    <small>Pay Cash or UPI when picking up</small>
                  </button>
                </div>

                {upiOpen ? (
                  <aside className="stack upi-pay-box pay-zone-card">
                    <div className="row between wrap">
                      <span className="zone-pill zone-pay">
                        <span className="pulse-dot" /> STEP 1 · PAYMENT QR (UPI ONLY)
                      </span>
                      <button
                        type="button"
                        className="outline upi-copy-pill"
                        title="Click to copy store UPI ID"
                        onClick={async () => {
                          await navigator.clipboard?.writeText(upiId).catch(() => {});
                          notice("UPI ID copied: " + upiId);
                        }}
                      >
                        {upiId} · Copy
                      </button>
                    </div>
                    <div className="row between wrap">
                      <b>Pay {money(due)} directly to {storeName}</b>
                      <small>₹0 extra fee</small>
                    </div>
                    {o.upiRef && (
                      <div className="proposal-note">
                        <b>UTR {o.upiRef} submitted</b> · Shop will verify and mark Paid shortly.
                      </div>
                    )}
                    <div className="upi-pay-body">
                      <div
                        className="upi-qr-frame"
                        title="Scan this QR ONLY inside PhonePe, GPay, Paytm, or BHIM to pay money"
                      >
                        <QR value={upiUri} size={136} label="UPI payment QR" />
                        <span className="qr-ribbon qr-ribbon-pay">
                          UPI PAY QR · {money(due)}
                        </span>
                      </div>
                      <div className="stack grow" style={{ gap: 8 }}>
                        <div className="guide-mini">
                          <b>How to pay:</b> Scan this QR or tap below, then
                          enter the 12-digit UTR number from your UPI receipt.
                        </div>
                        <a className="primary upi-app-btn" href={upiUri}>
                          Open UPI App · Pay {money(due)}
                        </a>
                      </div>
                    </div>
                    <form
                      className="upi-utr-row"
                      onSubmit={(e) => {
                        e.preventDefault();
                        send("submit_upi", { utr }, () => {
                          setUtr("");
                          notice("UPI UTR submitted · Shop will verify");
                        });
                      }}
                    >
                      <input
                        required
                        inputMode="numeric"
                        minLength={6}
                        maxLength={24}
                        placeholder="Enter 12-digit UPI UTR / Ref"
                        value={utr}
                        onChange={(e) => setUtr(e.target.value)}
                      />
                      <button type="submit" className="primary">
                        Verify Payment
                      </button>
                    </form>
                  </aside>
                ) : (
                  <aside className="stack store-pay-box">
                    <div className="row between wrap">
                      <span className="zone-pill zone-offline">
                        <span className="pulse-dot amber" /> OFFLINE · PAY AT STORE COUNTER
                      </span>
                      <b>{money(due)} due at pickup</b>
                    </div>
                    <div className="offline-steps">
                      <div className={"guide-step " + (!ready ? "current" : "done")}>
                        <b>1. {ready ? "Bag Ready!" : "Wait for Ready"}</b>
                        <small>
                          {ready
                            ? `${storeName} packed your items. Head to the shop now!`
                            : `Shop is packing (${count}/${o.lines.length}). No need to visit yet.`}
                        </small>
                      </div>
                      <div className={"guide-step " + (ready ? "current" : "")}>
                        <b>2. Pay &amp; Collect at Shop</b>
                        <small>
                          Pay {money(due)} by Cash or shop UPI QR at the counter, then show your Store Pass below.
                        </small>
                      </div>
                    </div>
                  </aside>
                )}
              </div>
            );
          })()}
          {!merchant &&
            !done &&
            (Date.now() >= o.slot + 7200000 ? (
              <aside>Pickup code expired. Please contact the shop.</aside>
            ) : o.pass && o.pin ? (
              o.paid < o.total && (o.method === "UPI" || Boolean(o.upiRef) || showUpiBox) ? (
                <details className="original-list-text pickup-collapsed">
                  <summary className="pickup-summary-bar">
                    <span className="zone-pill zone-wait">STORE PASS</span>
                    <span className="pin-inline-chip">PIN · {o.pin}</span>
                    <small>Tap for Store QR (show to shopkeeper)</small>
                  </summary>
                  <div className={"pass pickup-pass pickup-zone-card " + (ready ? "ready-pulse" : "")}>
                    <div className="pickup-qr-frame" title="Shopkeeper scans this QR at counter to verify bag handover">
                      <QR value={o.pass} size={140} />
                      <span className="qr-ribbon qr-ribbon-store">
                        STORE SCAN QR
                      </span>
                    </div>
                    <div className="pickup-pass-meta stack">
                      <span className={"zone-pill " + (ready ? "zone-ready" : "zone-wait")}>
                        <span className="pulse-dot" />
                        {ready ? "READY · SHOW AT SHOP" : "WAIT · DO NOT SCAN WITH GPAY"}
                      </span>
                      <div
                        className="pickup-pin-box"
                        title="Click to copy Pickup PIN"
                        onClick={async () => {
                          await navigator.clipboard?.writeText(o.pin!).catch(() => {});
                          notice("Pickup PIN copied: " + o.pin);
                        }}
                      >
                        <small>STORE PICKUP PIN · TAP TO COPY</small>
                        <h2>{o.pin}</h2>
                      </div>
                      <small>
                        Show this QR or tell PIN <b>{o.pin}</b> to {state.store?.name || "shop"} staff by {time(o.slot + 7200000)}.
                      </small>
                    </div>
                  </div>
                </details>
              ) : (
                <div className={"pass pickup-pass pickup-zone-card " + (ready ? "ready-pulse" : "")}>
                  <div className="pickup-qr-frame" title="Shopkeeper scans this QR at counter to verify bag handover">
                    <QR value={o.pass} size={148} />
                    <span className="qr-ribbon qr-ribbon-store">
                      STORE SCAN QR
                    </span>
                  </div>
                  <div className="pickup-pass-meta stack">
                    <span className={"zone-pill " + (ready ? "zone-ready" : "zone-wait")}>
                      <span className="pulse-dot" />
                      {ready ? "READY · SHOW AT SHOP NOW" : `WAIT · PACKING (${count}/${o.lines.length})`}
                    </span>
                    <div
                      className="pickup-pin-box"
                      title="Click to copy Pickup PIN"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(o.pin!).catch(() => {});
                        notice("Pickup PIN copied: " + o.pin);
                      }}
                    >
                      <small>STORE PICKUP PIN · TAP TO COPY</small>
                      <h2>{o.pin}</h2>
                    </div>
                    <b>
                      {ready
                        ? "Ready for pickup"
                        : "Wait for the shop to mark your bag ready (do NOT scan with GPay)."}
                    </b>
                    <small>
                      Valid at counter until {time(o.slot + 7200000)}.
                    </small>
                  </div>
                </div>
              )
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
          {merchant && staged.length > 0 && !o.proposal && (
            <aside className="stack review-change">
              <b>
                Draft stock issues ({staged.length}) ·{" "}
                {staged.map((s) => s.missingName).join(", ")}
              </b>
              <small>
                Mark any other out-of-stock items below, then send all together
                for separate customer approval ({money(bill(stagedLines))}{" "}
                estimated).
              </small>
              <div className="row">
                <button
                  type="button"
                  className="primary grow"
                  onClick={() => submitStockIssues(staged)}
                >
                  Send all for approval
                </button>
                <button type="button" onClick={() => setStaged([])}>
                  Clear
                </button>
              </div>
            </aside>
          )}
          <Items
            lines={o.lines}
            order={o}
            stagedMissing={staged.map((s) => s.missingId)}
            issue={canIssue ? setIssueId : undefined}
            pack={
              merchant &&
              packing &&
              (!hasPendingProposals || state.packDuringReview)
                ? (id) => send("pack", { product: id })
                : undefined
            }
          />
          <div className="row between total-strip">
            <b>
              {failed
                ? "Original total"
                : o.method + " · " + (o.paid ? "Paid" : "Due")}
            </b>
            <strong>{money(o.total)}</strong>
          </div>
          {!failed && Boolean(o.refundDue) && (
            <aside className="stack upi-verify-box">
              <b>
                {o.refundStatus === "Refunded"
                  ? `Refunded ${money(o.refundDue!)} (${o.method})`
                  : `UPI refund pending: ${money(o.refundDue!)}`}
              </b>
              {o.refundStatus === "Pending" && merchant && (
                <>
                  {o.customerUpi && (
                    <small>
                      Customer refund UPI: <b>{o.customerUpi}</b>
                    </small>
                  )}
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      send("mark_upi_refund", {}, () =>
                        notice("UPI refund marked sent · #" + o.id),
                      )
                    }
                  >
                    Mark UPI refund sent ({money(o.refundDue!)})
                  </button>
                </>
              )}
              {o.refundStatus === "Pending" && !merchant && (
                <form
                  className="row wrap"
                  onSubmit={(e) => {
                    e.preventDefault();
                    send("set_refund_upi", { customerUpi: refundUpi }, () =>
                      notice("Refund UPI ID saved"),
                    );
                  }}
                >
                  <input
                    required
                    placeholder="Your UPI ID for refund (e.g. name@upi)"
                    value={refundUpi}
                    onChange={(e) => setRefundUpi(e.target.value)}
                  />
                  <button type="submit" className="outline">
                    Save refund UPI
                  </button>
                </form>
              )}
            </aside>
          )}
        </>
      )}
      {canIssue && item && (
        <StockIssue
          key={item.id}
          order={o}
          item={item}
          baseLines={stagedLines}
          close={() => setIssueId(undefined)}
          cancel={() => {
            setIssueId(undefined);
            setCancelReason("Out of stock");
          }}
          stage={
            !o.proposal
              ? (_lines, note, replacement) => {
                  setStaged((prev) => [
                    ...prev,
                    {
                      missingId: item.id,
                      missingName: item.name,
                      replacement,
                      note,
                    },
                  ]);
                  setIssueId(undefined);
                }
              : undefined
          }
          submit={(_lines, note, replacement) =>
            submitStockIssues([
              ...staged,
              {
                missingId: item.id,
                missingName: item.name,
                replacement,
                note,
              },
            ])
          }
        />
      )}
      {!merchant && !done ? (
        <div className="ticket-actions">
          {!ready && !hasPendingProposals && (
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
        !hasPendingProposals && (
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
      {merchant &&
        packing &&
        count === o.lines.length &&
        !hasPendingProposals && (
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
          {merchant && /^[6-9]\d{9}$/.test(o.user.phone || "") && (
            <a
              className="outline whats-btn"
              target="_blank"
              rel="noopener noreferrer"
              href={`https://wa.me/91${o.user.phone}?text=${encodeURIComponent(
                ready
                  ? `Hi ${o.user.name}, your ${state.store?.name || "Pooja Kiranam"} order #${o.id} (${money(o.total)}) is READY for pickup! Show PIN ${o.pin} at the counter.`
                  : hasPendingProposals
                    ? `Hi ${o.user.name}, ${state.store?.name || "Pooja Kiranam"} suggested an item update on order #${o.id}. Please check NeKi to approve.`
                    : `Hi ${o.user.name}, update from ${state.store?.name || "Pooja Kiranam"} on order #${o.id} (${o.status}, ${money(o.total)}).`,
              )}`}
            >
              <MessageCircle size={15} />
              <span>WhatsApp customer</span>
            </a>
          )}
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
