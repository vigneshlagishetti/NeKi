import React, { useEffect, useState } from "react";
import { Bell, BellOff, BellRing, Download, Volume2, VolumeX, X } from "lucide-react";
import { useApp } from "./shared";

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e as BeforeInstallPromptEvent;
    window.dispatchEvent(new Event("neki:install-prompt-changed"));
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    window.dispatchEvent(new Event("neki:install-prompt-changed"));
  });
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("message", (event) => {
      if (event.data?.type === "neki-open" && event.data?.url) {
        window.dispatchEvent(
          new CustomEvent("neki:deep-link", { detail: String(event.data.url) }),
        );
      }
    });
  }
}

export function useNotificationDeepLink(handler: (url: URL) => void): void {
  const handlerRef = React.useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.search) {
      try {
        const current = new URL(window.location.href);
        if (
          current.searchParams.has("order") ||
          current.searchParams.has("panel") ||
          current.searchParams.has("tab") ||
          current.searchParams.has("q") ||
          current.searchParams.has("product") ||
          current.searchParams.has("ticketFilter")
        ) {
          handlerRef.current(current);
          window.history.replaceState(null, "", window.location.pathname);
        }
      } catch {
        // Ignore malformed URL
      }
    }
    const onDeepLink = (ev: Event) => {
      const raw = (ev as CustomEvent<string>).detail;
      if (!raw) return;
      try {
        const parsed = new URL(raw, window.location.origin);
        if (parsed.pathname !== window.location.pathname && parsed.search) {
          handlerRef.current(parsed);
          return;
        }
        handlerRef.current(parsed);
      } catch {
        // Ignore malformed deep link
      }
    };
    window.addEventListener("neki:deep-link", onDeepLink);
    return () => window.removeEventListener("neki:deep-link", onDeepLink);
  }, []);
}

export function InstallAppButton({
  roleLabel = "customer",
  className = "outline",
  compact = false,
}: {
  roleLabel?: "customer" | "merchant" | "admin";
  className?: string;
  compact?: boolean;
}) {
  const { notice } = useApp();
  const [canInstallPrompt, setCanInstallPrompt] = useState(
    () => Boolean(deferredInstallPrompt),
  );
  const [standalone, setStandalone] = useState(() =>
    typeof window !== "undefined"
      ? Boolean(
          window.matchMedia?.("(display-mode: standalone)").matches ||
            (navigator as any).standalone,
        )
      : false,
  );

  useEffect(() => {
    const sync = () => {
      setCanInstallPrompt(Boolean(deferredInstallPrompt));
      setStandalone(
        Boolean(
          window.matchMedia?.("(display-mode: standalone)").matches ||
            (navigator as any).standalone,
        ),
      );
    };
    window.addEventListener("neki:install-prompt-changed", sync);
    return () =>
      window.removeEventListener("neki:install-prompt-changed", sync);
  }, []);

  if (standalone) return null;

  const appName =
    roleLabel === "admin"
      ? "NeKi Admin"
      : roleLabel === "merchant"
        ? "NeKi Merchant"
        : "NeKi App";
  const label = compact
    ? "Install App"
    : roleLabel === "admin"
      ? "Install Admin App"
      : roleLabel === "merchant"
        ? "Install Merchant App"
        : "Install App";

  return (
    <button
      type="button"
      className={className}
      title={
        canInstallPrompt
          ? `Install ${appName} as a standalone app`
          : `Add ${appName} to your device Home Screen or desktop`
      }
      onClick={async () => {
        if (deferredInstallPrompt) {
          const ev = deferredInstallPrompt;
          deferredInstallPrompt = null;
          setCanInstallPrompt(false);
          try {
            await ev.prompt();
            const choice = await ev.userChoice;
            if (choice.outcome === "accepted") {
              notice(`${appName} is installing as its own app!`);
            }
          } catch {
            // Fall through to manual tip
          }
          return;
        }
        const isIos =
          /iPad|iPhone|iPod/.test(navigator.userAgent) ||
          (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
        if (isIos) {
          notice(
            `On iPhone/iPad: open this ${appName} page in Safari → tap Share → Add to Home Screen.`,
          );
        } else {
          notice(
            `Open your browser menu (⋮ or address bar Install icon) on this page to install ${appName} separately.`,
          );
        }
      }}
    >
      <Download size={15} />
      <span>{label}</span>
    </button>
  );
}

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
      n.close();
      window.focus();
      const target = new URL(payload.url || "/", window.location.origin);
      if (target.pathname !== window.location.pathname) {
        window.location.href = target.href;
      } else {
        window.dispatchEvent(
          new CustomEvent("neki:deep-link", { detail: target.href }),
        );
      }
    };
  } catch {
    // Non-fatal fallback
  }
}

function isPushSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

function getOptOutKey(role: string, subject: string): string {
  return `neki:push-opted-out:${role}:${subject}`;
}

function isRoleOptedOut(role: string, subject: string): boolean {
  try {
    return localStorage.getItem(getOptOutKey(role, subject)) === "1";
  } catch {
    return false;
  }
}

function setRoleOptOut(role: string, subject: string, optedOut: boolean): void {
  try {
    const key = getOptOutKey(role, subject);
    if (optedOut) localStorage.setItem(key, "1");
    else localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
}

function notifyPermChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("neki:notif-perm-changed"));
  }
}

async function ensureDevicePushSubscription(
  vapidPublicKey?: string,
): Promise<PushSubscription | null> {
  if (!isPushSupported() || Notification.permission !== "granted") {
    return null;
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub) return sub;

  let pubKey = vapidPublicKey || "";
  if (!pubKey) {
    const res = await fetch("/api/push/vapid");
    const data = await res.json();
    pubKey = data?.publicKey || "";
  }
  if (!pubKey) {
    throw new Error("Push notifications are starting up. Retry in a second.");
  }
  sub = await reg.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: urlBase64ToUint8Array(pubKey),
  });
  return sub;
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
  notifyPermChanged();
  if (perm !== "granted") {
    throw new Error(
      perm === "denied"
        ? "Notifications are blocked in browser settings. Allow them from the address bar icon."
        : "Notification permission was dismissed",
    );
  }
  const sub = await ensureDevicePushSubscription(vapidPublicKey);
  if (!sub) return false;
  let ok = false;
  await act({ op: "push_subscribe", subscription: sub.toJSON() }, () => {
    ok = true;
  });
  notifyPermChanged();
  return ok;
}

function resolveCurrentIdentity(s: any): {
  role: "customer" | "merchant" | "admin";
  subject: string;
} | null {
  if (!s) return null;
  if (s.admin && s.adminId) {
    return { role: "admin", subject: String(s.adminId) };
  }
  if (s.staff && (s.memberId || s.store?.id)) {
    return {
      role: "merchant",
      subject: `${s.store?.id || ""}:${s.memberId || s.store?.id}`,
    };
  }
  if (s.user?.phone) {
    return { role: "customer", subject: String(s.user.phone) };
  }
  return null;
}

