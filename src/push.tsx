import React, { useEffect, useState } from "react";
import { Bell, BellOff, BellRing } from "lucide-react";
import { useApp } from "./shared";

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

export function PhonePushControl({
  roleLabel = "customer",
  compact = false,
}: {
  roleLabel?: "customer" | "merchant" | "admin";
  compact?: boolean;
}) {
  const { state: s, act, notice } = useApp();
  const [busy, setBusy] = useState(false);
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
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        notice(
          perm === "denied"
            ? "Notifications are blocked in browser settings. Allow them from the address bar settings icon."
            : "Notification permission dismissed",
          true,
        );
        return;
      }
      let pubKey = s.auth?.vapidPublicKey || "";
      if (!pubKey) {
        const res = await fetch("/api/push/vapid");
        const data = await res.json();
        pubKey = data?.publicKey || "";
      }
      if (!pubKey) {
        notice("Push notifications are still starting up. Retry in a second.", true);
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pubKey),
        });
      }
      await act({ op: "push_subscribe", subscription: sub.toJSON() }, () => {
        setSubscribed(true);
        notice("Phone notifications enabled! Order updates will appear on your lock screen.");
      });
    } catch (err: any) {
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
      notice("Phone notifications turned off for this device");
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
          notice("Test notification sent! Check your phone notification tray.");
        } else {
          notice("No active push subscription found on this device. Tap Enable again.", true);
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
              ? "Admin Phone Alerts"
              : roleLabel === "merchant"
                ? "Merchant Phone Notifications"
                : "Phone Lock-Screen Alerts"}
          </b>
        </span>
        <span className={"inv-badge " + (subscribed ? "ok" : "low")}>
          {subscribed ? "Active ✓" : permission === "denied" ? "Blocked" : "Off"}
        </span>
      </div>
      <small>
        {roleLabel === "admin"
          ? "Get mobile alerts for new store applications, customer disputes, brute-force lockouts, payment exceptions, & escalated tickets."
          : roleLabel === "merchant"
            ? "Get mobile alerts when new orders, grocery lists, UPI payments, or customer updates arrive — even with the tab closed."
            : "Get real phone alerts when your order is kept, packed, ready (with Pickup PIN), paid, delivered, or cancelled — even when the browser is closed."}
      </small>
      {iosTip ? (
        <small className="auth-warn-note">
          On iPhone / iPad: tap <b>Share → Add to Home Screen</b> first, then open NeKi from your Home Screen to enable lock-screen alerts.
        </small>
      ) : permission === "denied" ? (
        <small className="auth-warn-note">
          Notifications are currently blocked for this site. Tap the tune/lock icon in your browser address bar → <b>Permissions → Notifications → Allow</b>.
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
            <span>{busy ? "Enabling..." : "Enable phone notifications"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
