import React from "react";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  MapPin,
  QrCode,
  ScanLine,
  Store,
} from "lucide-react";
import { Auth, Brand, customerPath, portalLinkProps, SiteFooter, useApp } from "./shared";
import { InstallAppButton, NotificationPromptBanner } from "./push";
import { time } from "./model";

export default function CustomerLogin() {
  const { state: s, selectStore, act } = useApp();
  const storeName = s.store?.name || "Pooja Kiranam";
  const storeCode = s.store?.code || "PK1001";
  const storeUrl = s.store?.code
    ? customerPath("/store/" + encodeURIComponent(s.store.code))
    : customerPath("/");
  const first = s.store?.status === "Suspended" ? undefined : s.slots?.[0];
  const mins = first ? Math.ceil((first - Date.now()) / 60000) : 0;
  const eta =
    s.store?.status === "Suspended"
      ? "Store suspended"
      : !first
        ? "Orders paused"
        : mins <= 30
          ? "Pickup in " + mins + " min"
          : "Pickup " + time(first);

  return (
    <>
      <header className="login-header">
        <div className="wrap row bar">
          <Brand />
          <div className="shopname">
            <MapPin />
            <span>
              {storeName}
              <small>{eta}</small>
            </span>
          </div>
          <div className="row wrap login-top-links">
            <InstallAppButton
              roleLabel="customer"
              className="outline login-top-btn"
            />
            {s.user && (
              <a className="outline login-top-btn" href={storeUrl}>
                <Store size={15} />
                <span>Open store</span>
              </a>
            )}
            <a className="outline login-top-btn" href={customerPath("/apply")}>
              Open a shop ↗
            </a>
            <a
              className="outline login-top-btn"
              href="/merchant/"
              {...portalLinkProps("/merchant")}
            >
              Merchant login ↗
            </a>
          </div>
        </div>
      </header>

      <main className="wrap shop login-page">
        <NotificationPromptBanner roleLabel="customer" />
        <div className="login-shell">
          <section className="login-welcome">
            <div className="welcome-badge">
              <span className="dot" />
              <span>{storeName.toUpperCase()} · {storeCode}</span>
            </div>
            <h1>
              Skip the queue.
              <br />
              Pick up <em>happy.</em>
            </h1>
            <p className="welcome-sub">
              Your neighbourhood kirana, online. Order groceries in seconds and
              collect your packed bag cleanly at {storeName}.
            </p>

            <div className="welcome-points">
              <div className="welcome-point">
                <span className="point-icon">
                  <QrCode size={18} />
                </span>
                <div>
                  <b>Fast Counter Pickup Pass</b>
                  <small>Show your QR code &amp; 6-digit PIN when ready</small>
                </div>
              </div>
              <div className="welcome-point">
                <span className="point-icon">
                  <ScanLine size={18} />
                </span>
                <div>
                  <b>Upload Handwritten Grocery Lists</b>
                  <small>Snap your list photo and match live shelf stock</small>
                </div>
              </div>
              <div className="welcome-point">
                <span className="point-icon">
                  <ClipboardList size={18} />
                </span>
                <div>
                  <b>Zero-Fee UPI or Counter Pay</b>
                  <small>Pay directly to the store or settle at pickup</small>
                </div>
              </div>
            </div>

            {s.stores && s.stores.length > 1 && (
              <label className="welcome-store-picker">
                <span>Shopping store</span>
                <select
                  aria-label="Choose store"
                  value={s.store?.id || "pooja"}
                  onChange={(e) => selectStore(e.target.value)}
                >
                  {s.stores.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name} ({st.code})
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>

          <section className="card login-portal-card" aria-label="Customer login">
            {s.user ? (
              <div className="stack login-signedin-box">
                <div className="row between wrap">
                  <span className="inv-badge ok">
                    <CheckCircle2 size={14} /> Signed in
                  </span>
                  <span className="pill">{storeCode}</span>
                </div>
                <h2>Welcome back, {s.user.name || "Customer"}!</h2>
                <small>Mobile: {s.user.phone} · Active customer session</small>
                <a className="primary login-cta-link" href={storeUrl}>
                  <span>Continue to {storeName}</span>
                  <ArrowRight size={17} />
                </a>
                <button
                  type="button"
                  className="outline"
                  onClick={() => act({ op: "logout" })}
                >
                  Sign out or switch account
                </button>
              </div>
            ) : (
              <Auth
                after={() => {
                  location.href = storeUrl;
                }}
              />
            )}
            <div className="login-portal-footer row between wrap">
              <small>Managing a store?</small>
              <div className="row wrap">
                <a href="/merchant/" {...portalLinkProps("/merchant")}>Merchant Portal ↗</a>
                <a href="/admin/" {...portalLinkProps("/admin")}>Admin ↗</a>
              </div>
            </div>
          </section>
        </div>

        <SiteFooter storeLabel={`${storeName} (${storeCode})`} />
      </main>
    </>
  );
}
