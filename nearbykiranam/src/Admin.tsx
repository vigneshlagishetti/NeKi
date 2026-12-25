import React, { useEffect, useRef, useState } from "react";
import { Auth, Brand, Pop, useApp } from "./shared";
import { money, time } from "./model";

export default function Admin() {
  const { state: s, act, notice } = useApp();
  const [tab, setTab] = useState("Applications");
  const [ticketFilter, setTicketFilter] = useState("Escalated");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [inspected, setInspected] = useState<any>();
  const [reason, setReason] = useState("Support case verification");
  const [merchantStoreId, setMerchantStoreId] = useState("");
  const [merchantSubject, setMerchantSubject] = useState("");
  const [merchantMessage, setMerchantMessage] = useState("");
  const [merchantParentId, setMerchantParentId] = useState("");

  const stores = s.stores || [];
  const applications = s.applications || [];
  const tickets = s.tickets || [];
  const audits = s.audits || [];
  const ledger = s.ledger || [];
  const adminToMerchantTickets = tickets.filter(
    (t) => t.createdByRole === "Admin",
  );
  const escalatedTickets = tickets.filter(
    (t) =>
      t.createdByRole !== "Admin" &&
      (t.status === "Disputed" ||
        t.target === "Admin" ||
        t.target === "Developers" ||
        Boolean(t.disputeReason)),
  );
  const seenKeys = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (!s.admin) {
      seenKeys.current = undefined;
      return;
    }
    const keys = escalatedTickets.map(
      (t) => `${t.id}:${t.status}:${t.updatedAt}`,
    );
    if (seenKeys.current) {
      const changed = escalatedTickets.find(
        (t) => !seenKeys.current!.has(`${t.id}:${t.status}:${t.updatedAt}`),
      );
      if (changed) {
        notice(
          changed.status === "Disputed"
            ? `New dispute #${changed.id}: ${changed.disputeReason || changed.subject}`
            : `Support update #${changed.id}: ${changed.subject}`,
          changed.status === "Disputed",
        );
      }
    }
    seenKeys.current = new Set(keys);
  }, [s.admin, escalatedTickets, notice]);

  const openTicketsCount = escalatedTickets.filter(
    (t) => t.status !== "Resolved",
  ).length;
  const disputedCount = escalatedTickets.filter(
    (t) => t.status === "Disputed",
  ).length;
  const pendingApps = applications.filter((a) => a.status === "Pending").length;
  const visibleTickets = (
    ticketFilter === "All shop tickets"
      ? tickets
      : ticketFilter === "Admin -> Merchant"
        ? adminToMerchantTickets
        : escalatedTickets
  ).filter((t) =>
    ticketFilter === "Open"
      ? t.status !== "Resolved"
      : ticketFilter === "Disputed"
        ? t.status === "Disputed"
        : true,
  );
  const targetStoreForForm = merchantStoreId || stores[0]?.id || "";

  return (
    <main className="merchant">
      <div className="row between">
        <Brand />
        <div className="row">
          <a href="/">Stores ↗</a>
          <a href="/merchant">Merchant portal ↗</a>
          <a href="/apply">Partner apply ↗</a>
          {s.admin && (
            <button onClick={() => act({ op: "logout" })}>Sign out</button>
          )}
        </div>
      </div>
      {!s.admin ? (
        <div className="card login">
          <Auth />
        </div>
      ) : (
        <>
          <div className="stack">
            <div>
              <h1>NearbyKiranam · Platform Operations</h1>
              <small>
                Signed in as {s.adminId || "platform-admin"} · Disputes &amp;
                merchant escalations only (shop tickets stay with each store)
              </small>
            </div>
            <div className="stat-strip stat-strip-4">
              <button
                type="button"
                className={
                  "stat-tile " +
                  (disputedCount > 0 ? "warn" : "tile-indigo urgent")
                }
                onClick={() => setTab("Support")}
              >
                <strong>{openTicketsCount}</strong>
                <span>
                  {disputedCount > 0
                    ? `Disputes (${disputedCount}) & Escalations`
                    : "Escalations & Admin review"}
                </span>
              </button>
              <button
                type="button"
                className={"stat-tile tile-blue" + (pendingApps > 0 ? " urgent" : "")}
                onClick={() => setTab("Applications")}
              >
                <strong>{pendingApps}</strong>
                <span>Pending applications</span>
              </button>
              <button
                type="button"
                className="stat-tile"
                onClick={() => setTab("Stores")}
              >
                <strong>{stores.length}</strong>
                <span>Partner stores</span>
              </button>
              <button
                type="button"
                className={
                  "stat-tile" +
                  ((s.statement?.exceptions.length || 0) > 0 ? " warn" : "")
                }
                onClick={() => setTab("Settlements")}
              >
                <strong>{s.statement?.exceptions.length || 0}</strong>
                <span>Payment exceptions</span>
              </button>
            </div>
          </div>
          <nav className="row tabs">
            {[
              "Applications",
              "Stores",
              "Support",
              "Settlements",
              "Audit log",
            ].map((t) => (
              <button
                key={t}
                className={tab === t ? "primary" : ""}
                onClick={() => setTab(t)}
              >
                {t === "Support" && openTicketsCount > 0
                  ? `Support (${openTicketsCount})`
                  : t}
              </button>
            ))}
          </nav>

          {tab === "Applications" && (
            <div className="board">
              {applications.map((app) => (
                <div key={app.id} className="card stack">
                  <div className="row between">
                    <b>{app.shopName}</b>
                    <span className="pill">{app.status}</span>
                  </div>
                  <small>
                    Owner: {app.ownerName} · {app.phone}
                  </small>
                  <span>
                    {app.address} · {app.locality} ({app.postalCode})
                  </span>
                  <small>
                    Hours {app.openHour}:00–{app.closeHour}:00 · Capacity{" "}
                    {app.capacity}/15m · UPI {app.settlementUpi || "—"}
                  </small>
                  {app.storeCode && (
                    <b>
                      Issued Store ID: {app.storeCode} (
                      <a href={"/store/" + app.storeCode}>
                        /store/{app.storeCode}
                      </a>
                      )
                    </b>
                  )}
                  {app.status === "Pending" && (
                    <div className="row">
                      <button
                        className="primary"
                        onClick={() =>
                          act({ op: "approve_application", id: app.id })
                        }
                      >
                        Approve &amp; issue store ID
                      </button>
                      <button
                        className="outline"
                        onClick={() =>
                          act({
                            op: "reject_application",
                            id: app.id,
                            reason: "Incomplete verification",
                          })
                        }
                      >
                        Reject
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {!applications.length && (
                <aside>No partner applications yet.</aside>
              )}
            </div>
          )}

          {tab === "Stores" && (
            <div className="stack">
              <label>
                Audit reason for inspection / status changes
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={150}
                />
              </label>
              <div className="board">
                {stores.map((st) => (
                  <div key={st.id} className="card stack">
                    <div className="row between">
                      <div>
                        <b>{st.name}</b>{" "}
                        <span className="pill">{st.code}</span>
                      </div>
                      <span className="pill">{st.status}</span>
                    </div>
                    <small>
                      {st.locality} · {st.postalCode} · {st.address}
                    </small>
                    <div className="row">
                      <button
                        className="outline"
                        onClick={() =>
                          act(
                            {
                              op: "inspect_store",
                              storeId: st.id,
                              reason: reason || "Routine platform review",
                            },
                            (res) => setInspected(res),
                          )
                        }
                      >
                        Audited inspect
                      </button>
                      <button
                        className={
                          st.status === "Suspended" ? "primary" : "outline"
                        }
                        onClick={() =>
                          act({
                            op: "store_status",
                            storeId: st.id,
                            status:
                              st.status === "Suspended"
                                ? "Approved"
                                : "Suspended",
                            reason: reason || "Admin action",
                          })
                        }
                      >
                        {st.status === "Suspended" ? "Reactivate" : "Suspend"}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              {inspected && (
                <Pop
                  title={
                    "Audited view · " +
                    inspected.store.name +
                    " (" +
                    inspected.store.code +
                    ")"
                  }
                  close={() => setInspected(undefined)}
                >
                  <div className="stack">
                    <span>Total orders: {inspected.ordersCount}</span>
                    <span>
                      Open orders: {inspected.openOrders.length} · Batches:{" "}
                      {inspected.batchesCount}
                    </span>
                    <b>Team members</b>
                    {inspected.members.map((m: any) => (
                      <small key={m.id}>
                        {m.name} ({m.role}) · {m.phone} ·{" "}
                        {m.active ? "Active" : "Disabled"}
                      </small>
                    ))}
                    <b>Recent ledger entries</b>
                    {inspected.ledger.slice(0, 8).map((l: any) => (
                      <small key={l.id}>
                        {l.orderId} · {l.kind} · {money(l.amount)} · {l.status}
                      </small>
                    ))}
                  </div>
                </Pop>
              )}
            </div>
          )}

          {tab === "Support" && (
            <div className="stack">
              <small className="workflow-help">
                Customer disputes and direct Admin tickets are handled between
                Admin and Customer only — merchants stay out of the middle. Use
                &ldquo;Send issue to Merchant&rdquo; below whenever you want to
                message a store separately.
              </small>
              <div className="row tabs">
                {[
                  "Escalated",
                  "Open",
                  "Disputed",
                  "Admin -> Merchant",
                  "All shop tickets",
                ].map((f) => (
                  <button
                    key={f}
                    type="button"
                    className={ticketFilter === f ? "outline" : ""}
                    onClick={() => setTicketFilter(f)}
                  >
                    {f === "Disputed" && disputedCount
                      ? `Disputed (${disputedCount})`
                      : f === "Admin -> Merchant" &&
                          adminToMerchantTickets.length
                        ? `Admin -> Merchant (${adminToMerchantTickets.length})`
                        : f}
                  </button>
                ))}
              </div>
              <div className="board">
                {visibleTickets.map((t) => {
                  const isAdminToMerchant = t.createdByRole === "Admin";
                  const thread =
                    t.messages && t.messages.length > 0
                      ? t.messages
                      : [
                          {
                            id: "m0",
                            senderRole: (t.createdByRole || "Customer") as
                              | "Customer"
                              | "Merchant"
                              | "Admin",
                            senderName: t.createdByRole || "Customer",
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
                                  senderRole: "Admin" as const,
                                  senderName: "Admin",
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
                        (t.status === "Disputed"
                          ? "status-disputed"
                          : isAdminToMerchant
                            ? "route-from-admin"
                            : t.target === "Developers" || t.target === "Admin"
                              ? "route-admin"
                              : "")
                      }
                    >
                      <div className="row between wrap">
                        <b>
                          {t.id} · {t.subject}
                        </b>
                        <div className="row wrap">
                          <span
                            className={
                              "inv-badge " +
                              (isAdminToMerchant
                                ? "tile-indigo-pill"
                                : t.target === "Developers" ||
                                    t.target === "Admin"
                                  ? "blue-tint"
                                  : "low")
                            }
                          >
                            {isAdminToMerchant
                              ? "Admin -> Merchant"
                              : t.status === "Disputed"
                                ? "Admin only"
                                : t.target === "Developers" ||
                                    t.target === "Admin"
                                  ? "Admin"
                                  : t.target || "Store"}
                          </span>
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
                        Store: {t.storeName || t.storeId} ·{" "}
                        {isAdminToMerchant
                          ? "Sent by Admin"
                          : `${t.createdByRole || "Customer"}: ${t.customerPhone}`}
                        {t.orderId ? " · #" + t.orderId : ""}
                        {t.parentTicketId
                          ? " · Linked to #" + t.parentTicketId
                          : ""}{" "}
                        · {time(t.updatedAt)}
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
                              {m.senderRole === "Admin"
                                ? "Admin"
                                : m.senderRole === "Merchant"
                                  ? t.storeName || "Merchant"
                                  : "Customer"}
                              :
                            </b>{" "}
                            <span>{m.text}</span>
                          </div>
                        ))}
                      </div>
                      {t.disputeReason && (
                        <div className="dispute-note">
                          <b>Direct Customer Dispute (Merchant excluded):</b>{" "}
                          {t.disputeReason}
                        </div>
                      )}
                      {t.status !== "Resolved" && (
                        <input
                          placeholder={
                            isAdminToMerchant
                              ? "Reply to Merchant..."
                              : "Add reply or admin note (optional)"
                          }
                          maxLength={250}
                          value={replies[t.id] || ""}
                          onChange={(e) =>
                            setReplies((prev) => ({
                              ...prev,
                              [t.id]: e.target.value,
                            }))
                          }
                        />
                      )}
                      <div className="row wrap">
                        {t.status !== "Resolved" && (
                          <button
                            type="button"
                            className="outline"
                            onClick={() => {
                              const text = (replies[t.id] || "").trim();
                              if (!text) return;
                              act(
                                { op: "reply_ticket", id: t.id, message: text },
                                () => {
                                  setReplies((prev) => ({
                                    ...prev,
                                    [t.id]: "",
                                  }));
                                  notice(
                                    isAdminToMerchant
                                      ? "Sent to Merchant"
                                      : "Reply sent to Customer",
                                  );
                                },
                              );
                            }}
                          >
                            Send reply
                          </button>
                        )}
                        {t.status === "Open" && (
                          <button
                            className="outline blue-tint"
                            onClick={() =>
                              act(
                                {
                                  op: "update_ticket",
                                  id: t.id,
                                  status: "In review",
                                  ...(replies[t.id]?.trim()
                                    ? { reply: replies[t.id].trim() }
                                    : {}),
                                },
                                () =>
                                  setReplies((prev) => ({
                                    ...prev,
                                    [t.id]: "",
                                  })),
                              )
                            }
                          >
                            Mark in review
                          </button>
                        )}
                        {t.status !== "Resolved" && (
                          <button
                            className="primary"
                            onClick={() =>
                              act(
                                {
                                  op: "update_ticket",
                                  id: t.id,
                                  status: "Resolved",
                                  ...(replies[t.id]?.trim()
                                    ? { reply: replies[t.id].trim() }
                                    : {}),
                                },
                                () =>
                                  setReplies((prev) => ({
                                    ...prev,
                                    [t.id]: "",
                                  })),
                              )
                            }
                          >
                            Resolve
                          </button>
                        )}
                        {!isAdminToMerchant && (
                          <button
                            type="button"
                            className="outline amber-tint"
                            onClick={() => {
                              setMerchantStoreId(t.storeId);
                              setMerchantParentId(t.id);
                              setMerchantSubject(
                                `Follow up regarding order ${t.orderId ? "#" + t.orderId : t.id}`,
                              );
                              setMerchantMessage("");
                              document
                                .getElementById("admin-to-merchant-form")
                                ?.scrollIntoView({ behavior: "smooth" });
                            }}
                          >
                            Message Merchant separately
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {!visibleTickets.length && <aside>No support tickets.</aside>}
              </div>

              <form
                id="admin-to-merchant-form"
                className="card stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!targetStoreForForm) return;
                  act(
                    {
                      op: "create_merchant_ticket",
                      storeId: targetStoreForForm,
                      parentTicketId: merchantParentId || undefined,
                      subject: merchantSubject,
                      message: merchantMessage,
                    },
                    () => {
                      setMerchantSubject("");
                      setMerchantMessage("");
                      setMerchantParentId("");
                      notice("Admin -> Merchant issue sent live");
                    },
                  );
                }}
              >
                <b>Send issue to Merchant (Admin -&gt; Merchant)</b>
                <small>
                  Opens a separate conversation with the store without exposing
                  private customer dispute messages.
                </small>
                {merchantParentId && (
                  <small>
                    Linked to Admin case #{merchantParentId}{" "}
                    <button
                      type="button"
                      onClick={() => setMerchantParentId("")}
                    >
                      Clear link
                    </button>
                  </small>
                )}
                <label>
                  Store
                  <select
                    value={targetStoreForForm}
                    onChange={(e) => setMerchantStoreId(e.target.value)}
                  >
                    {stores.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({st.code})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Subject
                  <input
                    required
                    maxLength={90}
                    placeholder="e.g. Verify refund / check stock dispatch for order"
                    value={merchantSubject}
                    onChange={(e) => setMerchantSubject(e.target.value)}
                  />
                </label>
                <label>
                  Message for Merchant
                  <textarea
                    required
                    rows={3}
                    maxLength={400}
                    placeholder="Write clear instructions or questions for the shop..."
                    value={merchantMessage}
                    onChange={(e) => setMerchantMessage(e.target.value)}
                  />
                </label>
                <button className="primary">Send to Merchant</button>
              </form>
            </div>
          )}

          {tab === "Settlements" && (
            <div className="card stack">
              <h2>Platform settlement ledger</h2>
              {s.statement && (
                <>
                  <span>Captures: {money(s.statement.captures)}</span>
                  <span>Counter receipts: {money(s.statement.counter)}</span>
                  <span>Refunds: {money(s.statement.refunds)}</span>
                  <strong>
                    Net volume: {money(s.statement.netSettlement)}
                  </strong>
                </>
              )}
              {ledger.slice(0, 25).map((l) => (
                <div key={l.id} className="row between">
                  <small>
                    {time(l.createdAt)} · {l.storeId} · {l.orderId} · {l.kind} ·{" "}
                    {money(l.amount)} · {l.status}
                  </small>
                  {(l.status === "Failed" || l.status === "Pending") && (
                    <button
                      className="outline"
                      onClick={() => act({ op: "reconcile_ledger", id: l.id })}
                    >
                      Reconcile
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          {tab === "Audit log" && (
            <div className="card stack">
              <h2>Audit trail</h2>
              {audits.map((a) => (
                <small key={a.id}>
                  {time(a.createdAt)} · {a.actorRole} ({a.actorId}) ·{" "}
                  <b>{a.action}</b> on {a.target} ({a.storeId}) — {a.reason}
                </small>
              ))}
              {!audits.length && <aside>No audit events recorded yet.</aside>}
            </div>
          )}
        </>
      )}
    </main>
  );
}