export function AutoNotificationRequester() {
  const { state: s, act } = useApp();
  const askingRef = React.useRef(false);
  const identity = resolveCurrentIdentity(s);
  const roleKey = identity ? `${identity.role}:${identity.subject}` : "";
  const optedOut = identity
    ? isRoleOptedOut(identity.role, identity.subject)
    : false;

  // Sync device subscription whenever permission is already granted & user is signed in
  useEffect(() => {
    if (!isPushSupported() || !identity || optedOut) return;
    if (Notification.permission !== "granted") return;

    const syncKey = `neki:push:${identity.role}:${identity.subject}`;
    if (sessionStorage.getItem(syncKey)) return;

    let cancelled = false;
    ensureDevicePushSubscription(s?.auth?.vapidPublicKey)
      .then((sub) => {
        if (cancelled || !sub) return;
        sessionStorage.setItem(syncKey, "1");
        return act({ op: "push_subscribe", subscription: sub.toJSON() }, () => {
          notifyPermChanged();
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    roleKey,
    optedOut,
    s?.auth?.vapidPublicKey,
  ]);

  // Automatically ask for notification permission when app is opened or installed
  useEffect(() => {
    if (!isPushSupported() || optedOut) return;
    if (Notification.permission !== "default") return;

    let cancelled = false;
    let removeGestureListeners: (() => void) | undefined;

    const requestNow = async () => {
      if (cancelled || askingRef.current) return;
      if (Notification.permission !== "default") return;
      askingRef.current = true;
      try {
        const perm = await Notification.requestPermission();
        notifyPermChanged();
        if (perm === "granted" && !cancelled) {
          const sub = await ensureDevicePushSubscription(s?.auth?.vapidPublicKey);
          if (sub && identity && !isRoleOptedOut(identity.role, identity.subject)) {
            const syncKey = `neki:push:${identity.role}:${identity.subject}`;
            sessionStorage.setItem(syncKey, "1");
            await act({ op: "push_subscribe", subscription: sub.toJSON() }, () => {
              notifyPermChanged();
            });
          }
        }
      } catch {
        // Ignore gesture-blocked or browser-suppressed errors; gesture listener handles retry
      } finally {
        askingRef.current = false;
        if (
          !cancelled &&
          Notification.permission === "default" &&
          !removeGestureListeners &&
          sessionStorage.getItem("neki:push-banner-dismissed") !== "1"
        ) {
          attachGestureRetry();
        }
      }
    };

    const attachGestureRetry = () => {
      if (cancelled || removeGestureListeners) return;
      const onGesture = (ev: Event) => {
        const target = ev.target as Element | null;
        if (
          target?.closest?.("[data-notif-dismiss]") ||
          target?.closest?.("[data-notif-enable]")
        ) {
          return;
        }
        cleanup();
        void requestNow();
      };
      const cleanup = () => {
        window.removeEventListener("pointerdown", onGesture, true);
        window.removeEventListener("keydown", onGesture, true);
        removeGestureListeners = undefined;
      };
      removeGestureListeners = cleanup;
      window.addEventListener("pointerdown", onGesture, {
        capture: true,
        passive: true,
      });
      window.addEventListener("keydown", onGesture, {
        capture: true,
        passive: true,
      });
    };

    const alreadyAutoAsked =
      sessionStorage.getItem("neki:auto-notif-asked") === "1";
    const timer = !alreadyAutoAsked
      ? window.setTimeout(() => {
          sessionStorage.setItem("neki:auto-notif-asked", "1");
          void requestNow();
        }, 550)
      : undefined;

    if (
      alreadyAutoAsked &&
      sessionStorage.getItem("neki:push-banner-dismissed") !== "1"
    ) {
      attachGestureRetry();
    }

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      removeGestureListeners?.();
    };
  }, [roleKey, optedOut, s?.auth?.vapidPublicKey]);

  return null;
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
  const supported = isPushSupported();
  const iosNeedsInstall = isIosBrowserNotStandalone() && !supported;
  const identity = resolveCurrentIdentity(s);
  const signedIn =
    roleLabel === "admin"
      ? Boolean(s?.admin)
      : roleLabel === "merchant"
        ? Boolean(s?.staff)
        : Boolean(s?.user);

  useEffect(() => {
    const syncPerm = () => {
      if (typeof Notification !== "undefined") {
        setPerm(Notification.permission);
      }
    };
    window.addEventListener("neki:notif-perm-changed", syncPerm);
    return () => window.removeEventListener("neki:notif-perm-changed", syncPerm);
  }, []);

  if (dismissed) return null;
  if (!iosNeedsInstall && (!supported || perm !== "default")) {
    return null;
  }

  return (
    <aside className="notify-prompt-banner row between wrap" role="region" aria-label="Enable notifications">
      <div className="row">
        <span className="notify-banner-ic">
          <BellRing size={17} />
        </span>
        <div className="stack-tight">
          <b>
            {iosNeedsInstall
              ? "Install NeKi app for iPhone notifications"
              : "Allow browser & phone alerts"}
          </b>
          <small>
            {iosNeedsInstall
              ? "Tap Share → Add to Home Screen, then open NeKi from your Home Screen to get instant updates."
              : roleLabel === "admin"
                ? "Disputes, escalations, store applications, & compliance alerts even when closed."
                : roleLabel === "merchant"
                  ? "New orders, grocery lists, UPI payments, & customer tickets on desktop and mobile."
                  : "Order kept, packed, ready (Pickup PIN), paid, delivered, tickets & restock alerts."}
          </small>
        </div>
      </div>
      <div className="row">
        {!iosNeedsInstall && (
          <button
            type="button"
            className="primary"
            data-notif-enable="1"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (identity) {
                  setRoleOptOut(identity.role, identity.subject, false);
                }
                if (signedIn) {
                  const ok = await subscribeBrowserPush(act, s?.auth?.vapidPublicKey);
                  setPerm(Notification.permission);
                  if (ok) {
                    notice(
                      "Browser & phone notifications enabled! Alerts will arrive even when this tab is closed.",
                    );
                  }
                } else {
                  const p = await Notification.requestPermission();
                  notifyPermChanged();
                  setPerm(p);
                  if (p === "granted") {
                    await ensureDevicePushSubscription(s?.auth?.vapidPublicKey);
                    notice(
                      "Notifications allowed! Alerts will automatically link when you sign in.",
                    );
                  } else if (p === "denied") {
                    notice(
                      "Notifications blocked in browser settings. Allow them from the address bar icon.",
                      true,
                    );
                  }
                }
              } catch (err: any) {
                if (typeof Notification !== "undefined") {
                  setPerm(Notification.permission);
                }
                notice(err?.message || "Could not enable notifications", true);
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Allowing…" : "Allow notifications"}
          </button>
        )}
        <button
          type="button"
          className="icon"
          data-notif-dismiss="1"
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
    const syncState = () => {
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
          const identityKey =
            roleLabel === "admin"
              ? s.adminId
              : roleLabel === "merchant"
                ? `${s.store?.id || ""}:${s.memberId || s.store?.id}`
                : s.user?.phone;
          if (
            active &&
            sub &&
            Notification.permission === "granted" &&
            identityKey &&
            !isRoleOptedOut(roleLabel, String(identityKey))
          ) {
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
    };
    const cleanup = syncState();
    const onPermChange = () => {
      void syncState();
    };
    window.addEventListener("neki:notif-perm-changed", onPermChange);
    return () => {
      cleanup?.();
      window.removeEventListener("neki:notif-perm-changed", onPermChange);
    };
  }, [supported, signedIn, roleLabel, s.adminId, s.store?.id, s.memberId, s.user?.phone]);

  if (!signedIn) return null;

  const currentSubject =
    roleLabel === "admin"
      ? String(s.adminId || "")
      : roleLabel === "merchant"
        ? `${s.store?.id || ""}:${s.memberId || s.store?.id}`
        : String(s.user?.phone || "");

  async function enable() {
    if (!supported) {
      notice("This browser does not support Web Push notifications", true);
      return;
    }
    setBusy(true);
    try {
      if (currentSubject) setRoleOptOut(roleLabel, currentSubject, false);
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
      if (currentSubject) setRoleOptOut(roleLabel, currentSubject, true);
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await act({ op: "push_unsubscribe", endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
      setSubscribed(false);
      notifyPermChanged();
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
    <div className={"card stack " + (compact ? "push-card-compact " : "mfa-card")}>
      <div className="row between wrap">
        <span className="push-card-title">
          <BellRing size={16} />
          <b>
            {roleLabel === "admin"
              ? "Admin Browser & Phone Alerts"
              : roleLabel === "merchant"
                ? "Browser & Phone Alerts"
                : "Browser & Phone Notifications"}
          </b>
        </span>
        <span className={"inv-badge " + (subscribed ? "ok" : "low")}>
          {subscribed ? "Active ✓" : permission === "denied" ? "Blocked" : "Off"}
        </span>
      </div>
      <small>
        {roleLabel === "admin"
          ? "Receive alerts for partner applications, customer disputes, lockouts, payment exceptions, & escalated tickets."
          : roleLabel === "merchant"
            ? compact && subscribed
              ? "Live alerts active for new orders, lists, UPI payments & customer tickets."
              : "Receive alerts on desktop & mobile for new orders, grocery lists, UPI payments, & tickets — even when closed."
            : "Receive alerts on desktop & mobile when your order is packed, ready (Pickup PIN), paid, or restocked."}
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
        <div className="push-actions-grid">
          <button
            type="button"
            className="outline blue-tint"
            disabled={busy}
            onClick={sendTest}
          >
            <Bell size={14} />
            <span>Test alert</span>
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
            {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
            <span>{soundOn ? "Sound On" : "Muted"}</span>
          </button>
          <button
            type="button"
            className="outline"
            disabled={busy}
            onClick={disable}
          >
            <BellOff size={14} />
            <span>Turn off</span>
          </button>
        </div>
      ) : (
        <div className="push-actions-split">
          <button
            type="button"
            className="primary"
            disabled={busy || !supported}
            onClick={enable}
          >
            <BellRing size={14} />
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
            {soundOn ? <Volume2 size={14} /> : <VolumeX size={14} />}
            <span>{soundOn ? "Sound On" : "Muted"}</span>
          </button>
        </div>
      )}
    </div>
  );
}
