import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  ChevronRight,
  Clock,
  Package,
  PackageCheck,
  QrCode,
  ShoppingBag,
  CircleX,
  X,
} from "lucide-react";
import { Line, Order, money, time, unavailableIds } from "./model";
import { Photo, useApp } from "./shared";
import { playNotificationChime, showLocalBrowserNotification } from "./push";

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
  restock?: boolean;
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
    state: {
      orders,
      user,
      staff,
      requests,
      tickets = [],
      restockAlerts = [],
      store,
    },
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
  const restockEvents = useMemo(
    () =>
      !staff
        ? restockAlerts
            .filter((r) => r.inStock)
            .map((r) => ({
              restock: true,
              id: String(r.productId),
              key: `restock-${r.storeId}-${r.productId}-in`,
              at: r.notifiedAt || 0,
              cancelled: false,
              message: `${r.productName || "Subscribed item"} is back in stock!`,
            }))
        : [],
    [restockAlerts, staff],
  );
  const combinedFeed = useMemo(
    () =>
      [...lists, ...ticketEvents, ...restockEvents, ...feed].sort(
        (a, b) => b.at - a.at,
      ),
    [lists, ticketEvents, restockEvents, feed],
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
          !/marked out of stock|restored to order/i.test(event.message) &&
          (!staff ||
            /^(Order placed|Order cancelled|Extra items|The shop knows|Changes approved|Change request declined|UPI ref|Switched to Cash|Refund UPI ID shared)/.test(
              event.message,
            ) ||
            /: Changes approved|^(Declined|Withdrew) .+ change/.test(
              event.message,
            )),
      );
      const listChange = lists.find((entry) => !last.keys.has(entry.key));
      const ticketChange = ticketEvents.find((entry) => !last.keys.has(entry.key));
      const restockChange = restockEvents.find(
        (entry) => !last.keys.has(entry.key),
      );
      const next: Update | undefined =
        latestChange || listChange || ticketChange || restockChange;
      if (next) {
        setNotification(next);
        playNotificationChime(next.cancelled);
        const storeBase = store?.code
          ? "/shop/store/" + encodeURIComponent(store.code)
          : "/shop/";
        const targetUrl = staff
          ? next.ticket
            ? "/merchant/?tab=Tickets"
            : next.list
              ? "/merchant/?tab=Lists"
              : `/merchant/?tab=Queue&q=${encodeURIComponent(next.id)}`
          : next.ticket
            ? `${storeBase}?panel=Support`
            : next.list
              ? `${storeBase}?panel=Upload+list`
              : next.restock
                ? `${storeBase}?product=${encodeURIComponent(next.id)}`
                : `${storeBase}?order=${encodeURIComponent(next.id)}${next.cancelled ? "&status=Cancelled" : ""}`;
        void showLocalBrowserNotification({
          title: next.ticket
            ? `Support Update · #${next.id}`
            : next.list
              ? "Grocery List Update"
              : next.restock
                ? `Back in Stock · ${store?.name || "NearbyKiranam"}`
                : `Order #${next.id}`,
          body: next.message,
          url: targetUrl,
          tag: next.key,
          requireInteraction: next.cancelled,
        });
      } else
        setNotification((current) => {
          if (!current) return;
          // Retire a prompt once that list or order has advanced.
          const latestForItem = (
            current.ticket
              ? ticketEvents
              : current.list
                ? lists
                : current.restock
                  ? restockEvents
                  : feed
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
      keys: new Set(
        [...feed, ...lists, ...ticketEvents, ...restockEvents].map((e) => e.key),
      ),
    };
  }, [
    feed,
    account,
    marker,
    staff,
    lists,
    ticketEvents,
    restockEvents,
    latest,
    store?.name,
  ]);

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
  const baseTitleRef = useRef<string>(
    typeof document !== "undefined" ? document.title : "NeKi",
  );
  const unread = Boolean(latest && latest !== seen);
  useEffect(() => {
    if (typeof document === "undefined") return;
    const base = baseTitleRef.current.replace(/^\(\d+\)\s*/, "");
    if (unread && account) {
      document.title = `(1) ${base}`;
    } else if (document.title !== base) {
      document.title = base;
    }
  }, [unread, account]);

  return {
    feed: combinedFeed,
    notification,
    dismiss: () => setNotification(undefined),
    unread,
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
              : event.restock
                ? "Back in stock"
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
  open: (id: string, kind?: "order" | "list" | "ticket" | "restock") => void;
}) {
  return (
    <section className="update-feed">
      <h3>Updates &amp; alerts</h3>
      {!feed.length && <p>Order, grocery list, and support ticket updates will appear here.</p>}
      {feed.map((event) => (
        <button
          key={event.key}
          onClick={() =>
            open(
              event.id,
              event.ticket
                ? "ticket"
                : event.list
                  ? "list"
                  : event.restock
                    ? "restock"
                    : "order",
            )
          }
        >
          <span>
            <small>
              {event.ticket
                ? `Ticket #${event.id}`
                : event.list
                  ? "Shopping list"
                  : event.restock
                    ? "Back in stock"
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
function dockStage(o: Order) {
  const missingCount = unavailableIds(o).length;
  if (missingCount > 0 || o.proposal) {
    return {
      tone: "attention" as const,
      Icon: AlertTriangle,
      cta: "Review",
      pct: o.status === "Packing" ? 68 : 45,
    };
  }
  if (o.status === "Ready") {
    return {
      tone: "ready" as const,
      Icon: QrCode,
      cta: "Show QR",
      pct: 100,
    };
  }
  if (o.status === "Packing") {
    const packed = o.lines.filter((l) => l.packed).length;
    const total = Math.max(1, o.lines.length);
    return {
      tone: "packing" as const,
      Icon: Package,
      cta: "Track",
      pct: Math.round(55 + (packed / total) * 35),
    };
  }
  if (o.status === "Accepted") {
    return {
      tone: "accepted" as const,
      Icon: PackageCheck,
      cta: "Track",
      pct: 48,
    };
  }
  return {
    tone: "placed" as const,
    Icon: Clock,
    cta: "Track",
    pct: 22,
  };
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
  const stage = order ? dockStage(order) : null;
  return (
    <div className="shop-dock">
      {order && stage && (
        <button
          className={`order-bubble stage-${stage.tone}`}
          onClick={() => openOrder(order.id)}
        >
          <span className="dock-icon" aria-hidden="true">
            <stage.Icon size={20} />
            <span className="dock-dot" />
          </span>
          <span className="grow">
            <b className="dock-title">{headline(order)}</b>
            <small>
              <span className="dock-order-id">#{order.id}</span> ·{" "}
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
          <span className="dock-cta">
            <span>{stage.cta}</span>
            <ChevronRight size={15} />
          </span>
          <span className="dock-progress" aria-hidden="true">
            <span style={{ width: `${stage.pct}%` }} />
          </span>
        </button>
      )}
      {lines.length > 0 && (
        <button className="basket-bubble" onClick={openBasket}>
          {lines.length === 1 ? (
            <Photo p={lines[0]} />
          ) : (
            <span className="dock-icon" aria-hidden="true">
              <ShoppingBag size={20} />
            </span>
          )}
          <span className="grow" aria-live="polite">
            <b>{added || "Your basket"}</b>
            <small>
              {lines.length} {lines.length === 1 ? "item" : "items"} ·{" "}
              {money(total)}
            </small>
          </span>
          <span className="dock-cta">
            <span>View basket</span>
            <ArrowRight size={15} />
          </span>
        </button>
      )}
    </div>
  );
}
