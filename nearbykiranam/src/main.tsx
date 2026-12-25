import React, { useEffect, useState, useRef, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import {
  Context,
  isAdmin,
  isApply,
  merchant,
  State,
  QR,
  Pop,
} from "./shared";
import { CheckCircle2, CircleAlert } from "lucide-react";
import { PartnerApplyPage } from "./Discovery";
import "@fontsource-variable/outfit/index.css";
import "@fontsource-variable/manrope/index.css";
import "./style.css";

const Shop = lazy(() => import("./Shop"));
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
  const pathMatch = location.pathname.match(/^\/store\/([A-Za-z0-9_-]+)/);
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
    if (!merchant && !isAdmin && !isApply) {
      const url = idOrCode ? "/store/" + encodeURIComponent(idOrCode) : "/";
      history.replaceState(null, "", url);
    }
    refresh(true);
  }

  useEffect(() => {
    refresh();
    const params = new URLSearchParams({ role: roleHeader });
    if (storeRef.current) params.set("store", storeRef.current);
    const stream = new EventSource("/api/events?" + params.toString());
    const update = () => {
      if (!document.hidden && !lock.current) refresh();
    };
    stream.onmessage = update;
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

  async function act(a: Record<string, unknown>, success?: (r: any) => void) {
    if (lock.current) return;
    lock.current = true;
    B(true);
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
      if (!r.ok) {
        notice(d.message || "Please try again", true);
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
    if (location.pathname !== "/auth/callback") return;
    const params = new URLSearchParams(location.hash.replace(/^#/, ""));
    const accessToken = params.get("access_token");
    if (!accessToken) {
      history.replaceState(null, "", "/");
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
        history.replaceState(null, "", "/");
      }
    });
  }, []);

  const toast = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = toast.current;
    if (msg && el) el.showPopover?.();
  }, [msg, busy]);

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
              ) : (
                <Shop />
              )}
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
                    history.replaceState(null, "", "/");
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
                            history.replaceState(null, "", "/");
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
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
