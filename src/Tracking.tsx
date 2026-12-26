import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Bell,
  Check,
  ChevronRight,
  PackageCheck,
  ShoppingBag,
  CircleX,
  X,
} from "lucide-react";
import { Line, Order, money, time, unavailableIds } from "./model";
import { Photo, useApp } from "./shared";

const stages = ["Submitted", "Accepted", "Packing", "Ready", "Collected"];
const labels = ["Placed", "Accepted", "Packing", "Ready", "Picked up"];
const legacy: Record<string, string> = {
  accept: "Order accepted",
  ready: "Ready for pickup",
  arrival: "On the way",
  collect: "Order collected",
  propose: "Change requested",
  resolve: "Changes approved",
  share: "Family pass updated",
  cancel: "Order cancelled",
  missed: "Pickup missed",
};

export function updatesFor(order: Order) {
  return order.history.map((entry, index) => ({
    id: order.id,
    cancelled:
      order.status === "Cancelled" && index === order.history.length - 1,
    key: order.id + "-" + index,
    at:
      typeof entry === "string" ? (index === 0 ? order.created : 0) : entry.at,
    message: typeof entry === "string" ? legacy[entry] || entry : entry.message,
  }));
}
type Update = ReturnType<typeof updatesFor>[number] & {
  list?: boolean;
  ticket?: boolean;
};

export function OrderSteps({ order }: { order: Order }) {
  const current = stages.indexOf(order.status);
  return (
    <ol className="order-steps" aria-label="Pickup progress">
      {labels.map((label, i) => (
        <li
          key={label}
          className={i <= current ? "reached" : ""}
          aria-current={i === current ? "step" : undefined}
        >
          <span>{i <= current && <Check size={13} />}</span>
          {label}
        </li>
      ))}
    </ol>
  );
}

// Compare durable event keys rather than just the final state. A reconnect can
// bring several packing updates in one response.
export function useOrderUpdates(reading: boolean) {
  const {
    state: { orders, user, staff, requests, tickets = [] },
  } = useApp();
  const feed = useMemo(
    () =>
      orders
        .flatMap((o) => updatesFor(o).reverse())
        .sort((a, b) => b.at - a.at),
    [orders],
  );
  const account = staff ? "merchant" : user?.phone;
  const lists = useMemo(
    () =>
      requests
        .filter((r) => (staff ? !r.quote : !!r.quote))
        .map((r) => ({
          list: true,
          id: r.id,
          key: "list-" + r.id + "-" + r.version,
          at: 0,
          cancelled: false,
          message: staff
            ? "A new grocery list needs pricing"
            : "Your quote is ready to review",
        })),
    [requests, staff],
  );
  const ticketEvents = useMemo(
    () =>
      tickets
        .filter((t) =>
          staff
            ? !t.merchantHidden &&
              t.status !== "Disputed" &&
              !t.disputeReason &&
              (t.status !== "Resolved" ||
                t.target !== "Store" ||
                t.createdByRole === "Admin")
            : true,
        )
        .map((t) => ({
          ticket: true,
          id: t.id,
          key: `tkt-${t.id}-${t.status}-${t.target || "Store"}-${t.updatedAt}`,
          at: t.updatedAt,
          cancelled: t.status === "Disputed",
          message:
            t.status === "Disputed"
              ? `Dispute #${t.id} (Admin): ${t.disputeReason || t.subject}`
              : staff
                ? t.createdByRole === "Admin"
                  ? `Admin issue #${t.id}: ${t.subject}`
                  : `Support ticket #${t.id}: ${t.subject}`
                : `Support #${t.id}: ${t.status}${t.reply ? " · " + t.reply : ""}`,
        })),
    [tickets, staff],
  );
  const combinedFeed = useMemo(
    () => [...lists, ...ticketEvents, ...feed].sort((a, b) => b.at - a.at),
    [lists, ticketEvents, feed],
  );
  const previous = useRef<{ user: string; keys: Set<string> } | undefined>(
    undefined,
  );
  const [notification, setNotification] = useState<Update>();
  const [seen, setSeen] = useState("");
  const latest = combinedFeed[0]?.key || "";
  const marker =
    !staff && account
      ? "neki:seen:" + (orders[orders.length - 1]?.id || account)
      : "";

  useEffect(() => {
    if (!account) {
      previous.current = undefined;
      setNotification(undefined);
      setSeen("");
      return;
    }
    const last = previous.current;
    if (last?.user === account) {
      const latestChange = feed.find(
        (event) =>
          !last.keys.has(event.key) &&
          (!staff ||
            /^(Order placed|Order cancelled|Extra items|The shop knows|Changes approved|Change request declined)/.test(
              event.message,
            )),
      );
      const listChange = lists.find((entry) => !last.keys.has(entry.key));
      const ticketChange = ticketEvents.find((entry) => !last.keys.has(entry.key));
      if (latestChange || listChange || ticketChange)
        setNotification(latestChange || listChange || ticketChange);
      else
        setNotification((current) => {
          if (!current) return;
          // Retire a prompt once that list or order has advanced.
          const latestForItem = (
            current.ticket ? ticketEvents : current.list ? lists : feed
          ).find((item) => item.id === current.id);
          return latestForItem?.key === current.key ? current : undefined;
        });
    } else {
      const seenKey = localStorage.getItem(marker) || "";
      setNotification(
        !staff && feed[0]?.cancelled && seenKey !== latest
          ? feed[0]
          : undefined,
      );
      setSeen(seenKey);
    }
    previous.current = {
      user: account,
      keys: new Set([...feed, ...lists, ...ticketEvents].map((e) => e.key)),
    };
  }, [feed, account, marker, staff, lists, ticketEvents, latest]);

  useEffect(() => {
    if (reading && marker && latest) {
      setSeen(latest);
      localStorage.setItem(marker, latest);
    }
  }, [reading, marker, latest]);
  useEffect(() => {
    if (!notification) return;
    const timer = setTimeout(
      () => setNotification(undefined),
      notification.cancelled ? 8000 : 4500,
    );
    return () => clearTimeout(timer);
  }, [notification]);
  return {
    feed: combinedFeed,
    notification,
    dismiss: () => setNotification(undefined),
    unread: Boolean(latest && latest !== seen),
  };
}

