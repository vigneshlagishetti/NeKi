import React, { useEffect, useState, useRef, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  AutoMediaPermissionRequester,
  Context,
  customerPath,
  isAdmin,
  isApply,
  isLogin,
  merchant,
  routePath,
  State,
  QR,
  Pop,
} from "./shared";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { PartnerApplyPage } from "./Discovery";
import { AutoNotificationRequester } from "./push";
import "@fontsource-variable/outfit/index.css";
import "@fontsource-variable/manrope/index.css";
import "./style.css";

const Shop = lazy(() => import("./Shop"));
const CustomerLogin = lazy(() => import("./CustomerLogin"));
const Merchant = lazy(() => import("./Merchant"));
const Admin = lazy(() => import("./Admin"));

class ViewBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed)
      return (
        <main className="merchant">
          <div className="card stack">
            <b>Page updated</b>
            <span>Refresh once to load the latest NeKi screen.</span>
            <button
              className="primary"
              onClick={() => location.reload()}
            >
              Reload page
            </button>
          </div>
        </main>
      );
    return this.props.children;
  }
}

function initialStoreFromUrl() {
  const pathMatch = location.pathname.match(/^(?:\/shop)?\/store\/([A-Za-z0-9_-]+)/);
  if (pathMatch) return pathMatch[1];
  const params = new URLSearchParams(location.search);
  const queryStore = params.get("store");
  if (queryStore) return queryStore;
  return localStorage.getItem("neki:store") || "";
}

const roleHeader = isAdmin ? "admin" : merchant ? "merchant" : "customer";

