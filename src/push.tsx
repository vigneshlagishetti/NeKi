import React, { useEffect, useState } from "react";
import { Bell, BellOff, BellRing, Volume2, VolumeX, X } from "lucide-react";
import { useApp } from "./shared";

export function isSoundEnabled(): boolean {
  try {
    return localStorage.getItem("neki:sound") !== "off";
  } catch {
    return true;
  }
}

export function playNotificationChime(urgent = false): void {
  if (typeof window === "undefined" || !isSoundEnabled()) return;
  try {
    const AudioCtx =
      window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = urgent ? [660, 880, 990] : [587.33, 880];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      gain.gain.setValueAtTime(0.001, now + i * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.26);
    });
    setTimeout(() => ctx.close().catch(() => {}), 800);
  } catch {
    // Browser blocked autoplay audio before user gesture; ignore silently.
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) {
    out[i] = raw.charCodeAt(i);
  }
  return out;
}

function isIosBrowserNotStandalone(): boolean {
  if (typeof navigator === "undefined") return false;
  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone =
    window.matchMedia?.("(display-mode: standalone)").matches ||
    Boolean((navigator as any).standalone);
  return isIos && !standalone;
}

export async function showLocalBrowserNotification(payload: {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  requireInteraction?: boolean;
}): Promise<void> {
  if (
    typeof window === "undefined" ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted" ||
    !document.hidden
  ) {
    return;
  }
  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.ready;
      const existingSub = await reg.pushManager?.getSubscription().catch(() => null);
      if (existingSub) {
        // Web Push already delivers background OS notifications via sw.js without duplicates.
        return;
      }
      await reg.showNotification(payload.title, {
        body: payload.body,
        icon: "/192.png",
        badge: "/192.png",
        tag: payload.tag || "neki-update",
        requireInteraction: Boolean(payload.requireInteraction),
        data: { url: payload.url || "/" },
      });
      return;
    }
    const n = new Notification(payload.title, {
      body: payload.body,
      icon: "/192.png",
      tag: payload.tag || "neki-update",
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Non-fatal fallback
  }
}

async function subscribeBrowserPush(
  act: (
    a: Record<string, unknown>,
    success?: (r: any) => void,
    onError?: (err: any) => void,
  ) => Promise<void>,
  vapidPublicKey?: string,
): Promise<boolean> {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") {
    throw new Error(
      perm === "denied"
        ? "Notifications are blocked in browser settings. Allow them from the address bar icon."
        : "Notification permission was dismissed",
    );
  }
  let pubKey = vapidPublicKey || "";
  if (!pubKey) {
    const res = await fetch("/api/push/vapid");
    const data = await res.json();
    pubKey = data?.publicKey || "";
  }
  if (!pubKey) {
    throw new Error("Push notifications are starting up. Retry in a second.");
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(pubKey),
    });
  }
  let ok = false;
  await act({ op: "push_subscribe", subscription: sub.toJSON() }, () => {
    ok = true;
  });
  return ok;
}

export function NotificationPromptBanner({
  roleLabel = "customer",
}: {
  roleLabel?: "customer" | "merchant" | "admin";
}) {
  const { state: s, act, notice } = useApp();
  const [dismissed, setDismissed] = useState(
    () =>
      typeof sessionStorage !== "undefined" &&
      sessionStorage.getItem("neki:push-banner-dismissed") === "1",
  );
  const [busy, setBusy] = useState(false);
  const [perm, setPerm] = useState<NotificationPermission>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "default",
  );
  const supported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const signedIn =
    roleLabel === "admin"
      ? Boolean(s.admin)
      : roleLabel === "merchant"
        ? s.staff
        : Boolean(s.user);

  if (!signedIn || !supported || dismissed || perm !== "default") {
    return null;
  }

  return (
    <aside className="notify-prompt-banner row between wrap" role="region" aria-label="Enable notifications">
      <div className="row">
        <span className="notify-banner-ic">
          <BellRing size={17} />
        </span>
        <div className="stack-tight">
          <b>Get instant browser &amp; phone alerts</b>
          <small>
            {roleLabel === "admin"
              ? "Disputes, escalations, store applications, & compliance alerts even when closed."
              : roleLabel === "merchant"
                ? "New orders, grocery lists, UPI payments, & customer tickets on desktop and mobile."
                : "Order kept, packed, ready (Pickup PIN), paid, delivered, tickets & restock alerts."}
          </small>
        </div>
      </div>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const ok = await subscribeBrowserPush(act, s.auth?.vapidPublicKey);
              setPerm(Notification.permission);
              if (ok) {
                notice(
                  "Browser & phone notifications enabled! Alerts will arrive even when this tab is closed.",
                );
              }
            } catch (err: any) {
              setPerm(Notification.permission);
              notice(err?.message || "Could not enable notifications", true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Enabling…" : "Enable notifications"}
        </button>
        <button
          type="button"
          className="icon"
          aria-label="Dismiss notification prompt"
          onClick={() => {
            sessionStorage.setItem("neki:push-banner-dismissed", "1");
            setDismissed(true);
          }}
        >
          <X size={16} />
        </button>
      </div>
    </aside>
  );
}

