import React, { useState } from "react";
import { Auth, Brand, Pop, useApp } from "./shared";
import { money, time } from "./model";

export default function Admin() {
  const { state: s, act } = useApp();
  const [tab, setTab] = useState("Applications");
  const [inspected, setInspected] = useState<any>();
  const [reason, setReason] = useState("Support case verification");

  const stores = s.stores || [];
  const applications = s.applications || [];
  const tickets = s.tickets || [];
  const audits = s.audits || [];
  const ledger = s.ledger || [];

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
          <h1>NearbyKiranam · Platform Operations</h1>
          <small>
            Signed in as {s.adminId || "platform-admin"} · {stores.length} stores
            · {applications.filter((a) => a.status === "Pending").length}{" "}
            pending applications
          </small>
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
                {t}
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
            <div className="board">
              {tickets.map((t) => (
                <div key={t.id} className="card stack">
                  <div className="row between">
                    <b>
                      {t.id} · {t.subject}
                    </b>
                    <span className="pill">{t.status}</span>
                  </div>
                  <small>
                    Store: {t.storeName || t.storeId} · Customer:{" "}
                    {t.customerPhone}
                    {t.orderId ? " · #" + t.orderId : ""}
                  </small>
                  <p>{t.message}</p>
                  <div className="row">
                    {t.status === "Open" && (
                      <button
                        className="outline"
                        onClick={() =>
                          act({
                            op: "update_ticket",
                            id: t.id,
                            status: "In review",
                          })
                        }
                      >
                        Mark in review
                      </button>
                    )}
                    {t.status !== "Resolved" && (
                      <button
                        className="primary"
                        onClick={() =>
                          act({
                            op: "update_ticket",
                            id: t.id,
                            status: "Resolved",
                          })
                        }
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {!tickets.length && <aside>No support tickets.</aside>}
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
