import React, { useEffect, useState } from "react";
import { MapPin, Navigation, Search, Store } from "lucide-react";
import { StoreSummary, time } from "./model";
import { Brand, useApp } from "./shared";

export function StoreDiscovery({ close }: { close: () => void }) {
  const { state, selectStore, act, notice } = useApp();
  const [q, setQ] = useState("");
  const [coords, setCoords] = useState<{ lat: number; lng: number }>();
  const [gpsNote, setGpsNote] = useState("");
  const [results, setResults] = useState<StoreSummary[]>(state.stores || []);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (coords) {
      params.set("lat", String(coords.lat));
      params.set("lng", String(coords.lng));
    }
    fetch("/api/stores?" + params.toString())
      .then((r) => r.json())
      .then((d) => {
        if (active && Array.isArray(d.stores)) setResults(d.stores);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [q, coords]);

  function findNearby() {
    if (!navigator.geolocation) {
      setGpsNote(
        "Location unavailable — search by shop name, locality, postal code, or Kiranam ID.",
      );
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsNote("");
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      () => {
        setGpsNote(
          "Location permission declined — search by shop name, locality, postal code, or Kiranam ID.",
        );
      },
      { timeout: 5000 },
    );
  }

  const homeId = state.homeStore?.id || localStorage.getItem("neki:home");

  return (
    <div className="stack">
      <div className="row search">
        <Search size={18} />
        <input
          type="search"
          placeholder="Search shop name, locality, PIN code, or PK1001…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <div className="row between">
        <button type="button" className="outline" onClick={findNearby}>
          <Navigation size={15} /> Find nearby
        </button>
        {homeId && (
          <button
            type="button"
            onClick={() => {
              localStorage.removeItem("neki:home");
              if (state.user) act({ op: "set_home_store", store: "" });
              else notice("Home Store cleared");
            }}
          >
            Forget Home Store
          </button>
        )}
      </div>
      {gpsNote && <aside>{gpsNote}</aside>}
      {state.homeStore &&
        (state.homeStore.status === "Suspended" || state.homeStore.paused) && (
          <aside className="stock-warning">
            <b>
              {state.homeStore.name} ({state.homeStore.code}) is currently{" "}
              {state.homeStore.status === "Suspended" ? "suspended" : "paused"}
            </b>
            <span>
              You can shop from another partner store below. Your previous cart
              is preserved separately.
            </span>
          </aside>
        )}
      <div className="stack">
        {results.map((st) => {
          const isCurrent = state.store?.id === st.id;
          const isHome = homeId === st.id;
          return (
            <div key={st.id} className="card stack">
              <div className="row between">
                <div>
                  <b>{st.name}</b>{" "}
                  <span className="pill">{st.code}</span>
                </div>
                <small>
                  {st.paused
                    ? "Paused"
                    : st.earliestSlot
                      ? "Pickup " + time(st.earliestSlot)
                      : "Closed"}
                </small>
              </div>
              <small className="store-meta">
                <MapPin size={13} /> {st.locality} · {st.postalCode} ·{" "}
                {st.address}
                {st.distanceKm !== undefined ? ` · ${st.distanceKm} km` : ""}
              </small>
              <div className="row">
                <button
                  type="button"
                  className={isCurrent ? "outline" : "primary"}
                  onClick={() => {
                    selectStore(st.code);
                    close();
                  }}
                >
                  {isCurrent ? "Viewing now" : "Open store"}
                </button>
                <button
                  type="button"
                  className="outline"
                  disabled={isHome}
                  onClick={() => {
                    localStorage.setItem("neki:home", st.id);
                    if (state.user)
                      act({ op: "set_home_store", store: st.id });
                    else notice(st.name + " saved as Home Store");
                  }}
                >
                  {isHome ? "Home Store ✓" : "Save as Home Store"}
                </button>
              </div>
            </div>
          );
        })}
        {!results.length && (
          <aside>No matching partner stores found yet.</aside>
        )}
      </div>
      <a href="/shop/apply">Own a kiranam? Apply to join NeKi ↗</a>
    </div>
  );
}

export function SupportPanel() {
  const { state, act, notice } = useApp();
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [orderId, setOrderId] = useState("");
  const [target, setTarget] = useState<"Store" | "Admin">("Store");
  const [disputingId, setDisputingId] = useState("");
  const [disputeReason, setDisputeReason] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const tickets = state.tickets || [];

  return (
    <div className="stack">
      {!state.user ? (
        <aside>
          Sign in to open a support ticket with this store. If the shop
          doesn't resolve your issue, you can raise a dispute directly with
          Admin.
        </aside>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            act(
              {
                op: "create_ticket",
                subject,
                message,
                orderId: target === "Store" ? orderId : "",
                target,
              },
              () => {
                setSubject("");
                setMessage("");
                setOrderId("");
              },
            );
          }}
        >
          <label>
            Send to
            <select
              value={target}
              onChange={(e) => {
                const next = e.target.value as "Store" | "Admin";
                setTarget(next);
                if (next === "Admin") setOrderId("");
              }}
            >
              <option value="Store">
                {state.store?.name || "This shop"} (Shop / Order issue)
              </option>
              <option value="Admin">
                Platform Admin directly (General / App issue)
              </option>
            </select>
          </label>
          {target === "Store" && (
            <label>
              Order reference (optional)
              <select
                value={orderId}
                onChange={(e) => setOrderId(e.target.value)}
              >
                <option value="">General question for {state.store?.name || "this shop"}</option>
                {state.orders.map((o) => (
                  <option key={o.id} value={o.id}>
                    #{o.id} · {o.status}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Subject
            <input
              required
              maxLength={90}
              placeholder="Missing item, refund or technical question"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </label>
          <label>
            Details
            <textarea
              required
              rows={3}
              maxLength={400}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
          </label>
          <button className="primary">Submit support ticket</button>
        </form>
      )}
      {tickets.length > 0 && (
        <div className="stack">
          <b>Your tickets (live updates)</b>
          {tickets.map((t) => {
            const isAdminDirect =
              t.status === "Disputed" ||
              t.target === "Admin" ||
              t.target === "Developers";
            const thread =
              t.messages && t.messages.length > 0
                ? t.messages
                : [
                    {
                      id: "m0",
                      senderRole: "Customer" as const,
                      senderName: "You",
                      text: t.message,
                      at: t.createdAt,
                    },
                    ...(t.disputeReason
                      ? [
                          {
                            id: "md",
                            senderRole: "Customer" as const,
                            senderName: "Dispute",
                            text: t.disputeReason,
                            at: t.updatedAt,
                          },
                        ]
                      : []),
                    ...(t.reply
                      ? [
                          {
                            id: "mr",
                            senderRole: (isAdminDirect ? "Admin" : "Merchant") as
                              | "Admin"
                              | "Merchant",
                            senderName: isAdminDirect ? "Platform Admin" : "Shop",
                            text: t.reply,
                            at: t.updatedAt,
                          },
                        ]
                      : []),
                  ];
            return (
              <div
                key={t.id}
                className={
                  "card stack ticket-card " +
                  (t.status === "Disputed" ? "status-disputed" : "")
                }
              >
                <div className="row between wrap">
                  <b>
                    {t.id} · {t.subject}
                  </b>
                  <div className="row wrap">
                    {isAdminDirect && (
                      <span className="inv-badge tile-indigo-pill">
                        {t.status === "Disputed"
                          ? "Direct with Admin"
                          : "Admin only"}
                      </span>
                    )}
                    <span
                      className={
                        "inv-badge " +
                        (t.status === "Resolved"
                          ? "ok"
                          : t.status === "Disputed"
                            ? "out"
                            : t.status === "In review"
                              ? "blue-tint"
                              : "low")
                      }
                    >
                      {t.status}
                    </span>
                  </div>
                </div>
                <small>
                  {isAdminDirect
                    ? "Direct Admin channel · Shop is not in this conversation"
                    : t.storeName || t.storeId}
                  {t.orderId ? " · #" + t.orderId : ""}
                </small>
                <div className="ticket-thread">
                  {thread.map((m) => (
                    <div
                      key={m.id}
                      className={
                        "ticket-msg " +
                        (m.senderRole === "Admin"
                          ? "role-admin"
                          : m.senderRole === "Merchant"
                            ? "role-merchant"
                            : "role-customer")
                      }
                    >
                      <b>
                        {m.senderRole === "Customer"
                          ? "You"
                          : m.senderRole === "Admin"
                            ? "Admin"
                            : t.storeName || "Shop"}
                        :
                      </b>{" "}
                      <span>{m.text}</span>
                    </div>
                  ))}
                </div>
                {isAdminDirect ? (
                  <div className="stack">
                    <form
                      className="row wrap"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const text = (replies[t.id] || "").trim();
                        if (!text) return;
                        act(
                          { op: "reply_ticket", id: t.id, message: text },
                          () => {
                            setReplies((prev) => ({ ...prev, [t.id]: "" }));
                            notice("Sent directly to Admin");
                          },
                        );
                      }}
                    >
                      <input
                        maxLength={300}
                        placeholder="Message Admin directly..."
                        value={replies[t.id] || ""}
                        onChange={(e) =>
                          setReplies((prev) => ({
                            ...prev,
                            [t.id]: e.target.value,
                          }))
                        }
                      />
                      <button type="submit" className="primary">
                        Send to Admin
                      </button>
                    </form>
                    {t.status !== "Disputed" &&
                      !t.merchantHidden &&
                      (disputingId === t.id ? (
                        <form
                          className="stack"
                          onSubmit={(e) => {
                            e.preventDefault();
                            act(
                              {
                                op: "dispute_ticket",
                                id: t.id,
                                reason:
                                  disputeReason.trim() ||
                                  "Not resolved — escalate dispute to Admin only",
                              },
                              () => {
                                setDisputingId("");
                                setDisputeReason("");
                                notice("Dispute sent directly to Admin");
                              },
                            );
                          }}
                        >
                          <input
                            maxLength={250}
                            placeholder="Why isn't this resolved? (e.g. refund or item still missing)"
                            value={disputeReason}
                            onChange={(e) => setDisputeReason(e.target.value)}
                          />
                          <div className="row wrap">
                            <button
                              type="submit"
                              className="primary destructive"
                            >
                              Raise dispute &amp; notify Admin
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDisputingId("");
                                setDisputeReason("");
                              }}
                            >
                              Cancel
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="outline amber-tint"
                          onClick={() => {
                            setDisputingId(t.id);
                            setDisputeReason("");
                          }}
                        >
                          Not resolved? Raise dispute
                        </button>
                      ))}
                  </div>
                ) : (
                  <>
                    {t.status !== "Resolved" && (
                      <form
                        className="row wrap"
                        onSubmit={(e) => {
                          e.preventDefault();
                          const text = (replies[t.id] || "").trim();
                          if (!text) return;
                          act(
                            { op: "reply_ticket", id: t.id, message: text },
                            () =>
                              setReplies((prev) => ({ ...prev, [t.id]: "" })),
                          );
                        }}
                      >
                        <input
                          maxLength={300}
                          placeholder="Reply to shop..."
                          value={replies[t.id] || ""}
                          onChange={(e) =>
                            setReplies((prev) => ({
                              ...prev,
                              [t.id]: e.target.value,
                            }))
                          }
                        />
                        <button type="submit" className="outline">
                          Send reply
                        </button>
                      </form>
                    )}
                    {disputingId === t.id ? (
                      <form
                        className="stack"
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(
                            {
                              op: "dispute_ticket",
                              id: t.id,
                              reason:
                                disputeReason.trim() ||
                                "Not resolved by shop — escalated to Admin",
                            },
                            () => {
                              setDisputingId("");
                              setDisputeReason("");
                              notice("Dispute sent directly to Admin");
                            },
                          );
                        }}
                      >
                        <input
                          maxLength={250}
                          placeholder="Why isn't this resolved? (e.g. refund or item still missing)"
                          value={disputeReason}
                          onChange={(e) => setDisputeReason(e.target.value)}
                        />
                        <div className="row wrap">
                          <button type="submit" className="primary destructive">
                            Raise dispute &amp; notify Admin
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setDisputingId("");
                              setDisputeReason("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="outline amber-tint"
                        onClick={() => {
                          setDisputingId(t.id);
                          setDisputeReason("");
                        }}
                      >
                        {t.status === "Resolved"
                          ? "Not resolved? Raise dispute"
                          : "Shop didn't resolve? Raise dispute to Admin"}
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PartnerApplyPage() {
  const { notice } = useApp();
  const [submitted, setSubmitted] = useState("");
  return (
    <main className="merchant">
      <div className="row between">
        <Brand />
        <a href="/">Back to stores ↗</a>
      </div>
      <div className="card stack partner-card">
        <Store size={32} />
        <h1>Partner with NearbyKiranam</h1>
        <p>
          Apply to open your store on NeKi. Once approved by the platform team,
          you receive a unique Kiranam ID, QR poster, and merchant workspace.
        </p>
        {submitted ? (
          <aside className="stack">
            <b>Application submitted · {submitted}</b>
            <span>
              Your application is pending platform approval. Once approved, sign
              in at <a href="/merchant/">/merchant/</a> with your mobile number.
            </span>
          </aside>
        ) : (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              const r = await fetch("/api/apply", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(Object.fromEntries(f)),
              });
              const d = await r.json();
              if (!r.ok) {
                notice(d.message || "Check the form fields", true);
                return;
              }
              setSubmitted(d.id);
              notice("Application submitted · " + d.id);
            }}
          >
            <label>
              Shop name
              <input name="shopName" required maxLength={80} />
            </label>
            <label>
              Owner name
              <input name="ownerName" required maxLength={60} />
            </label>
            <label>
              Mobile number
              <input
                name="phone"
                type="tel"
                required
                pattern="[6-9][0-9]{9}"
                placeholder="10-digit mobile"
                maxLength={10}
              />
            </label>
            <label>
              Pickup address
              <input name="address" required maxLength={120} />
            </label>
            <div className="row">
              <label className="grow">
                Locality / Area
                <input name="locality" required maxLength={60} />
              </label>
              <label className="grow">
                Postal / PIN code
                <input name="postalCode" required maxLength={12} />
              </label>
            </div>
            <label>
              Settlement UPI ID
              <input
                name="settlementUpi"
                placeholder="shopname@upi"
                maxLength={60}
              />
            </label>
            <div className="row">
              <label className="grow">
                Open hour (0–23)
                <input
                  name="openHour"
                  type="number"
                  min={0}
                  max={23}
                  defaultValue={7}
                />
              </label>
              <label className="grow">
                Close hour (1–24)
                <input
                  name="closeHour"
                  type="number"
                  min={1}
                  max={24}
                  defaultValue={22}
                />
              </label>
              <label className="grow">
                Orders / 15 min
                <input
                  name="capacity"
                  type="number"
                  min={1}
                  max={100}
                  defaultValue={8}
                />
              </label>
            </div>
            <button className="primary">Submit application</button>
          </form>
        )}
      </div>
    </main>
  );
}