export function PhonePushControl({
  roleLabel = "customer",
  compact = false,
}: {
  roleLabel?: "customer" | "merchant" | "admin";
  compact?: boolean;
}) {
  const { state: s, act, notice } = useApp();
  const [busy, setBusy] = useState(false);
  const [soundOn, setSoundOn] = useState(() => isSoundEnabled());
  const [subscribed, setSubscribed] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission>(() =>
    typeof Notification !== "undefined" ? Notification.permission : "default",
  );
  const supported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;
  const signedIn =
    roleLabel === "admin"
      ? Boolean(s.admin)
      : roleLabel === "merchant"
        ? s.staff
        : Boolean(s.user);

  useEffect(() => {
    if (!supported || !signedIn) {
      setSubscribed(false);
      return;
    }
    setPermission(Notification.permission);
    let cancelled = false;
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then((sub) => {
        if (cancelled) return;
        const active = Boolean(sub);
        setSubscribed(active);
        if (active && sub && Notification.permission === "granted") {
          const identityKey =
            roleLabel === "admin"
              ? s.adminId
              : roleLabel === "merchant"
                ? s.store?.id
                : s.user?.phone;
          const syncKey = `neki:push:${roleLabel}:${identityKey}`;
          if (!sessionStorage.getItem(syncKey)) {
            sessionStorage.setItem(syncKey, "1");
            act({ op: "push_subscribe", subscription: sub.toJSON() }, () => {});
          }
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [supported, signedIn, roleLabel, s.adminId, s.store?.id, s.user?.phone]);

  if (!signedIn) return null;

  async function enable() {
    if (!supported) {
      notice("This browser does not support Web Push notifications", true);
      return;
    }
    setBusy(true);
    try {
      const ok = await subscribeBrowserPush(act, s.auth?.vapidPublicKey);
      setPermission(Notification.permission);
      if (ok) {
        setSubscribed(true);
        notice(
          "Browser & phone notifications enabled! Alerts arrive even when this tab is closed.",
        );
      }
    } catch (err: any) {
      setPermission(Notification.permission);
      notice(err?.message || "Could not enable notifications", true);
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!supported) return;
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await act({ op: "push_unsubscribe", endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setSubscribed(false);
      notice("Browser & phone notifications turned off for this device");
    } catch {
      notice("Could not disable notifications cleanly", true);
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    try {
      await act({ op: "push_test" }, (res) => {
        if ((res?.sent || 0) > 0) {
          notice("Test notification sent! Check your desktop or phone notifications.");
        } else {
          notice(
            "No active push subscription found on this device. Tap Enable again.",
            true,
          );
        }
      });
    } finally {
      setBusy(false);
    }
  }

  const iosTip = isIosBrowserNotStandalone() && !supported;

  return (
    <div className={"card stack " + (compact ? "" : "mfa-card")}>
      <div className="row between wrap">
        <span className="row">
          <BellRing size={16} />
          <b>
            {roleLabel === "admin"
              ? "Admin Browser & Phone Alerts"
              : roleLabel === "merchant"
                ? "Merchant Browser & Phone Alerts"
                : "Browser & Phone Notifications"}
          </b>
        </span>
        <span className={"inv-badge " + (subscribed ? "ok" : "low")}>
          {subscribed ? "Active ✓" : permission === "denied" ? "Blocked" : "Off"}
        </span>
      </div>
      <small>
        {roleLabel === "admin"
          ? "Receive alerts on desktop browsers & mobile phones for partner applications, customer disputes, lockouts, payment exceptions, & escalated tickets."
          : roleLabel === "merchant"
            ? "Receive alerts on desktop browsers & mobile phones for new orders, grocery lists, UPI payments, & customer tickets — even with the tab closed."
            : "Receive alerts on desktop browsers & mobile phones when your order is kept, packed, ready (Pickup PIN), paid, delivered, cancelled, or restocked — even when closed."}
      </small>
      {iosTip ? (
        <small className="auth-warn-note">
          On iPhone / iPad: tap <b>Share → Add to Home Screen</b> first, then open NeKi from your Home Screen to enable lock-screen alerts.
        </small>
      ) : permission === "denied" ? (
        <small className="auth-warn-note">
          Notifications are blocked for this site. Click the tune/lock icon in your browser address bar → <b>Permissions → Notifications → Allow</b>.
        </small>
      ) : subscribed ? (
        <div className="row wrap">
          <button
            type="button"
            className="outline blue-tint"
            disabled={busy}
            onClick={sendTest}
          >
            <Bell size={15} />
            <span>Send test alert</span>
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => {
              const next = !soundOn;
              localStorage.setItem("neki:sound", next ? "on" : "off");
              setSoundOn(next);
              if (next) playNotificationChime(false);
              notice(next ? "Notification chime enabled" : "Notification chime muted");
            }}
          >
            {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{soundOn ? "Sound On" : "Muted"}</span>
          </button>
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={disable}
          >
            <BellOff size={15} />
            <span>Turn off</span>
          </button>
        </div>
      ) : (
        <div className="row wrap">
          <button
            type="button"
            className="primary"
            disabled={busy || !supported}
            onClick={enable}
          >
            <BellRing size={15} />
            <span>{busy ? "Enabling..." : "Enable browser & phone alerts"}</span>
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => {
              const next = !soundOn;
              localStorage.setItem("neki:sound", next ? "on" : "off");
              setSoundOn(next);
              if (next) playNotificationChime(false);
              notice(next ? "Notification chime enabled" : "Notification chime muted");
            }}
          >
            {soundOn ? <Volume2 size={15} /> : <VolumeX size={15} />}
            <span>{soundOn ? "Sound On" : "Muted"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
