import React, { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Bell,
  FileText,
  LifeBuoy,
  ScrollText,
  ShieldCheck,
  Store,
  Users,
} from "lucide-react";
import {
  AccountMenu,
  Auth,
  Brand,
  PasswordStrength,
  Pop,
  QR,
  SiteFooter,
  portalLinkProps,
  useApp,
} from "./shared";
import {
  InstallAppButton,
  NotificationPromptBanner,
  PhonePushControl,
  playNotificationChime,
  showLocalBrowserNotification,
  useNotificationDeepLink,
} from "./push";
import { money, time } from "./model";

export default function Admin() {
  const { state: s, act, notice } = useApp();
  const [tab, setTab] = useState("Applications");
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [ticketFilter, setTicketFilter] = useState("Escalated");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [draftBusy, setDraftBusy] = useState("");
  const [inspected, setInspected] = useState<any>();
  const [reason, setReason] = useState("Support case verification");
  const [merchantStoreId, setMerchantStoreId] = useState("");
  const [merchantSubject, setMerchantSubject] = useState("");
  const [merchantMessage, setMerchantMessage] = useState("");
  const [merchantParentId, setMerchantParentId] = useState("");
  const [storePwEdit, setStorePwEdit] = useState<Record<string, string>>({});
  const [adminUser, setAdminUser] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminRolePick, setAdminRolePick] = useState<"Admin" | "SuperAdmin">("Admin");
  const [adminPw, setAdminPw] = useState("");
  const [adminActive, setAdminActive] = useState(true);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; uri: string }>();
  const [totpCode, setTotpCode] = useState("");
  const [compFilter, setCompFilter] = useState<
    "Open" | "critical" | "warning" | "All"
  >("Open");
  const [compNotes, setCompNotes] = useState<Record<string, string>>({});
  const [myCurPw, setMyCurPw] = useState("");
  const [myNewPw, setMyNewPw] = useState("");

  useNotificationDeepLink((url) => {
    const nextTab = url.searchParams.get("tab");
    const tf = url.searchParams.get("ticketFilter");
    if (nextTab) setTab(nextTab);
    if (tf) setTicketFilter(tf);
    setAlertsOpen(false);
  });

  const stores = s.stores || [];
  const admins = s.admins || [];
  const applications = s.applications || [];
  const tickets = s.tickets || [];
  const audits = s.audits || [];
  const compliance = s.compliance || [];
  const lockouts = s.lockouts || [];
  const ledger = s.ledger || [];
  const openCompliance = compliance.filter((c) => c.status !== "Resolved");
  const criticalCompliance = openCompliance.filter(
    (c) => c.severity === "critical",
  ).length;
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
  const watchedTickets = [...escalatedTickets, ...adminToMerchantTickets];
  const seenKeys = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (!s.admin) {
      seenKeys.current = undefined;
      return;
    }
    const keys = watchedTickets.map(
      (t) => `${t.id}:${t.status}:${t.updatedAt}`,
    );
    if (seenKeys.current) {
      const changed = watchedTickets.find(
        (t) => !seenKeys.current!.has(`${t.id}:${t.status}:${t.updatedAt}`),
      );
      if (changed) {
        const msg =
          changed.status === "Disputed"
            ? `New dispute #${changed.id}: ${changed.disputeReason || changed.subject}`
            : changed.createdByRole === "Admin"
              ? `Merchant replied on #${changed.id}: ${changed.reply || changed.subject}`
              : `Ticket update #${changed.id}: ${changed.subject}`;
        notice(msg, changed.status === "Disputed");
        playNotificationChime(changed.status === "Disputed");
        void showLocalBrowserNotification({
          title:
            changed.status === "Disputed"
              ? `Dispute Raised · #${changed.id}`
              : `Admin Ticket Update · #${changed.id}`,
          body: msg,
          url:
            "/admin/?tab=Support&ticketFilter=" +
            (changed.status === "Disputed" ? "Disputed" : "Escalated"),
          tag: `adm-tkt-${changed.id}`,
          requireInteraction: changed.status === "Disputed",
        });
      }
    }
    seenKeys.current = new Set(keys);
  }, [s.admin, watchedTickets, notice]);

  const seenAppIds = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (!s.admin) {
      seenAppIds.current = undefined;
      return;
    }
    if (seenAppIds.current) {
      const freshApp = applications.find(
        (a) => a.status === "Pending" && !seenAppIds.current!.has(a.id),
      );
      if (freshApp) {
        const body = `${freshApp.shopName} (${freshApp.locality})`;
        notice(`New store application: ${body}`);
        playNotificationChime(false);
        void showLocalBrowserNotification({
          title: "New Partner Store Application",
          body,
          url: "/admin/?tab=Applications",
          tag: `adm-app-${freshApp.id}`,
          requireInteraction: true,
        });
      }
    }
    seenAppIds.current = new Set(applications.map((a) => a.id));
  }, [s.admin, applications, notice]);

  const seenCompIds = useRef<Set<string> | undefined>(undefined);
  useEffect(() => {
    if (!s.admin) {
      seenCompIds.current = undefined;
      return;
    }
    if (seenCompIds.current) {
      const fresh = compliance.find(
        (c) =>
          c.status === "Open" &&
          (c.severity === "critical" || c.severity === "warning") &&
          !seenCompIds.current!.has(c.id),
      );
      if (fresh) {
        const body = `Compliance ${fresh.severity.toUpperCase()}: ${fresh.title}`;
        notice(body, fresh.severity === "critical");
        playNotificationChime(fresh.severity === "critical");
        void showLocalBrowserNotification({
          title: `${fresh.severity === "critical" ? "Security Alert" : "Compliance"} · ${fresh.title}`,
          body: fresh.detail,
          url: "/admin/?tab=Compliance",
          tag: `adm-cmp-${fresh.id}`,
          requireInteraction: fresh.severity === "critical",
        });
      }
    }
    seenCompIds.current = new Set(compliance.map((c) => c.id));
  }, [s.admin, compliance, notice]);

  const openTicketsCount = escalatedTickets.filter(
    (t) => t.status !== "Resolved",
  ).length;
  const disputedCount = escalatedTickets.filter(
    (t) => t.status === "Disputed",
  ).length;
  const pendingApps = applications.filter((a) => a.status === "Pending").length;
  useEffect(() => {
    if (typeof document === "undefined") return;
    const totalAlerts = openCompliance.length + openTicketsCount + pendingApps;
    document.title =
      s.admin && totalAlerts > 0
        ? `(${totalAlerts}) NeKi Admin`
        : "NeKi · Platform Admin";
  }, [s.admin, openCompliance.length, openTicketsCount, pendingApps]);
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
      <div className="row between wrap">
        <Brand />
        <div className="row wrap">
          <InstallAppButton roleLabel="admin" className="outline" />
          <a href="/shop/" {...portalLinkProps("/shop/")}>
            Stores ↗
          </a>
          <a href="/shop/login" {...portalLinkProps("/shop/login")}>
            Customer login ↗
          </a>
          <a href="/merchant/" {...portalLinkProps("/merchant")}>
            Merchant portal ↗
          </a>
          <a href="/shop/apply" {...portalLinkProps("/shop/apply")}>
            Partner apply ↗
          </a>
          {s.admin && (
            <>
              <button
                type="button"
                aria-label="Admin Notifications"
                className="icon bell-btn"
                title="Applications, tickets, disputes & compliance alerts"
                onClick={() => setAlertsOpen(true)}
              >
                <Bell />
                {(openCompliance.length > 0 ||
                  openTicketsCount > 0 ||
                  pendingApps > 0) && (
                  <span className="unread" title="Pending admin alerts" />
                )}
              </button>
              <AccountMenu
              name={s.adminId || "vignesh"}
              subtitle={`${s.adminRole || "SuperAdmin"} · Platform Operations`}
              badge={s.adminRole || "SuperAdmin"}
              accent="indigo"
              items={[
                {
                  label: "Support & Disputes",
                  detail: "Escalated tickets & merchant outreach",
                  badge: openTicketsCount,
                  icon: <LifeBuoy size={16} />,
                  onClick: () => setTab("Support"),
                },
                {
                  label: "Compliance, Alerts & 2FA",
                  detail: "Security lockouts, Phone alerts & 2FA",
                  badge: openCompliance.length,
                  icon: <ShieldCheck size={16} />,
                  onClick: () => setTab("Compliance"),
                },
                {
                  label: "Audit Log & Storage",
                  detail: "DB maintenance & activity trail",
                  icon: <ScrollText size={16} />,
                  onClick: () => setTab("Audit log"),
                },
              ]}
              onLogout={() => act({ op: "logout" })}
              onLogoutAll={() => act({ op: "logout_all" })}
            />
            </>
          )}
        </div>
      </div>
      {!s.admin ? (
        <div className="stack">
          <NotificationPromptBanner roleLabel="admin" />
          <div className="portal-login-grid">
          <section className="login-welcome admin-welcome">
            <div className="welcome-badge">
              <span className="dot" />
              <span>PLATFORM OPERATIONS · ADMIN &amp; DEV</span>
            </div>
            <h1>
              NearbyKiranam
              <br />
              <em>Control Tower.</em>
            </h1>
            <p className="welcome-sub">
              Monitor real-time security compliance alerts, onboard partner stores, resolve escalated disputes &amp; audit settlements.
            </p>
            <div className="welcome-points">
              <div className="welcome-point">
                <span className="point-icon">1</span>
                <div>
                  <b>Real-Time Compliance Monitor</b>
                  <small>Instant alerts for lockouts, password resets &amp; anomalies</small>
                </div>
              </div>
              <div className="welcome-point">
                <span className="point-icon">2</span>
                <div>
                  <b>Dispute Arbitration</b>
                  <small>Handle escalated customer disputes privately</small>
                </div>
              </div>
              <div className="welcome-point">
                <span className="point-icon">3</span>
                <div>
                  <b>Multi-Store &amp; Admin Governance</b>
                  <small>Approve stores, enforce 2FA &amp; audit ledger events</small>
                </div>
              </div>
            </div>
          </section>
          <div className="card login-portal-card">
            <Auth />
          </div>
          </div>
        </div>
      ) : (
        <>
          <div className="stack">
            <NotificationPromptBanner roleLabel="admin" />
            <div>
              <h1>NearbyKiranam · Platform Operations</h1>
              <small>
                Signed in as <b>{s.adminId || "vignesh"}</b> ({s.adminRole || "SuperAdmin"}) · Full access to merchants, admins &amp; disputes
              </small>
            </div>
            <div className="stat-strip stat-strip-5">
              <button
                type="button"
                className={
                  "stat-tile " +
                  (criticalCompliance > 0
                    ? "warn urgent"
                    : openCompliance.length > 0
                      ? "tile-indigo urgent"
                      : "")
                }
                onClick={() => setTab("Compliance")}
              >
                <strong>{openCompliance.length}</strong>
                <span>
                  {criticalCompliance > 0
                    ? `Compliance (${criticalCompliance} critical)`
                    : "Compliance alerts"}
                </span>
              </button>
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
              "Compliance",
              "Admins",
              "Settlements",
              "Audit log",
            ].map((t) => (
              <button
                key={t}
                className={
                  (tab === t ? "primary " : "") +
                  (t === "Support" ? "tab-support-pill" : "")
                }
                onClick={() => setTab(t)}
              >
                {t === "Applications" ? (
                  <>
                    <FileText size={15} />
                    <span>
                      {pendingApps > 0
                        ? `Applications (${pendingApps})`
                        : "Applications"}
                    </span>
                  </>
                ) : t === "Stores" ? (
                  <>
                    <Store size={15} />
                    <span>Stores</span>
                  </>
                ) : t === "Support" ? (
                  <>
                    <LifeBuoy size={15} />
                    <span>
                      {openTicketsCount > 0
                        ? `Support (${openTicketsCount})`
                        : "Support"}
                    </span>
                  </>
                ) : t === "Compliance" ? (
                  <>
                    <ShieldCheck size={15} />
                    <span>
                      {openCompliance.length > 0
                        ? `Compliance (${openCompliance.length})`
                        : "Compliance"}
                    </span>
                  </>
                ) : t === "Admins" ? (
                  <>
                    <Users size={15} />
                    <span>Admins</span>
                  </>
                ) : t === "Settlements" ? (
                  <>
                    <BarChart3 size={15} />
                    <span>Settlements</span>
                  </>
                ) : (
                  <>
                    <ScrollText size={15} />
                    <span>Audit log</span>
                  </>
                )}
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
                      <a href={"/shop/store/" + app.storeCode} {...portalLinkProps("/shop/")}>
                        /shop/store/{app.storeCode}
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
                    <div className="row wrap">
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          act(
                            {
                              op: "open_merchant_as_admin",
                              storeId: st.id,
                            },
                            (res) => {
                              if (res?.url) {
                                const w = window.open(res.url, "_blank");
                                if (!w) location.href = res.url;
                              }
                            },
                          )
                        }
                      >
                        Open Merchant Portal ↗
                      </button>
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
                    <form
                      className="stack"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const pw = (storePwEdit[st.id] || "").trim();
                        if (!pw) return;
                        act(
                          {
                            op: "set_merchant_password",
                            storeId: st.id,
                            password: pw,
                          },
                          () => {
                            setStorePwEdit((p) => ({ ...p, [st.id]: "" }));
                            notice(`Updated merchant password for ${st.name}`);
                          },
                        );
                      }}
                    >
                      <div className="row wrap">
                        <input
                          type="password"
                          minLength={8}
                          maxLength={60}
                          placeholder={`New strong ${st.name} password (8+ chars, A-Z, 0-9, !@#)`}
                          value={storePwEdit[st.id] || ""}
                          onChange={(e) =>
                            setStorePwEdit((p) => ({ ...p, [st.id]: e.target.value }))
                          }
                        />
                        <button type="submit" className="outline blue-tint">
                          Set store password
                        </button>
                      </div>
                      <PasswordStrength password={storePwEdit[st.id] || ""} />
                    </form>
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
              <PhonePushControl roleLabel="admin" compact />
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
                        {t.status !== "Resolved" && (
                          <button
                            type="button"
                            className="outline blue-tint"
                            disabled={draftBusy === t.id}
                            onClick={async () => {
                              setDraftBusy(t.id);
                              try {
                                const res = await fetch("/api/ai/ticket-triage", {
                                  method: "POST",
                                  headers: {
                                    "Content-Type": "application/json",
                                    "x-neki": "admin",
                                  },
                                  body: JSON.stringify({ ticketId: t.id }),
                                });
                                const data = await res.json();
                                if (res.ok && data.draftReply) {
                                  setReplies((prev) => ({
                                    ...prev,
                                    [t.id]: data.draftReply,
                                  }));
                                  notice(`Drafted by ${data.engine}`);
                                }
                              } finally {
                                setDraftBusy("");
                              }
                            }}
                          >
                            {draftBusy === t.id ? "Drafting..." : "AI Draft"}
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

          {tab === "Compliance" && (
            <div className="stack">
              <div className="row between wrap">
                <div className="row wrap">
                  {(["Open", "critical", "warning", "All"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={compFilter === f ? "primary" : "outline"}
                      onClick={() => setCompFilter(f)}
                    >
                      {f === "Open"
                        ? `Open (${openCompliance.length})`
                        : f === "critical"
                          ? `Critical (${compliance.filter((c) => c.severity === "critical").length})`
                          : f === "warning"
                            ? `Warning (${compliance.filter((c) => c.severity === "warning").length})`
                            : `All (${compliance.length})`}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="outline blue-tint"
                  onClick={() => {
                    const csv = [
                      "id,severity,category,status,actor_role,actor_id,store_id,ip,title,detail,created_iso",
                      ...compliance.map(
                        (c) =>
                          `"${c.id}","${c.severity}","${c.category}","${c.status}","${c.actorRole}","${c.actorId}","${c.storeId}","${c.ip}","${c.title.replace(/"/g, '""')}","${c.detail.replace(/"/g, '""')}","${new Date(c.createdAt).toISOString()}"`,
                      ),
                    ].join("\n");
                    const blob = new Blob([csv], {
                      type: "text/csv;charset=utf-8",
                    });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement("a");
                    link.href = url;
                    link.download = `neki-compliance-${new Date().toISOString().slice(0, 10)}.csv`;
                    link.click();
                    URL.revokeObjectURL(url);
                  }}
                >
                  Export Compliance CSV ↗
                </button>
              </div>

              {lockouts.length > 0 && (
                <div className="card stack compliance-card sev-critical">
                  <b>Active Brute-Force Lockouts ({lockouts.length})</b>
                  <small>
                    Accounts locked after 5 wrong login attempts. Unlock only after verifying identity.
                  </small>
                  {lockouts.map((l) => (
                    <div key={l.key} className="row between wrap">
                      <span>
                        <b>{l.key}</b> · {l.fails} fails · Unlocks{" "}
                        {time(l.lockedUntil)}
                      </span>
                      <button
                        type="button"
                        className="outline"
                        onClick={() =>
                          act(
                            { op: "unlock_account", key: l.key },
                            () => notice(`Unlocked ${l.key}`),
                          )
                        }
                      >
                        Unlock account
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="board">
                {compliance
                  .filter((c) =>
                    compFilter === "Open"
                      ? c.status !== "Resolved"
                      : compFilter === "All"
                        ? true
                        : c.severity === compFilter,
                  )
                  .map((c) => (
                    <div
                      key={c.id}
                      className={`card stack compliance-card sev-${c.severity}`}
                    >
                      <div className="row between wrap">
                        <div className="row wrap">
                          <span className={`inv-badge ${c.severity}`}>
                            {c.severity.toUpperCase()}
                          </span>
                          <span className="pill">{c.category}</span>
                          <b>{c.title}</b>
                        </div>
                        <span className="pill">{c.status}</span>
                      </div>
                      <span>{c.detail}</span>
                      <small>
                        {time(c.createdAt)} · {c.actorRole} ({c.actorId}) · Store:{" "}
                        {c.storeId}
                        {c.ip ? ` · IP: ${c.ip}` : ""}
                      </small>
                      {c.resolutionNote && (
                        <small>
                          <b>Resolution ({c.resolvedBy}):</b> {c.resolutionNote}
                        </small>
                      )}
                      {c.status !== "Resolved" && (
                        <div className="stack">
                          <input
                            maxLength={200}
                            placeholder="Optional compliance review note..."
                            value={compNotes[c.id] || ""}
                            onChange={(e) =>
                              setCompNotes((prev) => ({
                                ...prev,
                                [c.id]: e.target.value,
                              }))
                            }
                          />
                          <div className="row wrap">
                            {c.status === "Open" && (
                              <button
                                type="button"
                                className="outline blue-tint"
                                onClick={() =>
                                  act({
                                    op: "resolve_compliance",
                                    id: c.id,
                                    status: "Acknowledged",
                                    note: compNotes[c.id] || "",
                                  })
                                }
                              >
                                Acknowledge
                              </button>
                            )}
                            <button
                              type="button"
                              className="primary"
                              onClick={() =>
                                act(
                                  {
                                    op: "resolve_compliance",
                                    id: c.id,
                                    status: "Resolved",
                                    note: compNotes[c.id] || "Reviewed by Admin",
                                  },
                                  () =>
                                    setCompNotes((prev) => ({
                                      ...prev,
                                      [c.id]: "",
                                    })),
                                )
                              }
                            >
                              Resolve alert
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                {!compliance.filter((c) =>
                  compFilter === "Open"
                    ? c.status !== "Resolved"
                    : compFilter === "All"
                      ? true
                      : c.severity === compFilter,
                ).length && (
                  <aside>No compliance alerts in this view — all clear.</aside>
                )}
              </div>
            </div>
          )}

          {tab === "Admins" && (
            <div className="stack">
              <div className="board">
                {admins.map((a) => (
                  <div key={a.id} className="card stack">
                    <div className="row between wrap">
                      <b>
                        {a.name} (@{a.username})
                      </b>
                      <div className="row wrap">
                        <span
                          className={
                            "inv-badge " +
                            (a.role === "SuperAdmin" ? "tile-indigo-pill" : "blue-tint")
                          }
                        >
                          {a.role}
                        </span>
                        <span
                          className={
                            "inv-badge " + (a.active ? "ok" : "out")
                          }
                        >
                          {a.active ? "Active" : "Disabled"}
                        </span>
                      </div>
                    </div>
                    <small>Added {time(a.createdAt)}</small>
                  </div>
                ))}
              </div>
              {s.adminRole === "SuperAdmin" ? (
                <form
                  className="card stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act(
                      {
                        op: "upsert_admin",
                        username: adminUser,
                        name: adminName,
                        role: adminRolePick,
                        password: adminPw,
                        active: adminActive,
                      },
                      () => {
                        setAdminUser("");
                        setAdminName("");
                        setAdminPw("");
                        notice("Admin account saved");
                      },
                    );
                  }}
                >
                  <b>Add or update Platform Admin</b>
                  <small>
                    Admin credentials stay separate from Store Merchant &amp; Customer accounts.
                  </small>
                  <div className="row wrap">
                    <label className="grow">
                      Admin ID / Username
                      <input
                        required
                        maxLength={32}
                        placeholder="e.g. vignesh or ops_admin"
                        value={adminUser}
                        onChange={(e) => setAdminUser(e.target.value)}
                      />
                    </label>
                    <label className="grow">
                      Display name
                      <input
                        required
                        maxLength={60}
                        placeholder="e.g. Operations Lead"
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                      />
                    </label>
                  </div>
                  <div className="row wrap">
                    <label className="grow">
                      Role
                      <select
                        value={adminRolePick}
                        onChange={(e) =>
                          setAdminRolePick(e.target.value as "Admin" | "SuperAdmin")
                        }
                      >
                        <option value="Admin">Admin</option>
                        <option value="SuperAdmin">SuperAdmin (Owner)</option>
                      </select>
                    </label>
                    <label className="grow">
                      Corporate Password (8+ chars, A–Z, 0–9, !@#)
                      <input
                        type="password"
                        minLength={8}
                        maxLength={64}
                        placeholder="e.g. OpsAdmin@2026"
                        value={adminPw}
                        onChange={(e) => setAdminPw(e.target.value)}
                      />
                      <PasswordStrength password={adminPw} />
                    </label>
                  </div>
                  <label>
                    <input
                      type="checkbox"
                      checked={adminActive}
                      onChange={(e) => setAdminActive(e.target.checked)}
                    />{" "}
                    Active
                  </label>
                  <button className="primary">Save Admin</button>
                </form>
              ) : (
                <aside>
                  Only the Platform Owner (SuperAdmin) can create or modify Admin accounts.
                </aside>
              )}

              <div className="card stack mfa-card">
                <b>Change My Admin Password</b>
                <form
                  className="stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    act(
                      {
                        op: "change_password",
                        currentPassword: myCurPw,
                        newPassword: myNewPw,
                      },
                      () => {
                        setMyCurPw("");
                        setMyNewPw("");
                        notice("Admin password updated & older sessions signed out!");
                      },
                    );
                  }}
                >
                  <div className="row wrap">
                    <input
                      type="password"
                      required
                      placeholder="Current Admin password"
                      value={myCurPw}
                      onChange={(e) => setMyCurPw(e.target.value)}
                    />
                    <input
                      type="password"
                      required
                      minLength={8}
                      maxLength={64}
                      placeholder="New strong Admin password"
                      value={myNewPw}
                      onChange={(e) => setMyNewPw(e.target.value)}
                    />
                    <button type="submit" className="primary">
                      Update My Password
                    </button>
                  </div>
                  <PasswordStrength password={myNewPw} />
                </form>
              </div>

              <PhonePushControl roleLabel="admin" />

              <div className="card stack mfa-card">
                <div className="row between wrap">
                  <div>
                    <b>Corporate 2FA Authenticator &amp; Sessions</b>
                    <small>
                      {" "}
                      · Signed in as @{s.adminId}
                    </small>
                  </div>
                  <span className={"inv-badge " + (s.adminTotpEnabled ? "ok" : "low")}>
                    {s.adminTotpEnabled ? "2FA Active ✓" : "2FA Optional"}
                  </span>
                </div>
                {s.adminTotpEnabled ? (
                  <div className="row wrap">
                    <button
                      type="button"
                      className="outline"
                      onClick={() =>
                        act({ op: "disable_totp" }, () =>
                          notice("2FA Authenticator disabled"),
                        )
                      }
                    >
                      Disable 2FA
                    </button>
                    <button
                      type="button"
                      className="outline"
                      onClick={() => act({ op: "logout_all" })}
                    >
                      Sign out all Admin sessions
                    </button>
                  </div>
                ) : totpSetup ? (
                  <form
                    className="stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      act(
                        { op: "confirm_totp", code: totpCode },
                        () => {
                          setTotpSetup(undefined);
                          setTotpCode("");
                          notice("Corporate 2FA enabled!");
                        },
                      );
                    }}
                  >
                    <small>
                      Scan with Google Authenticator, Microsoft Authenticator, or Authy:
                    </small>
                    <div className="row wrap">
                      <QR value={totpSetup.uri} size={148} label="2FA Authenticator QR" />
                      <div className="stack grow">
                        <small>Manual setup key:</small>
                        <code className="mfa-secret">{totpSetup.secret}</code>
                        <input
                          required
                          inputMode="numeric"
                          maxLength={6}
                          placeholder="Enter 6-digit app code"
                          value={totpCode}
                          onChange={(e) =>
                            setTotpCode(e.target.value.replace(/\D/g, ""))
                          }
                        />
                        <div className="row wrap">
                          <button type="submit" className="primary">
                            Activate 2FA
                          </button>
                          <button
                            type="button"
                            onClick={() => setTotpSetup(undefined)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    </div>
                  </form>
                ) : (
                  <div className="row wrap">
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        act({ op: "setup_totp" }, (res) => setTotpSetup(res))
                      }
                    >
                      Enable 2FA Authenticator
                    </button>
                    <button
                      type="button"
                      className="outline"
                      onClick={() => act({ op: "logout_all" })}
                    >
                      Sign out all Admin sessions
                    </button>
                  </div>
                )}
              </div>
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
            <div className="stack">
              <div className="card stack">
                <div className="row between wrap">
                  <div>
                    <b>Storage &amp; Scheduled DB Maintenance</b>
                    <small>
                      {" "}
                      · Media driver:{" "}
                      <b>
                        {s.auth?.storageMode === "r2"
                          ? "Cloudflare R2 ($0 egress)"
                          : s.auth?.storageMode === "supabase"
                            ? "Supabase Storage"
                            : "Postgres DB Fallback"}
                      </b>{" "}
                      · DB: <b>{s.auth?.dbMode || "pglite"}</b>
                    </small>
                  </div>
                  <button
                    type="button"
                    className="primary"
                    onClick={() =>
                      act({ op: "run_maintenance" }, (res) =>
                        notice(
                          `Cleaned OTP(${res.expiredOtp}), Sessions(${res.expiredSessions}), Ops(${res.prunedOperations}), Archived(${res.archivedOrders})`,
                        ),
                      )
                    }
                  >
                    Run cleanup &amp; archive now
                  </button>
                </div>
                {s.maintenance && (
                  <small>
                    Active OTP challenges: <b>{s.maintenance.otpChallenges}</b> ·
                    Active sessions: <b>{s.maintenance.userSessions}</b> ·
                    Idempotency ops: <b>{s.maintenance.operations}</b> ·
                    Archived orders: <b>{s.maintenance.archivedOrders}</b>
                  </small>
                )}
              </div>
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
            </div>
          )}
        </>
      )}
      <SiteFooter storeLabel="Platform Operations" showMerchantLinks={false} />
      {alertsOpen && (
        <Pop title="Admin Notifications" close={() => setAlertsOpen(false)}>
          <div className="stack">
            <PhonePushControl roleLabel="admin" compact />
            <section className="update-feed">
              <h3>Active alerts &amp; escalations</h3>
              {openCompliance.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  onClick={() => {
                    setAlertsOpen(false);
                    setTab("Compliance");
                  }}
                >
                  <span>
                    <small>
                      {c.severity.toUpperCase()} · {time(c.createdAt)}
                    </small>
                    {c.title}
                  </span>
                </button>
              ))}
              {escalatedTickets
                .filter((t) => t.status !== "Resolved")
                .slice(0, 8)
                .map((t) => (
                  <button
                    key={t.id}
                    onClick={() => {
                      setAlertsOpen(false);
                      setTab("Support");
                    }}
                  >
                    <span>
                      <small>
                        {t.status} Ticket #{t.id} · {time(t.updatedAt)}
                      </small>
                      {t.disputeReason || t.subject}
                    </span>
                  </button>
                ))}
              {applications
                .filter((a) => a.status === "Pending")
                .map((a) => (
                  <button
                    key={a.id}
                    onClick={() => {
                      setAlertsOpen(false);
                      setTab("Applications");
                    }}
                  >
                    <span>
                      <small>Pending Store Application</small>
                      {a.shopName} · {a.locality}
                    </span>
                  </button>
                ))}
              {!openCompliance.length &&
                !openTicketsCount &&
                !pendingApps && <p>No pending admin alerts right now.</p>}
            </section>
          </div>
        </Pop>
      )}
    </main>
  );
}