function App() {
  const [confirmation, setConfirmation] = useState<{
    title: string;
    message: string;
    action: string;
    proceed: () => void;
  }>();
  const [error, setError] = useState(false);
  const [state, set] = useState<State>(),
    [msg, M] = useState(""),
    [offline, O] = useState(false),
    [busy, B] = useState(false);
  const [storeParam, setStoreParam] = useState<string>(initialStoreFromUrl);
  const storeRef = useRef(storeParam);
  storeRef.current = storeParam;

  const tag = useRef(""),
    seq = useRef(0),
    lastRefresh = useRef(0),
    lastUserActivity = useRef(Date.now()),
    lastServerTouch = useRef(Date.now()),
    wasAuthed = useRef(false),
    intentionalLogout = useRef(false),
    noticeTimer = useRef(0),
    lock = useRef(false);
  const retry = useRef({ body: "", key: "" });

  function notice(s: string, failure = false) {
    setError(failure);
    M(s);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => M(""), 3500);
  }

  function buildHeaders() {
    const h: Record<string, string> = {
      "Content-Type": "application/json",
      "x-neki": roleHeader,
    };
    if (storeRef.current) h["x-neki-store"] = storeRef.current;
    return h;
  }

  async function refresh(force = false) {
    const id = ++seq.current;
    lastRefresh.current = Date.now();
    if (force) tag.current = "";
    try {
      const storeQ = storeRef.current
        ? "&store=" + encodeURIComponent(storeRef.current)
        : "";
      const r = await fetch(
        "/api/state?tag=" + encodeURIComponent(tag.current) + storeQ,
        { headers: buildHeaders(), signal: AbortSignal.timeout(8000) },
      );
      if (!r.ok) throw Error();
      const data = await r.json();
      if (id !== seq.current) return;
      if (!data.unchanged) {
        tag.current = data.tag;
        const nextAuthed = Boolean(data.user || data.staff || data.admin);
        if (nextAuthed) {
          wasAuthed.current = true;
          intentionalLogout.current = false;
        } else if (wasAuthed.current) {
          wasAuthed.current = false;
          if (!intentionalLogout.current) {
            notice(
              "Session expired due to inactivity. Please sign in again.",
              true,
            );
          }
          intentionalLogout.current = false;
        }
        set(data);
      }
      O(false);
    } catch {
      if (id === seq.current) O(true);
    }
  }

  function selectStore(idOrCode: string) {
    storeRef.current = idOrCode;
    setStoreParam(idOrCode);
    if (idOrCode) localStorage.setItem("neki:store", idOrCode);
    else localStorage.removeItem("neki:store");
    if (!merchant && !isAdmin && !isApply && !isLogin) {
      const url = idOrCode
        ? customerPath("/store/" + encodeURIComponent(idOrCode))
        : customerPath("/");
      history.replaceState(null, "", url);
    }
    refresh(true);
  }

  useEffect(() => {
    refresh();
    const params = new URLSearchParams({ role: roleHeader });
    if (storeRef.current) params.set("store", storeRef.current);
    const stream = new EventSource("/api/events?" + params.toString());
    const onSync = () => {
      if (!document.hidden && !lock.current) refresh();
    };
    const update = () => {
      if (
        !document.hidden &&
        !lock.current &&
        Date.now() - lastRefresh.current >= 800
      ) {
        refresh();
      }
    };
    stream.onmessage = onSync;
    stream.onopen = update;
    document.addEventListener("visibilitychange", update);
    const poll = setInterval(() => {
      if (stream.readyState !== 1 || Date.now() % 30000 < 4000) update();
    }, 4000);
    window.addEventListener("focus", update);
    return () => {
      stream.close();
      document.removeEventListener("visibilitychange", update);
      clearInterval(poll);
      window.removeEventListener("focus", update);
    };
  }, [storeParam]);

  async function act(
    a: Record<string, unknown>,
    success?: (r: any) => void,
    onError?: (err: any) => void,
  ) {
    if (lock.current) return;
    lock.current = true;
    B(true);
    lastUserActivity.current = Date.now();
    lastServerTouch.current = Date.now();
    if (a.op === "logout" || a.op === "logout_all") {
      intentionalLogout.current = true;
    }
    const body = JSON.stringify(a);
    if (retry.current.body !== body)
      retry.current = { body, key: crypto.randomUUID() };
    try {
      const payloadBody =
        storeRef.current && a.store === undefined
          ? { ...a, store: storeRef.current, key: retry.current.key }
          : { ...a, key: retry.current.key };
      const r = await fetch("/api/action", {
        method: "POST",
        headers: buildHeaders(),
        body: JSON.stringify(payloadBody),
        signal: AbortSignal.timeout(20000),
      });
      const d = await r.json();
      if (!r.ok || d?.notRegistered) {
        notice(d.message || "Please try again", true);
        onError?.(d);
        await refresh();
        return;
      }
      retry.current.body = "";
      await refresh(true);
      success?.(d);
      const feedback: Record<string, string> = {
        settings: "Store settings saved",
        product: "Inventory updated",
        import_products: "Catalog import complete",
        bulk_reprice: "Daily rates & prices saved",
        index_catalog: "Catalog Telugu & English index updated",
        quote: "Quote sent to the shopper",
        list: "List sent · Check My orders for the quote",
        list_text: "Photo text extracted and matched to shop stock",
        dismiss: "Request closed",
        logout: "Signed out",
        set_home_store: "Home Store updated",
        set_language: "Language preference saved",
        subscribe_restock: "Restock alert enabled",
        create_ticket: "Support ticket submitted",
        upsert_member: "Staff member saved",
        add_batch: "Batch recorded and stock updated",
        update_subscription: "Subscription updated",
        approve_application: "Partner store approved",
        store_status: "Store status updated",
      };
      if (merchant && a.id) {
        Object.assign(feedback, {
          accept: "Order accepted",
          ready: "Pickup alert sent",
          missed: "Marked as missed",
          propose: "Changes sent for approval",
          resolve: a.approve ? "Changes approved" : "Change request closed",
        });
      }
      const message = feedback[String(a.op)];
      if (message) notice(message + (a.id && !a.storeId ? " · #" + a.id : ""));
    } catch {
      notice("Connection lost. Check the latest status before retrying.", true);
      await refresh();
    } finally {
      lock.current = false;
      B(false);
    }
  }

  const [oauthPending, setOauthPending] = useState<{
    accessToken: string;
    name: string;
    email?: string;
    phone: string;
  }>();

  useEffect(() => {
    if (routePath === "/login") {
      const q = new URLSearchParams(location.search).get("oauth");
      if (q === "cancelled") notice("Google sign-in was cancelled", true);
      else if (q === "failed") notice("Google sign-in failed. Please try again.", true);
      else if (q === "setup") notice("Google OAuth needs Client ID & Secret configured first.", true);
    }
    if (location.pathname !== "/auth/callback") return;
    const hashParams = new URLSearchParams(location.hash.replace(/^#/, ""));
    const queryParams = new URLSearchParams(location.search);
    const accessToken =
      hashParams.get("access_token") || hashParams.get("google_token");
    if (!accessToken) {
      const errDesc =
        queryParams.get("error_description") || queryParams.get("error");
      if (errDesc) notice(errDesc, true);
      history.replaceState(null, "", customerPath("/login"));
      return;
    }
    act({ op: "login", authType: "oauth", accessToken }, (res) => {
      if (res?.needsPhone) {
        setOauthPending({
          accessToken,
          name: res.suggestedName || "",
          email: res.email,
          phone: "",
        });
      } else {
        history.replaceState(null, "", customerPath("/"));
      }
    });
  }, []);

  const isAuthed = Boolean(state?.user || state?.staff || state?.admin);
  const idleTimeoutMs = state?.auth?.idleTimeoutMs || 2 * 24 * 60 * 60 * 1000;

  useEffect(() => {
    if (!isAuthed) return;
    lastUserActivity.current = Date.now();
    lastServerTouch.current = Date.now();
    const touchServer = () => {
      fetch("/api/session/touch", {
        method: "POST",
        headers: buildHeaders(),
      })
        .then((r) => r.json())
        .then((d) => {
          if (d && d.active === false) refresh(true);
        })
        .catch(() => {});
    };
    touchServer();
    const bump = () => {
      lastUserActivity.current = Date.now();
    };
    const evs = ["pointerdown", "keydown", "touchstart", "scroll"];
    for (const ev of evs) window.addEventListener(ev, bump, { passive: true });
    const timer = setInterval(() => {
      const now = Date.now();
      const idleFor = now - lastUserActivity.current;
      if (idleFor >= idleTimeoutMs && !lock.current) {
        clearInterval(timer);
        intentionalLogout.current = true;
        act({ op: "logout" }, () => {
          notice(
            "Session expired after 2 days of inactivity. Please sign in again.",
            true,
          );
        });
        return;
      }
      if (
        idleFor < 120000 &&
        now - lastServerTouch.current >= 60000 &&
        !lock.current
      ) {
        lastServerTouch.current = now;
        touchServer();
      }
    }, 10000);
    return () => {
      clearInterval(timer);
      for (const ev of evs) window.removeEventListener(ev, bump);
    };
  }, [isAuthed, idleTimeoutMs]);

  const requireCustomerLogin =
    !isApply &&
    !isAdmin &&
    !merchant &&
    Boolean(state && !state.user) &&
    !oauthPending;

  useEffect(() => {
    if (
      requireCustomerLogin &&
      routePath !== "/login" &&
      routePath !== "/signin" &&
      location.pathname !== "/auth/callback"
    ) {
      history.replaceState(null, "", customerPath("/login"));
    }
  }, [requireCustomerLogin]);

  const toast = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = toast.current;
    if (msg && el) el.showPopover?.();
  }, [msg, busy]);

  const legal =
    routePath === "/privacy"
      ? "privacy"
      : routePath === "/terms"
        ? "terms"
        : "";
  if (legal)
    return (
      <main className="merchant stack">
        <div className="row between">
          <a href={customerPath("/login")}>← Back to NeKi</a>
          <div className="row wrap">
            <a href={customerPath("/privacy")}>Privacy Policy</a>
            <a href={customerPath("/terms")}>Terms of Service</a>
          </div>
        </div>
        <div className="card stack">
          <h1>
            {legal === "privacy"
              ? "NearbyKiranam · Privacy Policy"
              : "NearbyKiranam · Terms of Service"}
          </h1>
          {legal === "privacy" ? (
            <>
              <p>
                NearbyKiranam collects your name, email address, and 10-digit
                mobile number solely to authenticate your account, verify store
                pickup passes (QR/PIN), and send order updates.
              </p>
              <p>
                Payments via direct UPI go straight to your selected store&apos;s
                verified UPI ID. We never sell personal data to third parties.
                Support contact: lvigneshbunty789@gmail.com.
              </p>
            </>
          ) : (
            <>
              <p>
                NearbyKiranam connects local customers with neighbourhood
                kiranam shops for in-store pickup. Shoppers verify pickups at
                the store counter using their order QR code or 6-digit PIN.
              </p>
              <p>
                Misuse, automated brute-force attempts, or unauthorized store
                access will trigger security lockouts and compliance audits.
              </p>
            </>
          )}
        </div>
      </main>
    );

  const family = location.hash.startsWith("#pass=") && location.hash.slice(6);
  if (family)
    return (
      <main className="pass card">
        <h2>NeKi · Family pickup</h2>
        <QR value={family} />
        <p>Show this code at the store counter. Valid for one collection.</p>
      </main>
    );

  return (
    <>
      {msg && (
        <div
          id="notice"
          popover="manual"
          ref={toast}
          role={error ? "alert" : "status"}
          className={error ? "failure" : ""}
        >
          {error ? <CircleAlert size={19} /> : <CheckCircle2 size={19} />}
          <span>{msg}</span>
        </div>
      )}
      {offline && (
        <div className="offline">Connection lost · Reconnecting…</div>
      )}
      {busy && <div className="busy" />}
      <ViewBoundary>
        <Suspense fallback={<div className="skeleton">NeKi</div>}>
          {isApply || state ? (
            <Context.Provider
              value={{
                state: state!,
                selectStore,
                act,
                notice,
                ask: (title, message, action, proceed) =>
                  setConfirmation({ title, message, action, proceed }),
              }}
            >
              {isApply ? (
                <PartnerApplyPage />
              ) : isAdmin ? (
                <Admin />
              ) : merchant ? (
                <Merchant />
              ) : isLogin || requireCustomerLogin ? (
                <CustomerLogin />
              ) : (
                <Shop />
              )}
              <AutoNotificationRequester />
              <AutoMediaPermissionRequester />
              {confirmation && (
                <Pop
                  title={confirmation.title}
                  close={() => setConfirmation(undefined)}
                >
                  <div className="stack">
                    <p>{confirmation.message}</p>
                    <button
                      className="primary"
                      onClick={() => {
                        setConfirmation(undefined);
                        confirmation.proceed();
                      }}
                    >
                      {confirmation.action}
                    </button>
                    <button onClick={() => setConfirmation(undefined)}>
                      Go back
                    </button>
                  </div>
                </Pop>
              )}
              {oauthPending && (
                <Pop
                  title="Finish Google sign-in"
                  close={() => {
                    setOauthPending(undefined);
                    history.replaceState(null, "", customerPath("/"));
                  }}
                >
                  <form
                    className="stack"
                    onSubmit={(e) => {
                      e.preventDefault();
                      act(
                        {
                          op: "login",
                          authType: "oauth",
                          accessToken: oauthPending.accessToken,
                          name: oauthPending.name,
                          phone: oauthPending.phone,
                        },
                        (res) => {
                          if (!res?.needsPhone) {
                            setOauthPending(undefined);
                            history.replaceState(null, "", customerPath("/"));
                          }
                        },
                      );
                    }}
                  >
                    <small>
                      Signed in{oauthPending.email ? ` as ${oauthPending.email}` : ""}. Enter your mobile number once so shops can verify your pickup pass.
                    </small>
                    <label>
                      Your name
                      <input
                        required
                        maxLength={60}
                        value={oauthPending.name}
                        onChange={(e) =>
                          setOauthPending({ ...oauthPending, name: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      10-digit mobile number
                      <input
                        type="tel"
                        required
                        pattern="[6-9][0-9]{9}"
                        maxLength={10}
                        placeholder="e.g. 9876543210"
                        value={oauthPending.phone}
                        onChange={(e) =>
                          setOauthPending({ ...oauthPending, phone: e.target.value })
                        }
                      />
                    </label>
                    <button className="primary">Complete sign-in</button>
                  </form>
                </Pop>
              )}
            </Context.Provider>
          ) : (
            <div className="skeleton">NeKi</div>
          )}
        </Suspense>
      </ViewBoundary>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
if (typeof document !== "undefined") {
  const manifestHref = merchant
    ? "/merchant/manifest.webmanifest"
    : isAdmin
      ? "/admin/manifest.webmanifest"
      : "/shop/manifest.webmanifest";
  document
    .querySelector('link[rel="manifest"]')
    ?.setAttribute("href", manifestHref);
  document
    .querySelector('link[rel="icon"]')
    ?.setAttribute(
      "href",
      merchant ? "/merchant-logo.svg" : isAdmin ? "/admin-logo.svg" : "/logo.svg",
    );
}
if ("serviceWorker" in navigator) {
  const swScope = merchant ? "/merchant/" : isAdmin ? "/admin/" : "/shop/";
  const swUrl = swScope + "sw.js";
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) =>
      Promise.all(
        regs
          .filter((r) => new URL(r.scope).pathname === "/")
          .map((r) => r.unregister()),
      ),
    )
    .catch(() => {})
    .finally(() => {
      navigator.serviceWorker.register(swUrl, { scope: swScope });
    });
}