export function LiveUpdate({
  event,
  open,
  dismiss,
}: {
  event: Update;
  open?: () => void;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showPopover?.();
    return () => el.hidePopover?.();
  }, []);
  return (
    <div
      ref={ref}
      popover="manual"
      role="status"
      className={
        "live-update" +
        (event.cancelled ? " cancelled" : "") +
        (open ? " actionable" : "")
      }
    >
      {event.cancelled ? <CircleX size={20} /> : <Bell size={20} />}
      <div className="grow">
        <small>
          {event.ticket
            ? "Support ticket"
            : event.list
              ? "Shopping list"
              : "Order #" + event.id}
        </small>
        {event.message}
      </div>
      {open && (
        <>
          <button onClick={open}>View</button>
          <button onClick={dismiss} aria-label="Dismiss update">
            <X size={17} />
          </button>
        </>
      )}
    </div>
  );
}

export function UpdateFeed({
  feed,
  open,
}: {
  feed: Update[];
  open: (id: string, kind?: "order" | "list" | "ticket") => void;
}) {
  return (
    <section className="update-feed">
      <h3>Updates &amp; alerts</h3>
      {!feed.length && <p>Order, grocery list, and support ticket updates will appear here.</p>}
      {feed.map((event) => (
        <button
          key={event.key}
          onClick={() =>
            open(event.id, event.ticket ? "ticket" : event.list ? "list" : "order")
          }
        >
          <span>
            <small>
              {event.ticket
                ? `Ticket #${event.id}`
                : event.list
                  ? "Shopping list"
                  : `#${event.id}`}
              {event.at ? " · " + time(event.at) : ""}
            </small>
            {event.message}
          </span>
          <ChevronRight />
        </button>
      ))}
    </section>
  );
}

function headline(o: Order) {
  const missingCount = unavailableIds(o).length;
  if (missingCount > 1) return `${missingCount} out of stock · Review change`;
  if (missingCount === 1) return "Out of stock · Review change";
  if (o.proposal)
    return o.by === "Store" ? "Review changes" : "Waiting for approval";
  if (o.status === "Packing")
    return (
      "Packing · " +
      o.lines.filter((l) => l.packed).length +
      " of " +
      o.lines.length
    );
  if (o.status === "Ready") return "Ready for pickup";
  return o.status === "Submitted" ? "Order placed" : "Order accepted";
}
export function ShopDock({
  lines,
  total,
  active,
  openOrder,
  openBasket,
}: {
  lines: Line[];
  total: number;
  active: Order[];
  openOrder: (id: string) => void;
  openBasket: () => void;
}) {
  const [added, setAdded] = useState("");
  const previous = useRef(lines);
  useEffect(() => {
    const plus = lines.find(
      (l) => l.qty > (previous.current.find((p) => p.id === l.id)?.qty || 0),
    );
    previous.current = lines;
    if (plus) setAdded(plus.name + " added");
    else if (!lines.length) setAdded("");
  }, [lines]);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => setAdded(""), 2100);
    return () => clearTimeout(timer);
  }, [added]);
  const order =
    active.find((o) => o.by === "Store") ||
    active.find((o) => o.status === "Ready") ||
    active[0];
  if (!lines.length && !order) return null;
  return (
    <div className="shop-dock">
      {order && (
        <button className="order-bubble" onClick={() => openOrder(order.id)}>
          <PackageCheck />
          <span className="grow">
            <b>{headline(order)}</b>
            <small>
              #{order.id} ·{" "}
              {order.proposalNote ||
              order.stockProposals?.find((sp) => sp.note)?.note
                ? order.proposalNote ||
                  order.stockProposals?.find((sp) => sp.note)?.note
                : order.atStore
                  ? "At the counter"
                  : order.arrival
                    ? "On the way"
                    : time(order.slot)}
              {active.length > 1 ? " · +" + (active.length - 1) + " more" : ""}
            </small>
          </span>
          <span>{order.status === "Ready" ? "Show QR" : "Track"}</span>
          <ChevronRight />
        </button>
      )}
      {lines.length > 0 && (
        <button className="basket-bubble" onClick={openBasket}>
          {lines.length === 1 ? <Photo p={lines[0]} /> : <ShoppingBag />}
          <span className="grow" aria-live="polite">
            <b>{added || "Your basket"}</b>
            <small>
              {lines.length} {lines.length === 1 ? "item" : "items"} ·{" "}
              {money(total)}
            </small>
          </span>
          View basket <ArrowRight />
        </button>
      )}
    </div>
  );
}
