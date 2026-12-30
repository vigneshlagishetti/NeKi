import React, { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Bot,
  CheckCircle2,
  FileText,
  LifeBuoy,
  ScrollText,
  Search,
  ShieldCheck,
  Sparkles,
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

type AdminOpsClientResult = {
  engine: string;
  healthScore: number;
  riskLevel: "Healthy" | "Attention" | "Critical";
  executiveSummary: string;
  answer?: string;
  priorities: {
    id: string;
    severity: "critical" | "warning" | "info";
    title: string;
    detail: string;
    targetTab: string;
    filterHint?: string;
    actionLabel: string;
  }[];
  anomalies: {
    id: string;
    kind: string;
    storeCode?: string;
    detail: string;
    recommendation: string;
  }[];
  pendingVetting: {
    appId: string;
    shopName: string;
    score: number;
    recommendation: "Approve" | "Verify Details" | "Caution";
    checks: { label: string; ok: boolean; note: string }[];
  }[];
};

type AiEvaluationReportClient = {
  evaluatedAt: number;
  configuredModel: string;
  visionModel: string;
  liveGeminiKeyConfigured: boolean;
  totalAgents: number;
  passedAgents: number;
  overallScore: number;
  totalLatencyMs: number;
  results: {
    id: string;
    agentName: string;
    endpoint: string;
    configuredModel: string;
    engineUsed: string;
    useCase: string;
    passed: boolean;
    score: number;
    latencyMs: number;
    checks: { label: string; ok: boolean; detail: string }[];
  }[];
};

function complianceAdvice(category: string): string {
  switch (category) {
    case "lockout":
      return "Confirm caller phone/store ID out-of-band before unlocking.";
    case "mfa":
      return "Ensure corporate 2FA stays active on all privileged Admin accounts.";
    case "password_reset":
      return "Verify unexpected resets; older sessions are revoked automatically.";
    case "payment":
      return "Cross-check gateway UTR before reconciling Failed/Pending entries.";
    case "dispute":
      return "Keep merchant excluded from direct dispute thread until reviewed.";
    default:
      return "Verify actor & source IP in Audit log before resolving.";
  }
}

export default function Admin() {
  const { state: s, act, notice } = useApp();
  const [tab, setTab] = useState("Applications");
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [ticketFilter, setTicketFilter] = useState("Escalated");
  const [ticketQuery, setTicketQuery] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [draftBusy, setDraftBusy] = useState("");
  const [triageMeta, setTriageMeta] = useState<
    Record<string, { engine: string; suggestedAction: string }>
  >({});
  const [inspected, setInspected] = useState<any>();
  const [reason, setReason] = useState("Support case verification");
  const [appFilter, setAppFilter] = useState<"All" | "Pending" | "Approved" | "Rejected">("All");
  const [appQuery, setAppQuery] = useState("");
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [storeFilter, setStoreFilter] = useState<"All" | "Approved" | "Suspended">("All");
  const [storeQuery, setStoreQuery] = useState("");
  const [showStorePw, setShowStorePw] = useState<Record<string, boolean>>({});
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
  const [compQuery, setCompQuery] = useState("");
  const [compNotes, setCompNotes] = useState<Record<string, string>>({});
  const [ledgerFilter, setLedgerFilter] = useState<"All" | "Exceptions" | "Captured" | "Refund">("All");
  const [ledgerQuery, setLedgerQuery] = useState("");
  const [auditQuery, setAuditQuery] = useState("");
  const [myCurPw, setMyCurPw] = useState("");
  const [myNewPw, setMyNewPw] = useState("");
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiQuestion, setAiQuestion] = useState("");
  const [aiData, setAiData] = useState<AdminOpsClientResult>();
  const [evalBusy, setEvalBusy] = useState(false);
  const [evalData, setEvalData] = useState<AiEvaluationReportClient>();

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
  async function runAdminAi(questionText?: string, openPanel = true) {
    if (openPanel) setAiOpen(true);
    setAiBusy(true);
    try {
      const res = await fetch("/api/ai/admin-ops", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neki": "admin",
        },
        body: JSON.stringify({
          ...(questionText?.trim() ? { question: questionText.trim() } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        notice(data?.message || "Could not run Admin AI Copilot", true);
        return;
      }
      setAiData(data);
    } catch {
      notice("Network error running Admin AI Copilot", true);
    } finally {
      setAiBusy(false);
    }
  }

  async function runAiEvaluation() {
    setEvalBusy(true);
    try {
      const res = await fetch("/api/ai/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "admin" },
        body: "{}",
      });
      const data = await res.json();
      if (!res.ok) {
        notice(data?.message || "Could not evaluate AI agents", true);
        return;
      }
      setEvalData(data);
      notice(`AI Benchmark complete: ${data.passedAgents}/${data.totalAgents} passed (${data.overallScore}%)`);
    } catch {
      notice("Network error evaluating AI agents", true);
    } finally {
      setEvalBusy(false);
    }
  }

  function jumpToPriority(targetTab: string, filterHint?: string) {
    setTab(targetTab);
    if (targetTab === "Support" && filterHint) setTicketFilter(filterHint);
    if (
      targetTab === "Compliance" &&
      (filterHint === "Open" ||
        filterHint === "critical" ||
        filterHint === "warning" ||
        filterHint === "All")
    ) {
      setCompFilter(filterHint);
    }
    if (
      targetTab === "Applications" &&
      (filterHint === "All" ||
        filterHint === "Pending" ||
        filterHint === "Approved" ||
        filterHint === "Rejected")
    ) {
      setAppFilter(filterHint);
    }
    if (
      targetTab === "Settlements" &&
      (filterHint === "All" ||
        filterHint === "Exceptions" ||
        filterHint === "Captured" ||
        filterHint === "Refund")
    ) {
      setLedgerFilter(filterHint);
    }
  }

  const visibleTickets = (
    ticketFilter === "All shop tickets"
      ? tickets
      : ticketFilter === "Admin -> Merchant"
        ? adminToMerchantTickets
        : escalatedTickets
  ).filter((t) => {
    const statusOk =
      ticketFilter === "Open"
        ? t.status !== "Resolved"
        : ticketFilter === "Disputed"
          ? t.status === "Disputed"
          : true;
    const q = ticketQuery.trim().toLowerCase();
    const searchOk =
      !q ||
      [t.id, t.subject, t.storeName, t.storeId, t.customerPhone, t.orderId, t.disputeReason]
        .join(" ")
        .toLowerCase()
        .includes(q);
    return statusOk && searchOk;
  });
  const targetStoreForForm = merchantStoreId || stores[0]?.id || "";
  const filteredApps = applications.filter((app) => {
    if (appFilter !== "All" && app.status !== appFilter) return false;
    const q = appQuery.trim().toLowerCase();
    if (!q) return true;
    return [app.shopName, app.ownerName, app.locality, app.postalCode, app.phone, app.storeCode]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  const filteredStores = stores.filter((st) => {
    if (storeFilter !== "All" && st.status !== storeFilter) return false;
    const q = storeQuery.trim().toLowerCase();
    if (!q) return true;
    return [st.name, st.code, st.locality, st.postalCode, st.address]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  const filteredCompliance = compliance.filter((c) => {
    const statusOk =
      compFilter === "Open"
        ? c.status !== "Resolved"
        : compFilter === "All"
          ? true
          : c.severity === compFilter;
    if (!statusOk) return false;
    const q = compQuery.trim().toLowerCase();
    if (!q) return true;
    return [c.title, c.detail, c.category, c.actorId, c.storeId, c.ip]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  const filteredLedger = ledger.filter((l) => {
    const kindOk =
      ledgerFilter === "All"
        ? true
        : ledgerFilter === "Exceptions"
          ? l.status === "Failed" || l.status === "Pending"
          : ledgerFilter === "Captured"
            ? l.status === "Captured" || l.kind === "Capture"
            : l.kind === "Refund" || l.status === "Refunded";
    if (!kindOk) return false;
    const q = ledgerQuery.trim().toLowerCase();
    if (!q) return true;
    return [l.orderId, l.storeId, l.kind, l.method, l.status, l.providerRef]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  const filteredAudits = audits.filter((a) => {
    const q = auditQuery.trim().toLowerCase();
    if (!q) return true;
    return [a.actorRole, a.actorId, a.action, a.target, a.storeId, a.reason]
      .join(" ")
      .toLowerCase()
      .includes(q);
  });
  const exceptionsCount =
    s.statement?.exceptions.length ??
    ledger.filter((l) => l.status === "Failed" || l.status === "Pending").length;

  return (
    <main className="merchant admin-portal">
      <header className="merchant-topbar admin-topbar">
        <div className="merchant-topbar-main">
          <Brand />
          <div className="merchant-topbar-right">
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
                      label: "AI Ops Control Brief",
                      detail: "Health score, anomalies & Q&A copilot",
                      icon: <Sparkles size={16} />,
                      onClick: () => {
                        setAiOpen(true);
                        if (!aiData) void runAdminAi();
                      },
                    },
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
                    {
                      label: "Merchant Portal ↗",
                      detail: "Open store workspace",
                      icon: <Store size={16} />,
                      onClick: () =>
                        window.open("/merchant/", "_blank", "noopener,noreferrer"),
                    },
                    {
                      label: "Customer Storefront ↗",
                      detail: "Browse customer shops",
                      icon: <Users size={16} />,
                      onClick: () =>
                        window.open("/shop/", "_blank", "noopener,noreferrer"),
                    },
                  ]}
                  onLogout={() => act({ op: "logout" })}
                  onLogoutAll={() => act({ op: "logout_all" })}
                />
              </>
            )}
          </div>
        </div>
      </header>
      {!s.admin ? (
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
            <div className="login-portal-footer row between wrap">
              <InstallAppButton roleLabel="admin" className="outline topbar-pill" />
              <div className="row wrap" style={{ gap: 10 }}>
                <a href="/merchant/" {...portalLinkProps("/merchant")}>
                  Merchant ↗
                </a>
                <a href="/shop/" {...portalLinkProps("/shop/")}>
                  Stores ↗
                </a>
                <a href="/shop/apply" {...portalLinkProps("/shop/apply")}>
                  Partner apply ↗
                </a>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <section className="merchant-hero-card admin-hero-card">
            <div className="merchant-hero-top">
              <div className="merchant-hero-id">
                <span className="store-monogram" aria-hidden="true">
                  NK
                </span>
                <div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <h1>Control Tower</h1>
                    <span
                      className={
                        "hero-status-pill " +
                        (criticalCompliance > 0 || disputedCount > 0 ? "paused" : "live")
                      }
                    >
                      <span className="pulse-dot" />
                      {criticalCompliance > 0 || disputedCount > 0
                        ? "Attention"
                        : "Operational"}
                    </span>
                  </div>
                  <small>
                    Platform Operations · @{s.adminId || "vignesh"} ({s.adminRole || "SuperAdmin"})
                  </small>
                </div>
              </div>
              <div className="merchant-hero-actions">
                <button
                  type="button"
                  className="hero-pill-btn hero-ai-btn"
                  onClick={() => {
                    if (aiOpen && aiData) {
                      setAiOpen(false);
                    } else {
                      void runAdminAi();
                    }
                  }}
                >
                  <Sparkles size={14} />
                  <span>{aiBusy ? "Scanning..." : aiOpen ? "Hide AI Brief" : "AI Ops Copilot"}</span>
                </button>
                <a className="hero-pill-btn" href="/merchant/" {...portalLinkProps("/merchant")}>
                  Merchant ↗
                </a>
                <a className="hero-pill-btn" href="/shop/" {...portalLinkProps("/shop/")}>
                  Stores ↗
                </a>
                <InstallAppButton roleLabel="admin" compact className="hero-pill-btn" />
              </div>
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
                    ? `Compliance (${criticalCompliance} crit)`
                    : "Compliance"}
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
                    ? `Disputes (${disputedCount})`
                    : "Support"}
                </span>
              </button>
              <button
                type="button"
                className={"stat-tile tile-blue" + (pendingApps > 0 ? " urgent" : "")}
                onClick={() => setTab("Applications")}
              >
                <strong>{pendingApps}</strong>
                <span>Pending apps</span>
              </button>
              <button
                type="button"
                className="stat-tile"
                onClick={() => setTab("Stores")}
              >
                <strong>{stores.length}</strong>
                <span>Stores</span>
              </button>
              <button
                type="button"
                className={
                  "stat-tile tile-wide-mobile" + (exceptionsCount > 0 ? " warn" : "")
                }
                onClick={() => setTab("Settlements")}
              >
                <strong>{exceptionsCount}</strong>
                <span>Pay exceptions</span>
              </button>
            </div>
          </section>
          <NotificationPromptBanner roleLabel="admin" />

          {aiOpen && (
            <section className="card stack admin-ai-panel">
              <div className="row between wrap">
                <div className="row wrap" style={{ gap: 8 }}>
                  <Bot size={18} className="ai-accent-icon" />
                  <b>AI Platform Control Tower</b>
                  {aiData && (
                    <span
                      className={
                        "inv-badge " +
                        (aiData.riskLevel === "Critical"
                          ? "out"
                          : aiData.riskLevel === "Attention"
                            ? "low"
                            : "ok")
                      }
                    >
                      Health {aiData.healthScore}/100 · {aiData.riskLevel}
                    </span>
                  )}
                </div>
                <div className="row wrap" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="outline blue-tint"
                    disabled={aiBusy}
                    onClick={() => void runAdminAi(aiQuestion)}
                  >
                    <Sparkles size={13} />
                    <span>{aiBusy ? "Analyzing..." : "Refresh Brief"}</span>
                  </button>
                  <button
                    type="button"
                    className="outline"
                    disabled={evalBusy}
                    onClick={() => void runAiEvaluation()}
                  >
                    <Bot size={13} />
                    <span>{evalBusy ? "Evaluating..." : "Evaluate AI Agents (13)"}</span>
                  </button>
                  <button
                    type="button"
                    className="outline"
                    onClick={() => setAiOpen(false)}
                  >
                    Close
                  </button>
                </div>
              </div>

              <form
                className="admin-ai-ask-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAdminAi(aiQuestion);
                }}
              >
                <input
                  value={aiQuestion}
                  maxLength={280}
                  onChange={(e) => setAiQuestion(e.target.value)}
                  placeholder="Ask AI Ops: disputes, lockouts, store health, payment failures..."
                />
                <button type="submit" className="primary" disabled={aiBusy}>
                  {aiBusy ? "Thinking..." : "Ask AI"}
                </button>
              </form>

              <div className="admin-ai-chips">
                {[
                  "Disputes & tickets",
                  "Security & lockouts",
                  "Payment exceptions",
                  "Pending applications",
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className="pill-btn"
                    onClick={() => {
                      setAiQuestion(preset);
                      void runAdminAi(preset);
                    }}
                  >
                    {preset}
                  </button>
                ))}
              </div>

              {aiData ? (
                <div className="stack">
                  <div className="admin-ai-summary">
                    <small className="ai-engine-tag">{aiData.engine}</small>
                    <p style={{ margin: "4px 0 0" }}>{aiData.executiveSummary}</p>
                    {aiData.answer && (
                      <div className="admin-ai-answer">
                        <b>AI Answer:</b> {aiData.answer}
                      </div>
                    )}
                  </div>

                  {aiData.priorities.length > 0 && (
                    <div className="admin-ai-grid">
                      {aiData.priorities.map((pri) => (
                        <div
                          key={pri.id}
                          className={`admin-priority-card sev-${pri.severity}`}
                        >
                          <div className="row between wrap" style={{ gap: 6 }}>
                            <b>{pri.title}</b>
                            <span
                              className={
                                "inv-badge " +
                                (pri.severity === "critical"
                                  ? "out"
                                  : pri.severity === "warning"
                                    ? "low"
                                    : "blue-tint")
                              }
                            >
                              {pri.severity}
                            </span>
                          </div>
                          <small>{pri.detail}</small>
                          <button
                            type="button"
                            className="outline blue-tint"
                            onClick={() => jumpToPriority(pri.targetTab, pri.filterHint)}
                          >
                            {pri.actionLabel} →
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {aiData.anomalies.length > 0 && (
                    <div className="stack">
                      <b className="row" style={{ gap: 6, fontSize: 13 }}>
                        <AlertTriangle size={15} />
                        <span>Detected Anomalies &amp; Security Checks ({aiData.anomalies.length})</span>
                      </b>
                      <div className="admin-anomaly-list">
                        {aiData.anomalies.map((an) => (
                          <div key={an.id} className="admin-anomaly-row">
                            <div className="row between wrap" style={{ gap: 6 }}>
                              <span className="inv-badge warning">{an.kind}</span>
                              {an.storeCode && <span className="pill">{an.storeCode}</span>}
                            </div>
                            <small>
                              <b>{an.detail}</b> — {an.recommendation}
                            </small>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <small>
                  Tap <b>Refresh Brief</b> or ask a question above to analyze stores, disputes, lockouts, and ledger exceptions.
                </small>
              )}

              {evalData && (
                <div className="stack admin-eval-section">
                  <div className="row between wrap" style={{ gap: 8 }}>
                    <div>
                      <b>AI Models &amp; Agents Evaluation Benchmark</b>
                      <small style={{ display: "block" }}>
                        Model: <b>{evalData.configuredModel}</b> · Vision:{" "}
                        <b>{evalData.visionModel}</b> · Gemini Key:{" "}
                        <b>{evalData.liveGeminiKeyConfigured ? "Live API Active" : "Deterministic Fallback Mode"}</b>
                      </small>
                    </div>
                    <span
                      className={
                        "inv-badge " + (evalData.passedAgents === evalData.totalAgents ? "ok" : "low")
                      }
                    >
                      {evalData.passedAgents}/{evalData.totalAgents} Passed · {evalData.overallScore}% ({evalData.totalLatencyMs} ms)
                    </span>
                  </div>
                  <div className="admin-eval-grid">
                    {evalData.results.map((r) => (
                      <div key={r.id} className="admin-eval-card">
                        <div className="row between wrap" style={{ gap: 6 }}>
                          <b style={{ fontSize: 13 }}>{r.agentName}</b>
                          <span className={"inv-badge " + (r.passed ? "ok" : "out")}>
                            {r.passed ? `PASS · ${r.score}%` : `FAIL · ${r.score}%`}
                          </span>
                        </div>
                        <small>
                          <code>{r.endpoint}</code> · {r.engineUsed} ({r.latencyMs} ms)
                        </small>
                        <small>{r.useCase}</small>
                        <div className="admin-vet-checks">
                          {r.checks.map((ch) => (
                            <small key={ch.label} className={ch.ok ? "vet-ok" : "vet-warn"}>
                              {ch.ok ? "✓" : "✗"} {ch.label}: {ch.detail}
                            </small>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          <nav className="row tabs merchant-tabs admin-tabs">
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
            <div className="stack">
              <div className="admin-filter-bar">
                <div className="admin-search-wrap">
                  <Search size={15} />
                  <input
                    value={appQuery}
                    onChange={(e) => setAppQuery(e.target.value)}
                    placeholder="Search shop, owner, locality, PIN, phone..."
                  />
                </div>
                <div className="admin-pill-row">
                  {(["All", "Pending", "Approved", "Rejected"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={"pill-btn" + (appFilter === f ? " active" : "")}
                      onClick={() => setAppFilter(f)}
                    >
                      {f} (
                      {f === "All"
                        ? applications.length
                        : applications.filter((a) => a.status === f).length}
                      )
                    </button>
                  ))}
                  {pendingApps > 0 && (
                    <button
                      type="button"
                      className="outline blue-tint"
                      disabled={aiBusy}
                      onClick={() => void runAdminAi("Pending applications", false)}
                    >
                      <Sparkles size={13} />
                      <span>{aiBusy ? "Vetting..." : "AI Vet Pending"}</span>
                    </button>
                  )}
                </div>
              </div>
              <div className="board">
                {filteredApps.map((app) => {
                  const vet = aiData?.pendingVetting?.find((v) => v.appId === app.id);
                  return (
                    <div key={app.id} className="card stack">
                      <div className="row between wrap">
                        <b>{app.shopName}</b>
                        <span
                          className={
                            "inv-badge " +
                            (app.status === "Approved"
                              ? "ok"
                              : app.status === "Rejected"
                                ? "out"
                                : "low")
                          }
                        >
                          {app.status}
                        </span>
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
                      {vet && (
                        <div className="admin-vet-box stack">
                          <div className="row between wrap" style={{ gap: 6 }}>
                            <b style={{ fontSize: 12.5 }}>
                              AI KYC Score: {vet.score}%
                            </b>
                            <span
                              className={
                                "inv-badge " +
                                (vet.recommendation === "Approve"
                                  ? "ok"
                                  : vet.recommendation === "Caution"
                                    ? "out"
                                    : "low")
                              }
                            >
                              {vet.recommendation}
                            </span>
                          </div>
                          <div className="admin-vet-checks">
                            {vet.checks.map((ch) => (
                              <small key={ch.label} className={ch.ok ? "vet-ok" : "vet-warn"}>
                                {ch.ok ? "✓" : "!"} {ch.label}: {ch.note}
                              </small>
                            ))}
                          </div>
                        </div>
                      )}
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
                        <div className="stack">
                          <input
                            maxLength={120}
                            placeholder="Optional verification / rejection reason..."
                            value={rejectReasons[app.id] || ""}
                            onChange={(e) =>
                              setRejectReasons((prev) => ({
                                ...prev,
                                [app.id]: e.target.value,
                              }))
                            }
                          />
                          <div className="merchant-card-actions-pair">
                            <button
                              className="primary"
                              onClick={() =>
                                act({ op: "approve_application", id: app.id })
                              }
                            >
                              Approve &amp; issue ID
                            </button>
                            <button
                              className="outline"
                              onClick={() =>
                                act({
                                  op: "reject_application",
                                  id: app.id,
                                  reason:
                                    rejectReasons[app.id]?.trim() ||
                                    "Incomplete verification",
                                })
                              }
                            >
                              Reject
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {!filteredApps.length && (
                  <aside>No partner applications match this view.</aside>
                )}
              </div>
            </div>
          )}

          {tab === "Stores" && (
            <div className="stack">
              <div className="admin-filter-bar">
                <div className="admin-search-wrap">
                  <Search size={15} />
                  <input
                    value={storeQuery}
                    onChange={(e) => setStoreQuery(e.target.value)}
                    placeholder="Search store name, code (PK1001), locality, PIN..."
                  />
                </div>
                <div className="admin-pill-row">
                  {(["All", "Approved", "Suspended"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      className={"pill-btn" + (storeFilter === f ? " active" : "")}
                      onClick={() => setStoreFilter(f)}
                    >
                      {f} (
                      {f === "All"
                        ? stores.length
                        : stores.filter((st) => st.status === f).length}
                      )
                    </button>
                  ))}
                </div>
              </div>
              <label className="admin-audit-reason-field">
                Audit reason for inspection / status changes
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={150}
                />
              </label>
              <div className="board">
                {filteredStores.map((st) => (
                  <div key={st.id} className="card stack">
                    <div className="row between wrap">
                      <div className="row wrap" style={{ gap: 6 }}>
                        <b>{st.name}</b>{" "}
                        <span className="pill">{st.code}</span>
                      </div>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <span
                          className={
                            "inv-badge " +
                            (st.status === "Suspended" ? "out" : "ok")
                          }
                        >
                          {st.status}
                        </span>
                        {st.paused && <span className="inv-badge low">Paused</span>}
                      </div>
                    </div>
                    <small>
                      {st.locality} · {st.postalCode} · {st.open}:00–{st.close}:00
                      {st.settlementUpi ? ` · UPI ${st.settlementUpi}` : ""}
                    </small>
                    <small>{st.address}</small>
                    <div className="admin-store-actions">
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
                        Merchant Portal ↗
                      </button>
                      <button
                        type="button"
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
                        Inspect
                      </button>
                      <button
                        type="button"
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
                      <button
                        type="button"
                        className="outline blue-tint"
                        onClick={() =>
                          setShowStorePw((prev) => ({
                            ...prev,
                            [st.id]: !prev[st.id],
                          }))
                        }
                      >
                        {showStorePw[st.id] ? "Hide PW" : "Reset PW"}
                      </button>
                    </div>
                    {showStorePw[st.id] && (
                      <form
                        className="stack admin-pw-drawer"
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
                              setShowStorePw((p) => ({ ...p, [st.id]: false }));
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
                            placeholder={`Strong ${st.name} password (8+ chars, A-Z, 0-9, !@#)`}
                            value={storePwEdit[st.id] || ""}
                            onChange={(e) =>
                              setStorePwEdit((p) => ({ ...p, [st.id]: e.target.value }))
                            }
                          />
                          <button type="submit" className="outline blue-tint">
                            Set password
                          </button>
                        </div>
                        <PasswordStrength password={storePwEdit[st.id] || ""} />
                      </form>
                    )}
                  </div>
                ))}
                {!filteredStores.length && (
                  <aside>No stores match your filter.</aside>
                )}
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
              <div className="admin-filter-bar">
                <div className="admin-search-wrap">
                  <Search size={15} />
                  <input
                    value={ticketQuery}
                    onChange={(e) => setTicketQuery(e.target.value)}
                    placeholder="Search ticket ID, store, phone, order, subject..."
                  />
                </div>
                <div className="admin-pill-row">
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
                      className={"pill-btn" + (ticketFilter === f ? " active" : "")}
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
                                  setTriageMeta((prev) => ({
                                    ...prev,
                                    [t.id]: {
                                      engine: data.engine || "AI Triage",
                                      suggestedAction: data.suggestedAction || "reply",
                                    },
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
                      {triageMeta[t.id] && (
                        <small className="admin-triage-hint">
                          <CheckCircle2 size={13} />
                          <span>
                            {triageMeta[t.id].engine} · Recommended next step:{" "}
                            <b>{triageMeta[t.id].suggestedAction.replace("_", " ")}</b>
                          </span>
                        </small>
                      )}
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
              {s.securityPosture && (
                <div className="card stack">
                  <div className="row between wrap" style={{ gap: 8 }}>
                    <div className="stack-tight">
                      <b>Enterprise Security Posture</b>
                      <small>
                        Cryptographic session hashing, AES-256-GCM 2FA storage, CSRF/XSS shields &amp; credential controls
                      </small>
                    </div>
                    <span
                      className={
                        "inv-badge " +
                        (s.securityPosture.scorePct >= 85
                          ? "ok"
                          : s.securityPosture.scorePct >= 65
                            ? "low"
                            : "out")
                      }
                    >
                      {s.securityPosture.scorePct}% Hardened
                    </span>
                  </div>
                  <div className="admin-metric-row">
                    {s.securityPosture.checks.map((chk) => (
                      <div key={chk.id} className="metric-box">
                        <span className={"inv-badge " + (chk.ok ? "ok" : "low")}>
                          {chk.ok ? "Active ✓" : "Action Needed"}
                        </span>
                        <b>{chk.label}</b>
                        <small>{chk.detail}</small>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              <div className="admin-filter-bar">
                <div className="admin-search-wrap">
                  <Search size={15} />
                  <input
                    value={compQuery}
                    onChange={(e) => setCompQuery(e.target.value)}
                    placeholder="Search alert title, actor, IP, store, category..."
                  />
                </div>
                <div className="row between wrap" style={{ gap: 8 }}>
                  <div className="admin-pill-row">
                    {(["Open", "critical", "warning", "All"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        className={"pill-btn" + (compFilter === f ? " active" : "")}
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
                    Export CSV ↗
                  </button>
                </div>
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
                {filteredCompliance.map((c) => (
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
                    <small className="admin-ai-advice">
                      AI guidance: {complianceAdvice(c.category)}
                    </small>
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
                {!filteredCompliance.length && (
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
            <div className="stack">
              {s.statement && (
                <div className="stat-strip stat-strip-4 admin-settle-kpis">
                  <div className="stat-tile tile-blue">
                    <strong>{money(s.statement.captures)}</strong>
                    <span>Captures</span>
                  </div>
                  <div className="stat-tile">
                    <strong>{money(s.statement.counter)}</strong>
                    <span>Counter receipts</span>
                  </div>
                  <div className="stat-tile">
                    <strong>{money(s.statement.refunds)}</strong>
                    <span>Refunds</span>
                  </div>
                  <div className="stat-tile tile-indigo">
                    <strong>{money(s.statement.netSettlement)}</strong>
                    <span>Net volume</span>
                  </div>
                </div>
              )}

              <div className="admin-filter-bar">
                <div className="admin-search-wrap">
                  <Search size={15} />
                  <input
                    value={ledgerQuery}
                    onChange={(e) => setLedgerQuery(e.target.value)}
                    placeholder="Search order ID, store ID, method, UTR..."
                  />
                </div>
                <div className="row between wrap" style={{ gap: 8 }}>
                  <div className="admin-pill-row">
                    {(["All", "Exceptions", "Captured", "Refund"] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        className={"pill-btn" + (ledgerFilter === f ? " active" : "")}
                        onClick={() => setLedgerFilter(f)}
                      >
                        {f === "Exceptions" ? `Exceptions (${exceptionsCount})` : f}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="outline blue-tint"
                    disabled={aiBusy}
                    onClick={() => void runAdminAi("Payment exceptions")}
                  >
                    <Sparkles size={13} />
                    <span>AI Ledger Check</span>
                  </button>
                </div>
              </div>

              <div className="card stack">
                <h2>Platform settlement ledger</h2>
                <div className="admin-ledger-list">
                  {filteredLedger.slice(0, 40).map((l) => (
                    <div key={l.id} className="admin-ledger-row">
                      <div className="stack" style={{ gap: 3 }}>
                        <div className="row wrap" style={{ gap: 6 }}>
                          <b>{l.orderId}</b>
                          <span className="pill">{l.storeId}</span>
                          <span
                            className={
                              "inv-badge " +
                              (l.status === "Failed"
                                ? "out"
                                : l.status === "Pending"
                                  ? "low"
                                  : l.status === "Captured"
                                    ? "ok"
                                    : "blue-tint")
                            }
                          >
                            {l.kind} · {l.status}
                          </span>
                        </div>
                        <small>
                          {time(l.createdAt)} · {l.method} · <b>{money(l.amount)}</b>
                          {l.providerRef ? ` · Ref ${l.providerRef}` : ""}
                        </small>
                      </div>
                      {(l.status === "Failed" || l.status === "Pending") && (
                        <button
                          type="button"
                          className="outline"
                          onClick={() => act({ op: "reconcile_ledger", id: l.id })}
                        >
                          Reconcile
                        </button>
                      )}
                    </div>
                  ))}
                  {!filteredLedger.length && (
                    <aside>No ledger entries match this filter.</aside>
                  )}
                </div>
              </div>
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
              <div className="admin-search-wrap">
                <Search size={15} />
                <input
                  value={auditQuery}
                  onChange={(e) => setAuditQuery(e.target.value)}
                  placeholder="Filter audit trail by actor, action, store, or reason..."
                />
              </div>
              <div className="card stack">
                <h2>Audit trail ({filteredAudits.length})</h2>
                <div className="admin-ledger-list">
                  {filteredAudits.map((a) => (
                    <div key={a.id} className="admin-audit-row">
                      <div className="row between wrap" style={{ gap: 6 }}>
                        <b>
                          {a.action} · {a.target}
                        </b>
                        <span className="pill">{a.storeId}</span>
                      </div>
                      <small>
                        {time(a.createdAt)} · {a.actorRole} ({a.actorId}) — {a.reason}
                      </small>
                    </div>
                  ))}
                </div>
                {!filteredAudits.length && <aside>No audit events match your search.</aside>}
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
