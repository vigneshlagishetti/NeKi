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
              <small>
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
      <a href="/apply">Own a kiranam? Apply to join NeKi ↗</a>
    </div>
  );
}

export function SupportPanel() {
  const { state, act } = useApp();
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [orderId, setOrderId] = useState("");
  const tickets = state.tickets || [];

  return (
    <div className="stack">
      {!state.user ? (
        <aside>Sign in to open a support ticket with this store or platform support.</aside>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            act(
              { op: "create_ticket", subject, message, orderId },
              () => {
                setSubject("");
                setMessage("");
                setOrderId("");
              },
            );
          }}
        >
          <label>
            Order reference (optional)
            <select
              value={orderId}
              onChange={(e) => setOrderId(e.target.value)}
            >
              <option value="">General store question</option>
              {state.orders.map((o) => (
                <option key={o.id} value={o.id}>
                  #{o.id} · {o.status}
                </option>
              ))}
            </select>
          </label>
          <label>
            Subject
            <input
              required
              maxLength={90}
              placeholder="Missing item, refund or pickup question"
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
          <b>Your tickets</b>
          {tickets.map((t) => (
            <div key={t.id} className="card stack">
              <div className="row between">
                <b>
                  {t.id} · {t.subject}
                </b>
                <span className="pill">{t.status}</span>
              </div>
              <small>
                {t.storeName || t.storeId}
                {t.orderId ? " · #" + t.orderId : ""}
              </small>
              <p>{t.message}</p>
            </div>
          ))}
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
      <div className="card stack">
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
              in at <a href="/merchant">/merchant</a> with your mobile number.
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
