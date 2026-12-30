import React, {
  useState,
  useEffect,
  useRef,
  createContext,
  useContext,
} from "react";
import {
  Minus,
  Plus,
  X,
  ShoppingBag,
  Store,
  ScanLine,
  Eye,
  EyeOff,
  KeyRound,
  Smartphone,
  UserCheck,
  Mail,
  ShieldCheck,
  Sparkles,
  ChevronDown,
  LogOut,
} from "lucide-react";
import { checkItems, evaluateEntry, ItemCheck } from "./ListAvailability";
import {
  ActiveLockout,
  AuditEntry,
  ComplianceAlert,
  CustomerProfile,
  InventoryBatch,
  LedgerEntry,
  PartnerApplication,
  RestockAlert,
  Settings,
  StaffMember,
  StaffRole,
  StoreSummary,
  Subscription,
  SupportTicket,
  User,
  Product,
  productTeluguLabel,
  Order,
  ListRequest,
  Basket,
  Line,
  cats,
  loose,
  amount,
  money,
  bill,
} from "./model";
const rawPath = location.pathname.replace(/\/+$/, "") || "/";
export const routePath =
  rawPath === "/shop"
    ? "/"
    : rawPath.startsWith("/shop/")
      ? rawPath.slice(5)
      : rawPath;
export function customerPath(sub = "/"): string {
  const clean = sub.startsWith("/") ? sub : "/" + sub;
  if (clean === "/") return "/shop/";
  if (clean === "/shop" || clean.startsWith("/shop/")) return clean;
  return "/shop" + clean;
}
export const merchant = routePath === "/merchant";
export const isAdmin = routePath === "/admin";
export const isApply = routePath === "/apply";
export const isLogin =
  routePath === "/login" || routePath === "/signin";
export function isStandalonePwa(): boolean {
  if (typeof window === "undefined") return false;
  return Boolean(
    window.matchMedia?.("(display-mode: standalone)").matches ||
      (navigator as any).standalone,
  );
}
export function portalLinkProps(targetPath: string): {
  target?: string;
  rel?: string;
} {
  if (!isStandalonePwa()) return {};
  const cleanTarget = targetPath.replace(/\/+$/, "") || "/";
  const currentPortal = merchant ? "/merchant" : isAdmin ? "/admin" : "/customer";
  const targetPortal =
    cleanTarget === "/merchant"
      ? "/merchant"
      : cleanTarget === "/admin"
        ? "/admin"
        : "/customer";
  if (currentPortal !== targetPortal) {
    return { target: "_blank", rel: "noopener noreferrer" };
  }
  return {};
}
export function UpiLogo() {
  return (
    <span className="brand-pay-badge brand-upi" aria-label="UPI">
      <svg width="16" height="14" viewBox="0 0 24 20" aria-hidden="true">
        <polygon points="10,1 16,10 6,19" fill="#097939" />
        <polygon points="4,1 10,10 0,19" fill="#ed752e" />
      </svg>
      <span>UPI</span>
    </span>
  );
}
export function RazorpayLogo() {
  return (
    <span className="brand-pay-badge brand-rzp" aria-label="Razorpay">
      <svg width="13" height="14" viewBox="0 0 20 22" aria-hidden="true">
        <polygon points="12,1 19,1 11,15 16,15 4,21 8,11 3,11" fill="#072654" />
        <polygon points="12,1 16,1 9,13 5,13" fill="#3395ff" />
      </svg>
      <span>Razorpay</span>
    </span>
  );
}
export async function openRazorpayCheckout(params: {
  amountPaise: number;
  receipt: string;
  storeCode?: string;
  storeName?: string;
  description?: string;
  orderId?: string;
  user?: { name?: string; phone?: string };
  notice: (msg: string, err?: boolean) => void;
  onSuccess: (resp: {
    razorpayOrderId: string;
    razorpayPaymentId: string;
    razorpaySignature: string;
  }) => void;
}): Promise<void> {
  try {
    if (!(window as any).Razorpay) {
      await new Promise<void>((res, rej) => {
        const sc = document.createElement("script");
        sc.src = "https://checkout.razorpay.com/v1/checkout.js";
        sc.onload = () => res();
        sc.onerror = () => rej(new Error("Could not load Razorpay"));
        document.head.appendChild(sc);
      });
    }
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "x-neki": "customer",
    };
    if (params.storeCode) headers["x-neki-store"] = params.storeCode;
    const ordRes = await fetch("/api/payments/razorpay/order", {
      method: "POST",
      headers,
      body: JSON.stringify({
        amountPaise: params.amountPaise,
        receipt: params.receipt,
        store: params.storeCode,
        orderId: params.orderId,
      }),
    });
    const ord = await ordRes.json();
    if (!ordRes.ok) {
      params.notice(ord.message || "Could not start online payment", true);
      return;
    }
    const rzp = new (window as any).Razorpay({
      key: ord.keyId,
      amount: ord.amount,
      currency: ord.currency || "INR",
      name: params.storeName || "NearbyKiranam",
      description: params.description || "Kirana order payment",
      order_id: ord.id,
      prefill: {
        name: params.user?.name || "",
        contact: params.user?.phone || "",
      },
      handler: (resp: any) => {
        params.onSuccess({
          razorpayOrderId: String(resp.razorpay_order_id || ""),
          razorpayPaymentId: String(resp.razorpay_payment_id || ""),
          razorpaySignature: String(resp.razorpay_signature || ""),
        });
      },
    });
    rzp.open();
  } catch {
    params.notice("Unable to open Razorpay checkout", true);
  }
}
export type Statement = {
  captures: number;
  counter: number;
  refunds: number;
  netSettlement: number;
  exceptions: LedgerEntry[];
};
export type State = {
  staff: boolean;
  packDuringReview?: boolean;
  defaultPassword: boolean;
  user?: User;
  products: (Product & { reserved?: number; quoted?: number })[];
  orders: Order[];
  requests: ListRequest[];
  slots: number[];
  settings: Settings;
  store?: StoreSummary;
  homeStore?: StoreSummary;
  stores?: StoreSummary[];
  profile?: CustomerProfile;
  restockAlerts?: RestockAlert[];
  tickets?: SupportTicket[];
  staffRole?: StaffRole;
  staffName?: string;
  memberId?: string;
  members?: StaffMember[];
  batches?: InventoryBatch[];
  ledger?: LedgerEntry[];
  statement?: Statement;
  subscription?: Subscription;
  admin?: boolean;
  adminId?: string;
  adminRole?: string;
  adminTotpEnabled?: boolean;
  merchantTotpEnabled?: boolean;
  customerTotpEnabled?: boolean;
  pushSubscribed?: boolean;
  admins?: {
    id: string;
    username: string;
    name: string;
    role: string;
    hasTotp?: boolean;
    active: boolean;
    createdAt: number;
  }[];
  applications?: PartnerApplication[];
  audits?: AuditEntry[];
  compliance?: ComplianceAlert[];
  lockouts?: ActiveLockout[];
  maintenance?: {
    otpChallenges: number;
    userSessions: number;
    operations: number;
    archivedOrders: number;
  };
  defaultAdminPassword?: boolean;
  payments?: {
    razorpay: boolean;
    razorpayKeyId?: string;
  };
  auth?: {
    demoOtp: boolean;
    smsOtp: boolean;
    emailOtp: boolean;
    googleOAuth: boolean;
    passwordAuth: boolean;
    vapidPublicKey?: string;
    idleTimeoutMs?: number;
    storageMode: "r2" | "supabase" | "database";
    dbMode: "postgres" | "pglite";
  };
};
export type Data = {
  state: State;
  selectStore: (idOrCode: string) => void;
  act: (
    a: Record<string, unknown>,
    success?: (r: any) => void,
    onError?: (err: any) => void,
  ) => Promise<void>;
  notice: (s: string, failure?: boolean) => void;
  ask: (
    title: string,
    message: string,
    action: string,
    proceed: () => void,
  ) => void;
};
export const Context = createContext<Data>(null!);
export const useApp = () => useContext(Context);
export function cache<T>(
  name: string,
  fallback: T,
): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [v, set] = useState<T>(
    () => JSON.parse(localStorage.getItem(name) || "null") ?? fallback,
  );
  const keyRef = useRef(name);
  useEffect(() => {
    if (keyRef.current !== name) {
      keyRef.current = name;
      set(JSON.parse(localStorage.getItem(name) || "null") ?? fallback);
      return;
    }
    localStorage.setItem(name, JSON.stringify(v));
  }, [name, v]);
  return [v, set];
}
export function Brand() {
  return (
    <a className="brand" href="/">
      <img src="/logo.svg" width="39" height="39" />
      NeKi
    </a>
  );
}
export function Photo({ p }: { p: Product }) {
  const app = useContext(Context);
  const storeId = app?.state?.store?.id || "pooja";
  if (p.photo) {
    return (
      <img
        className="photo"
        src={`/api/product-photo/${encodeURIComponent(storeId)}/${p.id}?v=${p.photo}`}
        alt={p.name}
      />
    );
  }
  const fallbackId = p.mediaId ?? (p.id < 16 ? p.id : undefined);
  return fallbackId !== undefined ? (
    <img className="photo" src={"/" + fallbackId + ".webp"} alt={p.name} />
  ) : (
    <ShoppingBag className="photo" strokeWidth={1} />
  );
}
export function Pop({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="inner">
        <div className="row between top">
          <h2>{title}</h2>
          <button className="icon" aria-label="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
export function PasswordStrength({ password }: { password: string }) {
  if (!password) return null;
  const rules = [
    { ok: password.length >= 8, label: "8+ chars" },
    { ok: /[A-Z]/.test(password), label: "A–Z" },
    { ok: /[a-z]/.test(password), label: "a–z" },
    { ok: /[0-9]/.test(password), label: "0–9" },
    { ok: /[^A-Za-z0-9]/.test(password), label: "Symbol !@#" },
  ];
  const score = rules.filter((r) => r.ok).length;
  const level =
    score >= 5 ? "corporate" : score >= 4 ? "strong" : score >= 2 ? "fair" : "weak";
  const text =
    score >= 5
      ? "Corporate Strong"
      : score >= 4
        ? "Good"
        : score >= 2
          ? "Fair"
          : "Weak";
  return (
    <div className="pw-meter-wrap" aria-live="polite">
      <div className="pw-meter">
        <span className={`pw-bar level-${level}`} style={{ width: `${(score / 5) * 100}%` }} />
      </div>
      <div className="row between wrap">
        <small>
          Strength: <b>{text}</b>
        </small>
        <div className="pw-checks">
          {rules.map((r) => (
            <span key={r.label} className={r.ok ? "ok" : ""}>
              {r.ok ? "✓ " : ""}
              {r.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

export function Auth({ after }: { after?: () => void }) {
  const { state, act, selectStore, notice } = useApp();
  const caps = state.auth;
  const otpAvailable = !caps || caps.demoOtp || caps.smsOtp;
  const [registerMode, setRegisterMode] = useState(false);
  const [notRegisteredHint, setNotRegisteredHint] = useState("");
  const [forgotMode, setForgotMode] = useState(false);
  const [resetChallenge, setResetChallenge] = useState<{
    resetId: string;
    method: "totp" | "otp";
    targetLabel: string;
    code?: string;
  }>();
  const [resetCode, setResetCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newPin, setNewPin] = useState("");
  const [resetStoreCode, setResetStoreCode] = useState(state.store?.code || "");
  const [authMode, setAuthMode] = useState<
    "otp" | "userid" | "pin" | "email" | "totp"
  >(otpAvailable ? "otp" : "userid");
  const [merchantAuthMode, setMerchantAuthMode] = useState<"password" | "totp">(
    "password",
  );
  const [adminAuthMode, setAdminAuthMode] = useState<"password" | "totp">(
    "password",
  );
  const [showPw, setShowPw] = useState(false);
  const [needsTotp, setNeedsTotp] = useState(false);
  const [mfaToken, setMfaToken] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [name, N] = useState(""),
    [username, setUsername] = useState(""),
    [identifier, setIdentifier] = useState(""),
    [phone, P] = useState(""),
    [email, E] = useState(""),
    [password, S] = useState(""),
    [pin, setPin] = useState(""),
    [staffLogin, setStaffLogin] = useState(false),
    [storePick, setStorePick] = useState(state.store?.id || "pooja");

  const isCustomer = !merchant && !isAdmin;

  useEffect(() => {
    if (!otpAvailable && authMode === "otp") {
      setAuthMode("userid");
    }
  }, [otpAvailable, authMode]);

  const exitForgot = () => {
    setForgotMode(false);
    setResetChallenge(undefined);
    setResetCode("");
    setNewPassword("");
    setNewPin("");
  };

  const clearMfa = () => {
    setNeedsTotp(false);
    setMfaToken("");
    setTotpCode("");
  };

  const handleNotRegistered = (err: any) => {
    if (err?.notRegistered) {
      const cleanId = identifier.trim();
      if ((authMode === "userid" || authMode === "totp") && cleanId) {
        if (/^[6-9]\d{9}$/.test(cleanId)) P(cleanId);
        else if (cleanId.includes("@")) E(cleanId);
        else setUsername(cleanId);
      }
      setCode("");
      setOtpSent(false);
      setEmailSent(false);
      clearMfa();
      S("");
      setNotRegisteredHint(
        err.message || "Not registered yet. Please create an account below.",
      );
      setRegisterMode(true);
    }
  };

  if (forgotMode) {
    return (
      <form
        className="stack auth-card-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!resetChallenge) {
            act(
              {
                op: "request_password_reset",
                ...(isCustomer ? { identifier } : {}),
                ...(merchant
                  ? {
                      store: storePick,
                      ...(staffLogin && phone.trim() ? { phone: phone.trim() } : {}),
                    }
                  : {}),
                ...(isAdmin && username.trim() ? { username: username.trim() } : {}),
              },
              (res) => setResetChallenge(res),
            );
            return;
          }
          act(
            {
              op: "reset_password",
              resetId: resetChallenge.resetId,
              code: resetCode,
              newPassword,
              ...(isCustomer && identifier.trim()
                ? { identifier: identifier.trim() }
                : {}),
              ...(isCustomer && newPin ? { newPin } : {}),
              ...(merchant
                ? {
                    store: storePick,
                    storeCode: resetStoreCode,
                    ...(staffLogin && phone.trim() ? { phone: phone.trim() } : {}),
                  }
                : {}),
              ...(isAdmin && username.trim() ? { username: username.trim() } : {}),
            },
            () => {
              S("");
              exitForgot();
              if (isCustomer) setAuthMode("userid");
              notice("Password reset! Sign in with your new password.");
            },
          );
        }}
      >
        <div className="auth-head">
          <h2>
            {isAdmin
              ? "Recover Admin Password"
              : merchant
                ? "Reset Store Password"
                : "Reset Password & PIN"}
          </h2>
          <small className="auth-sub">
            Verify your identity to set a new password and sign out older sessions.
          </small>
        </div>

        {!resetChallenge ? (
          <>
            {isAdmin && (
              <label>
                Admin ID
                <input
                  maxLength={32}
                  placeholder="e.g. vignesh (leave blank for owner)"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
            )}
            {merchant && (
              <>
                {state.stores && state.stores.length > 1 && (
                  <label>
                    Store
                    <select
                      value={storePick}
                      onChange={(e) => {
                        setStorePick(e.target.value);
                        selectStore(e.target.value);
                      }}
                    >
                      {state.stores.map((st) => (
                        <option key={st.id} value={st.id}>
                          {st.name} ({st.code})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {staffLogin && (
                  <label>
                    Staff mobile
                    <input
                      type="tel"
                      required
                      maxLength={10}
                      placeholder="10-digit staff mobile"
                      value={phone}
                      onChange={(e) => P(e.target.value)}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="auth-link-btn"
                  onClick={() => {
                    setStaffLogin(!staffLogin);
                    P("");
                  }}
                >
                  {staffLogin
                    ? "Reset Store Owner password instead"
                    : "Reset a team member's password"}
                </button>
              </>
            )}
            {isCustomer && (
              <label>
                Phone, Email ID, or User ID
                <input
                  required
                  maxLength={64}
                  placeholder="e.g. 9876543210, ravi_k, or you@mail.com"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                />
              </label>
            )}
            <button type="submit" className="primary auth-submit-btn">
              Continue
            </button>
          </>
        ) : (
          <>
            <aside className="auth-info-note">
              {resetChallenge.method === "totp" ? (
                <>
                  Enter the 6-digit code from your <b>Authenticator App</b>.
                </>
              ) : resetChallenge.code ? (
                <>
                  One-time verification code: <strong>{resetChallenge.code}</strong>
                </>
              ) : (
                <>
                  Verification code sent to <b>{resetChallenge.targetLabel}</b>.
                </>
              )}
            </aside>
            {merchant && (
              <label>
                Store Code
                <input
                  required
                  maxLength={16}
                  placeholder="e.g. PK1001"
                  value={resetStoreCode}
                  onChange={(e) => setResetStoreCode(e.target.value.toUpperCase())}
                />
              </label>
            )}
            <label>
              {resetChallenge.method === "totp"
                ? "6-digit Authenticator Code"
                : "6-digit Verification Code"}
              <input
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                placeholder="Enter 6-digit code"
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value.replace(/\D/g, ""))}
              />
            </label>
            <label>
              New Password
              <div className="pw-input-wrap">
                <input
                  type={showPw ? "text" : "password"}
                  required
                  minLength={8}
                  maxLength={64}
                  placeholder="8+ chars (A-Z, a-z, 0-9, !@#)"
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                />
                <button
                  type="button"
                  className="pw-eye-btn"
                  aria-label={showPw ? "Conceal secret" : "Reveal secret"}
                  onClick={() => setShowPw(!showPw)}
                >
                  {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
              <PasswordStrength password={newPassword} />
            </label>
            {isCustomer && (
              <label>
                New 4–6 digit Quick PIN (optional)
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  maxLength={6}
                  placeholder="Leave blank to keep current PIN"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))}
                />
              </label>
            )}
            <button type="submit" className="primary auth-submit-btn">
              Save new password
            </button>
          </>
        )}
        <button type="button" className="outline" onClick={exitForgot}>
          Back to Sign in
        </button>
      </form>
    );
  }

  return (
    <form
      className="stack auth-card-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (isCustomer) {
          const finishCustomer = (res?: any) => {
            if (res?.totpRequired) {
              setNeedsTotp(true);
              setMfaToken(res.mfaToken || "");
              return;
            }
            clearMfa();
            after?.();
          };
          if (registerMode) {
            act(
              {
                op: "login",
                authType: "register",
                username,
                email,
                phone,
                name,
                password,
                pin,
              },
              () => {
                setNotRegisteredHint("");
                clearMfa();
                after?.();
              },
            );
            return;
          }
          if (needsTotp && mfaToken) {
            act(
              {
                op: "login",
                mfaToken,
                totpCode: totpCode.trim(),
              },
              finishCustomer,
            );
            return;
          }
          if (authMode === "totp") {
            act(
              {
                op: "login",
                authType: "totp",
                identifier,
                totpCode: totpCode.trim(),
              },
              finishCustomer,
              handleNotRegistered,
            );
            return;
          }
          if (authMode === "userid") {
            act(
              {
                op: "login",
                authType: "userid",
                identifier,
                password,
              },
              finishCustomer,
              handleNotRegistered,
            );
            return;
          }
          if (authMode === "pin") {
            act(
              {
                op: "login",
                authType: "pin",
                phone,
                pin: password,
              },
              finishCustomer,
              handleNotRegistered,
            );
            return;
          }
          if (authMode === "email") {
            if (!emailSent) {
              act(
                { op: "email_otp", email },
                () => setEmailSent(true),
                handleNotRegistered,
              );
            } else {
              act(
                {
                  op: "login",
                  authType: "email_otp",
                  email,
                  code: password,
                  phone,
                  name,
                },
                finishCustomer,
                handleNotRegistered,
              );
            }
            return;
          }
          if (!otpSent && !code) {
            act(
              { op: "otp", phone },
              (r) => {
                setOtpSent(true);
                if (r?.code) setCode(r.code);
              },
              handleNotRegistered,
            );
            return;
          }
          act(
            {
              op: "login",
              name,
              phone,
              password,
              code: password,
            },
            finishCustomer,
            handleNotRegistered,
          );
          return;
        }
        act(
          {
            op: "login",
            name,
            ...(merchant && merchantAuthMode === "totp"
              ? { authType: "totp", totpCode: totpCode.trim() }
              : {}),
            ...(isAdmin && adminAuthMode === "totp"
              ? { authType: "totp", totpCode: totpCode.trim() }
              : {}),
            ...(isAdmin && username.trim() ? { username: username.trim() } : {}),
            ...(merchantAuthMode !== "totp" &&
            adminAuthMode !== "totp" &&
            needsTotp &&
            totpCode.trim()
              ? { totpCode: totpCode.trim() }
              : {}),
            phone: merchant && !staffLogin ? "" : phone,
            password,
            code: password,
            ...(merchant ? { store: storePick } : {}),
          },
          (res) => {
            if (res?.totpRequired) {
              setNeedsTotp(true);
              return;
            }
            clearMfa();
            after?.();
          },
        );
      }}
    >
      {isAdmin ? (
        <>
          <div className="auth-head">
            <h2>Platform Admin</h2>
            <small className="auth-sub">
              {adminAuthMode === "totp"
                ? "Sign in using your User ID and 6-digit 2FA code"
                : "Sign in with your administrator User ID & password"}
            </small>
          </div>
          {state.defaultAdminPassword && (
            <aside className="auth-info-note auth-dev-hint">
              Dev credentials · User ID <b>vignesh</b> · Password <b>neki-admin</b>
            </aside>
          )}
          <label>
            User ID
            <input
              maxLength={32}
              placeholder="Enter admin user ID (e.g. vignesh)"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
        </>
      ) : merchant ? (
        <>
          <div className="auth-head">
            <h2>Store Partner Sign in</h2>
            <small className="auth-sub">
              {merchantAuthMode === "totp"
                ? "Enter your 6-digit store 2FA Authenticator code"
                : staffLogin
                  ? "Sign in with your registered staff phone"
                  : `Manage ${state.store?.name || "your store"} orders & inventory`}
            </small>
          </div>
          {state.defaultPassword && (
            <aside className="auth-info-note auth-dev-hint">
              Dev store password · <b>neki-demo</b>
            </aside>
          )}
          {state.stores && state.stores.length > 1 && (
            <label>
              Store
              <select
                value={storePick}
                onChange={(e) => {
                  setStorePick(e.target.value);
                  selectStore(e.target.value);
                }}
              >
                {state.stores.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} ({st.code})
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="auth-segmented" role="group" aria-label="Staff role mode">
            <button
              type="button"
              className={"auth-seg-btn " + (!staffLogin ? "active" : "")}
              onClick={() => {
                setStaffLogin(false);
                P("");
              }}
            >
              Store Owner
            </button>
            <button
              type="button"
              className={"auth-seg-btn " + (staffLogin ? "active" : "")}
              onClick={() => {
                setStaffLogin(true);
              }}
            >
              Team Member
            </button>
          </div>
          {staffLogin && (
            <label>
              Staff mobile
              <input
                type="tel"
                required
                name="staff_phone"
                autoComplete="off"
                placeholder="10-digit mobile number"
                maxLength={10}
                value={phone}
                onChange={(e) => P(e.target.value)}
              />
            </label>
          )}
        </>
      ) : (
        <>
          <div className="auth-head">
            <h2>{registerMode ? "Create account" : "Sign in"}</h2>
            <small className="auth-sub">
              {registerMode
                ? `Set up your account for ${state.store?.name || "Pooja Kiranam"}`
                : `Welcome back to ${state.store?.name || "Pooja Kiranam"}`}
            </small>
          </div>

          {registerMode ? (
            <div className="stack">
              {notRegisteredHint && (
                <aside className="auth-warn-note">{notRegisteredHint}</aside>
              )}
              <div className="row wrap">
                <label className="grow">
                  Full name
                  <input
                    required
                    maxLength={60}
                    placeholder="e.g. Ravi Kumar"
                    value={name}
                    onChange={(e) => N(e.target.value)}
                  />
                </label>
                <label className="grow">
                  Mobile number
                  <input
                    type="tel"
                    required
                    pattern="[6-9][0-9]{9}"
                    placeholder="10-digit mobile"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => P(e.target.value)}
                  />
                </label>
              </div>
              <div className="row wrap">
                <label className="grow">
                  Username / User ID
                  <input
                    required
                    minLength={3}
                    maxLength={32}
                    placeholder="e.g. ravi_k"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </label>
                <label className="grow">
                  Email address
                  <input
                    type="email"
                    placeholder="you@example.com"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => E(e.target.value)}
                  />
                </label>
              </div>
              <label>
                Password
                <div className="pw-input-wrap">
                  <input
                    type={showPw ? "text" : "password"}
                    required
                    minLength={8}
                    maxLength={64}
                    placeholder="8+ chars (A-Z, a-z, 0-9, !@#)"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => S(e.target.value)}
                  />
                  <button
                    type="button"
                    className="pw-eye-btn"
                    aria-label={showPw ? "Conceal secret" : "Reveal secret"}
                    onClick={() => setShowPw(!showPw)}
                  >
                    {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <PasswordStrength password={password} />
              </label>
              <label>
                Quick PIN (4–6 digits, optional)
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="\d{4,6}"
                  maxLength={6}
                  placeholder="e.g. 2580"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                />
              </label>
            </div>
          ) : (
            <>
              {(authMode === "otp" || authMode === "userid") ? (
                otpAvailable && (
                  <div className="auth-segmented" role="tablist" aria-label="Sign in method">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authMode === "otp"}
                      className={"auth-seg-btn " + (authMode === "otp" ? "active" : "")}
                      onClick={() => {
                        setAuthMode("otp");
                        clearMfa();
                        S("");
                      }}
                    >
                      <Smartphone size={14} />
                      <span>Mobile OTP</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={authMode === "userid"}
                      className={"auth-seg-btn " + (authMode === "userid" ? "active" : "")}
                      onClick={() => {
                        setAuthMode("userid");
                        clearMfa();
                        S("");
                      }}
                    >
                      <UserCheck size={14} />
                      <span>Password</span>
                    </button>
                  </div>
                )
              ) : (
                <div className="auth-submode-bar">
                  <span className="auth-submode-pill">
                    {authMode === "pin"
                      ? "Quick PIN Sign in"
                      : authMode === "email"
                        ? "Email OTP Sign in"
                        : "2FA Authenticator Sign in"}
                  </span>
                  <button
                    type="button"
                    className="auth-link-btn"
                    onClick={() => {
                      setAuthMode(otpAvailable ? "otp" : "userid");
                      clearMfa();
                      S("");
                    }}
                  >
                    ← Back
                  </button>
                </div>
              )}

              {authMode === "userid" && (
                <div className="stack">
                  <label>
                    Phone, Email ID, or User ID
                    <input
                      required
                      maxLength={64}
                      placeholder="Enter phone, email or username"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                    />
                  </label>
                  <div className="stack auth-field">
                    <div className="row between auth-label-row">
                      <label htmlFor="auth-cust-pw">Password</label>
                      <button
                        type="button"
                        className="auth-forgot-inline"
                        onClick={() => {
                          setForgotMode(true);
                          setResetChallenge(undefined);
                        }}
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className="pw-input-wrap">
                      <input
                        id="auth-cust-pw"
                        type={showPw ? "text" : "password"}
                        required
                        minLength={4}
                        maxLength={64}
                        placeholder="Enter your password"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => S(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pw-eye-btn"
                        aria-label={showPw ? "Conceal secret" : "Reveal secret"}
                        onClick={() => setShowPw(!showPw)}
                      >
                        {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {authMode === "pin" && (
                <div className="stack">
                  <label>
                    Mobile number
                    <input
                      type="tel"
                      required
                      pattern="[6-9][0-9]{9}"
                      placeholder="10-digit mobile number"
                      maxLength={10}
                      value={phone}
                      onChange={(e) => P(e.target.value)}
                    />
                  </label>
                  <div className="stack auth-field">
                    <div className="row between auth-label-row">
                      <label htmlFor="auth-cust-pin">4–6 digit PIN</label>
                      <button
                        type="button"
                        className="auth-forgot-inline"
                        onClick={() => {
                          setForgotMode(true);
                          setResetChallenge(undefined);
                        }}
                      >
                        Forgot PIN?
                      </button>
                    </div>
                    <input
                      id="auth-cust-pin"
                      type={showPw ? "text" : "password"}
                      inputMode="numeric"
                      required
                      pattern="\d{4,6}"
                      maxLength={6}
                      placeholder="Enter your PIN"
                      value={password}
                      onChange={(e) => S(e.target.value.replace(/\D/g, ""))}
                    />
                  </div>
                </div>
              )}

              {authMode === "email" && (
                <div className="stack">
                  <label>
                    Email address
                    <input
                      type="email"
                      required
                      placeholder="you@example.com"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => {
                        E(e.target.value);
                        setEmailSent(false);
                      }}
                    />
                  </label>
                  {emailSent && (
                    <label>
                      Email OTP code
                      <input
                        type="text"
                        inputMode="numeric"
                        required
                        autoComplete="one-time-code"
                        placeholder="6-digit code from your email"
                        value={password}
                        onChange={(e) => S(e.target.value)}
                      />
                    </label>
                  )}
                  <button
                    type="button"
                    className="auth-link-btn"
                    onClick={() => {
                      setIdentifier(email);
                      setAuthMode("userid");
                      S("");
                    }}
                  >
                    Use Email + Password instead
                  </button>
                </div>
              )}

              {authMode === "otp" && (
                <div className="stack">
                  <label>
                    Mobile number
                    <input
                      type="tel"
                      required
                      pattern="[6-9][0-9]{9}"
                      placeholder="Enter 10-digit mobile number"
                      maxLength={10}
                      value={phone}
                      onChange={(e) => {
                        P(e.target.value);
                        setCode("");
                        setOtpSent(false);
                      }}
                    />
                  </label>
                  {code ? (
                    <aside className="auth-info-note">
                      One-time verification code: <strong>{code}</strong>
                    </aside>
                  ) : otpSent ? (
                    <aside className="auth-info-note">
                      6-digit OTP sent to +91 {phone}
                    </aside>
                  ) : null}
                </div>
              )}

              {authMode === "totp" && (
                <div className="stack">
                  <label>
                    Phone, Email ID, or User ID
                    <input
                      required
                      maxLength={64}
                      placeholder="Enter phone, email or username"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                    />
                  </label>
                  <label>
                    6-digit 2FA Authenticator Code
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      autoComplete="one-time-code"
                      placeholder="Enter 6-digit code from Authenticator app"
                      value={totpCode}
                      onChange={(e) =>
                        setTotpCode(e.target.value.replace(/\D/g, ""))
                      }
                    />
                  </label>
                  <small className="auth-sub">
                    Works with Google Authenticator or Authy after enabling 2FA in My account.
                  </small>
                </div>
              )}
            </>
          )}
        </>
      )}
      {((isAdmin && adminAuthMode === "password" && !needsTotp) ||
        (merchant && merchantAuthMode === "password" && !needsTotp)) && (
        <div className="stack auth-field">
          <div className="row between auth-label-row">
            <label htmlFor="auth-staff-pw">Password</label>
            <button
              type="button"
              className="auth-forgot-inline"
              onClick={() => {
                setForgotMode(true);
                setResetChallenge(undefined);
              }}
            >
              Forgot password?
            </button>
          </div>
          <div className="pw-input-wrap">
            <input
              id="auth-staff-pw"
              type={showPw ? "text" : "password"}
              required
              autoComplete="current-password"
              placeholder="Enter password"
              value={password}
              onChange={(e) => S(e.target.value)}
            />
            <button
              type="button"
              className="pw-eye-btn"
              aria-label={showPw ? "Conceal secret" : "Reveal secret"}
              onClick={() => setShowPw(!showPw)}
            >
              {showPw ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>
      )}
      {((merchant && merchantAuthMode === "totp") ||
        (isAdmin && adminAuthMode === "totp")) && (
        <div className="stack auth-field">
          <label>
            6-digit 2FA Authenticator Code
            <input
              type="text"
              inputMode="numeric"
              required
              maxLength={6}
              autoComplete="one-time-code"
              placeholder="Enter 6-digit code from Authenticator app"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
          <small className="auth-sub">
            {isAdmin
              ? "Optional 2FA login (enable 2FA inside Control Tower Security first)."
              : "Optional 2FA login (enable 2FA inside Store Settings first)."}
          </small>
        </div>
      )}
      {isCustomer && !registerMode && authMode === "otp" && (otpSent || code) && !needsTotp && (
        <label>
          Verification code
          <input
            type="text"
            inputMode="numeric"
            required
            autoComplete="one-time-code"
            placeholder="Enter 6-digit OTP"
            value={password}
            onChange={(e) => S(e.target.value)}
          />
        </label>
      )}
      {((merchant && merchantAuthMode === "password") ||
        (isAdmin && adminAuthMode === "password") ||
        (isCustomer && !registerMode && authMode !== "totp")) &&
        needsTotp && (
        <div className="stack">
          <aside className="auth-info-note">
            2-step verification is active on this account. Enter your 6-digit Authenticator App code.
          </aside>
          <label>
            2FA Authenticator Code
            <input
              type="text"
              inputMode="numeric"
              required
              maxLength={6}
              autoComplete="one-time-code"
              placeholder="6-digit Authenticator code"
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ""))}
            />
          </label>
        </div>
      )}
      <button className="primary auth-submit-btn">
        {isAdmin
          ? needsTotp
            ? "Verify 2FA & open admin"
            : adminAuthMode === "totp"
              ? "Sign in with 2FA"
              : "Open platform admin"
          : merchant
            ? merchantAuthMode === "totp"
              ? "Sign in with 2FA"
              : needsTotp
                ? "Verify 2FA & open dashboard"
                : "Open dashboard"
            : registerMode
              ? "Create account"
              : needsTotp
                ? "Verify 2FA & sign in"
                : authMode === "totp"
                  ? "Sign in with 2FA"
                  : authMode === "userid"
                    ? "Sign in"
                    : authMode === "pin"
                      ? "Sign in with PIN"
                      : authMode === "email"
                        ? emailSent
                          ? "Verify & continue"
                          : "Send email code"
                        : otpSent || code
                          ? "Verify & continue"
                          : "Get OTP"}
      </button>
      {merchant && !needsTotp && (
        <button
          type="button"
          className="auth-alt-toggle"
          onClick={() => {
            setMerchantAuthMode(
              merchantAuthMode === "password" ? "totp" : "password",
            );
            clearMfa();
            S("");
          }}
        >
          <ShieldCheck size={14} />
          <span>
            {merchantAuthMode === "password"
              ? "Sign in with 2FA Authenticator instead"
              : "Use store password instead"}
          </span>
        </button>
      )}
      {isAdmin && !needsTotp && (
        <button
          type="button"
          className="auth-alt-toggle"
          onClick={() => {
            setAdminAuthMode(adminAuthMode === "password" ? "totp" : "password");
            clearMfa();
            S("");
          }}
        >
          <ShieldCheck size={14} />
          <span>
            {adminAuthMode === "password"
              ? "Sign in with 2FA Authenticator instead"
              : "Use User ID & Password instead"}
          </span>
        </button>
      )}
      {(needsTotp || (isCustomer && !registerMode && authMode === "otp" && (otpSent || code))) && (
        <div className="row center wrap" style={{ gap: 12 }}>
          {needsTotp && (
            <button
              type="button"
              className="auth-link-btn"
              onClick={() => clearMfa()}
            >
              Cancel 2FA
            </button>
          )}
          {isCustomer && !registerMode && authMode === "otp" && (otpSent || code) && (
            <button
              type="button"
              className="auth-link-btn"
              onClick={() => {
                setCode("");
                setOtpSent(false);
              }}
            >
              Resend or change mobile
            </button>
          )}
        </div>
      )}
      {isCustomer && !registerMode && !needsTotp && (authMode === "otp" || authMode === "userid") && (
        <div className="auth-alt-methods">
          <span className="auth-alt-label">Other options:</span>
          <button
            type="button"
            className="auth-alt-chip"
            onClick={() => {
              setAuthMode("pin");
              clearMfa();
              S("");
            }}
          >
            <KeyRound size={12} /> Quick PIN
          </button>
          {caps?.emailOtp && (
            <button
              type="button"
              className="auth-alt-chip"
              onClick={() => {
                setAuthMode("email");
                clearMfa();
                S("");
              }}
            >
              <Mail size={12} /> Email code
            </button>
          )}
          <button
            type="button"
            className="auth-alt-chip"
            onClick={() => {
              setAuthMode("totp");
              clearMfa();
              S("");
            }}
          >
            <ShieldCheck size={12} /> 2FA Code
          </button>
        </div>
      )}
      {isCustomer && !registerMode && caps?.googleOAuth && (
        <>
          <div className="auth-divider">
            <span>or</span>
          </div>
          {new URLSearchParams(location.search).get("oauth") === "setup" && (
            <aside className="auth-warn-note stack">
              <b>Enable Google Sign-In (1-step setup)</b>
              <small>
                Google Cloud OAuth credentials are not saved yet. Add{" "}
                <code>GOOGLE_CLIENT_ID</code> and{" "}
                <code>GOOGLE_CLIENT_SECRET</code> to <code>.env</code> (Redirect URI:{" "}
                <code>{location.origin}/api/auth/google/callback</code>), or enable the Google provider in your Supabase Auth Dashboard.
              </small>
            </aside>
          )}
          <a className="outline auth-google-btn" href="/api/auth/google">
            Continue with Google
          </a>
        </>
      )}
      {isCustomer && (
        <div className="auth-switch-row">
          {registerMode ? (
            <>
              Already have an account?{" "}
              <button
                type="button"
                className="auth-switch-cta"
                onClick={() => {
                  setRegisterMode(false);
                  setNotRegisteredHint("");
                  S("");
                }}
              >
                Sign in
              </button>
            </>
          ) : (
            <>
              New to NearbyKiranam?{" "}
              <button
                type="button"
                className="auth-switch-cta"
                onClick={() => {
                  setRegisterMode(true);
                  setNotRegisteredHint("");
                  S("");
                }}
              >
                Create account
              </button>
            </>
          )}
        </div>
      )}
      <small className="login-session-note">
        Stays signed in for 2 days of inactivity.
      </small>
    </form>
  );
}
export function Step({
  p,
  q,
  set,
}: {
  p: Product;
  q: number;
  set: (q: number) => void;
}) {
  const step = loose(p) ? 250 : 1;
  return (
    <div className="step">
      <button
        aria-label={"Remove " + p.name}
        onClick={() => set(Math.max(0, q - step))}
      >
        <Minus />
      </button>
      {loose(p) ? amount(p, q) : q}
      <button
        aria-label={"Add " + p.name}
        disabled={q >= p.stock}
        onClick={() => set(Math.min(q + step, p.stock))}
      >
        <Plus />
      </button>
    </div>
  );
}
export function asLines(items: Product[], b: Basket) {
  return items
    .filter((p) => b[p.id] > 0)
    .map((p) => ({ ...p, qty: b[p.id], packed: false }));
}
export const payload = (items: Line[]) =>
  items.map(({ id, qty, price }) => ({ id, qty, price }));
export const toBasket = (items: Line[]) =>
  Object.fromEntries(items.map((l) => [l.id, l.qty]));
export function QuickAddProduct({
  initialName = "",
  startOpen = false,
  onAdded,
}: {
  initialName?: string;
  startOpen?: boolean;
  onAdded: (product: Product) => void;
}) {
  const { act, notice } = useApp();
  const [open, setOpen] = useState(startOpen);
  const [name, setName] = useState(initialName);
  const [unit, setUnit] = useState("1 pack");
  const [priceInr, setPriceInr] = useState("");
  const [stock, setStock] = useState("10");
  const [cat, setCat] = useState(1);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (startOpen) {
      setOpen(true);
      if (initialName) setName(initialName);
      requestAnimationFrame(() =>
        boxRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }),
      );
    }
  }, [initialName, startOpen]);

  if (!open) {
    return (
      <button type="button" className="outline" onClick={() => setOpen(true)}>
        <Plus size={16} /> Add unlisted brand / item
      </button>
    );
  }

  function save() {
    const cleanName = name.trim();
    const cleanUnit = unit.trim() || "1 pack";
    const price = Math.round(Number(priceInr) * 100);
    const qty = Math.round(Number(stock));
    if (!cleanName || !Number.isFinite(price) || price < 1 || qty < 1) {
      notice("Enter product name, positive price, and stock qty", true);
      return;
    }
    const nextProduct: Omit<Product, "id"> = {
      name: cleanName,
      unit: cleanUnit,
      price,
      stock: qty,
      cat,
      aliases: cleanName.toLowerCase(),
      active: true,
    };
    act(
      {
        op: "product",
        previous: 0,
        product: { id: -1, ...nextProduct },
      },
      (res: { id?: number }) => {
        if (typeof res?.id === "number") {
          onAdded({ id: res.id, ...nextProduct });
        }
        setName("");
        setPriceInr("");
        setStock("10");
        setOpen(false);
      },
    );
  }

  return (
    <div className="card stack" ref={boxRef}>
      <div className="row between">
        <b>Quick add brand / item to inventory</b>
        <button
          type="button"
          className="cancel-link"
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
      <label>
        Brand &amp; item name
        <input
          maxLength={90}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Aashirvaad atta / Masoor dal"
        />
      </label>
      <div className="row">
        <label className="grow">
          Pack size
          <input
            maxLength={20}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            placeholder="1 kg, 500 g, 1 pack, or kg"
          />
        </label>
        <label className="grow">
          Price in ₹
          <input
            type="number"
            min=".01"
            step=".01"
            value={priceInr}
            onChange={(e) => setPriceInr(e.target.value)}
            placeholder="e.g. 120"
          />
        </label>
      </div>
      <div className="row">
        <label className="grow">
          Stock qty
          <input
            type="number"
            min="1"
            value={stock}
            onChange={(e) => setStock(e.target.value)}
          />
        </label>
        <label className="grow">
          Category
          <select value={cat} onChange={(e) => setCat(Number(e.target.value))}>
            {cats.map((c, i) => (
              <option key={c} value={i}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <button type="button" className="primary" onClick={save}>
        Save &amp; select item
      </button>
    </div>
  );
}

export function WeightInput({
  value,
  onChange,
  gramsAriaLabel,
  kgAriaLabel = "Kilograms",
  disabled,
  max,
  gramsRef,
}: {
  value: number;
  onChange: (grams: number) => void;
  gramsAriaLabel: string;
  kgAriaLabel?: string;
  disabled?: boolean;
  max?: number;
  gramsRef?: (el: HTMLInputElement | null) => void;
}) {
  const safe = Math.max(0, Math.round(value || 0));
  const kg = Math.floor(safe / 1000);
  const g = safe % 1000;
  return (
    <div className="weight-inputs">
      <div className="weight-box">
        <input
          aria-label={kgAriaLabel}
          type="number"
          min="0"
          step="any"
          placeholder="0"
          value={kg || ""}
          disabled={disabled}
          onChange={(e) => {
            const raw = e.target.value;
            const nextKg = raw === "" ? 0 : Math.max(0, Number(raw));
            if (!Number.isFinite(nextKg)) return;
            const total = Math.round(nextKg * 1000) + g;
            onChange(max !== undefined ? Math.min(max, total) : total);
          }}
        />
        <span>kg</span>
      </div>
      <div className="weight-box">
        <input
          ref={gramsRef}
          aria-label={gramsAriaLabel}
          type="number"
          min="0"
          step="1"
          placeholder="0"
          value={g || ""}
          disabled={disabled}
          onChange={(e) => {
            const raw = e.target.value;
            const nextG =
              raw === "" ? 0 : Math.max(0, Math.round(Number(raw)));
            if (!Number.isFinite(nextG)) return;
            const total = kg * 1000 + nextG;
            onChange(max !== undefined ? Math.min(max, total) : total);
          }}
        />
        <span>g</span>
      </div>
    </div>
  );
}

export function EditItems({
  initial,
  requestId,
  allocated,
  note,
  locked = false,
  forOrder = false,
  withNote = false,
  manageInventory,
  send,
}: {
  initial: Line[];
  requestId?: string;
  allocated?: { id: number; qty: number }[];
  note?: string;
  locked?: boolean;
  forOrder?: boolean;
  withNote?: boolean;
  manageInventory?: () => void;
  send: (l: Line[], note?: string) => void;
}) {
  const { state, act, notice } = useApp();
  const [b, B] = useState<Basket>(() =>
    initial.length
      ? toBasket(initial)
      : Object.fromEntries((allocated || []).map((a) => [a.id, a.qty])),
  );
  const [enteredNote, setEnteredNote] = useState("");
  const [proposalNote, setProposalNote] = useState("");
  const [restockItem, setRestockItem] = useState<Product | undefined>();
  const [restockQty, setRestockQty] = useState("10");
  const [addDraft, setAddDraft] = useState<{ name: string; seq: number }>();
  const [skippedUnknowns, setSkippedUnknowns] = useState<string[]>([]);
  const [aiQuoteBusy, setAiQuoteBusy] = useState(false);
  const [aiQuoteOut, setAiQuoteOut] = useState<{
    engine: string;
    summary: string;
    unmatched: {
      raw: string;
      substituteId?: number;
      substituteName?: string;
      substitutePrice?: number;
      reason: string;
    }[];
  }>();
  const topInputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const inputRefs = useRef<Record<number, HTMLInputElement | null>>({});
  const searchRef = useRef<HTMLInputElement>(null);
  const products = state.products
    .filter((p) => p.active)
    .map((p) => ({
      ...p,
      ...initial.find((l) => l.id === p.id),
      stock: p.stock,
      reserved: p.reserved || 0,
    }));
  const [query, Q] = useState("");
  const ls = asLines(products, b);
  const allocatedQty = (id: number) =>
    allocated?.find((x) => x.id === id)?.qty || 0;
  const available = (p: Product & { reserved?: number }) =>
    Math.max(
      0,
      p.stock -
        (merchant ? p.reserved || 0 : 0) +
        (forOrder ? initial.find((l) => l.id === p.id)?.qty || 0 : 0),
    );
  const isLocked = (id: number) => locked && initial.some((l) => l.id === id);
  const inventory = products.map((p) => ({
    ...p,
    stock: available(p),
    reserved: 0,
  }));
  const { matches, entryChecks, unknownEntries } = evaluateEntry(
    query,
    inventory,
  );
  const noteAnalysis = note?.trim() ? checkItems(note, inventory) : undefined;
  const matchableNoteItems = noteAnalysis?.checks.filter(
    (c) =>
      c.available &&
      !c.needsCheck &&
      !isLocked(c.id) &&
      (c.required !== undefined || !loose(c.product)),
  );
  const blocked = query.trim()
    ? matches.filter(
        (p) => merchant && available(p) === 0 && allocatedQty(p.id) === 0,
      )
    : [];
  const overStock = ls.some(
    (l) =>
      l.qty >
      available(products.find((p) => p.id === l.id)!) + allocatedQty(l.id),
  );

  function enterItem(product: Product, qty?: number, clearQuery = false) {
    if (isLocked(product.id) || available(product) <= 0) return;
    if (qty === undefined) {
      const input = inputRefs.current[product.id];
      input?.scrollIntoView({ block: "nearest" });
      input?.focus();
      input?.select();
      return;
    }
    if (qty > available(product)) return;
    B((prev) => ({ ...prev, [product.id]: qty }));
    setEnteredNote(
      merchant && requestId
        ? `${product.name} · ${amount(product, qty)} entered (held until customer approves)`
        : "Entered " + product.name + " · " + amount(product, qty),
    );
    if (clearQuery) Q("");
  }

  function applyAllAvailable() {
    if (!noteAnalysis) return;
    const next = { ...b };
    let count = 0;
    for (const c of noteAnalysis.checks) {
      if (!c.available || c.needsCheck || isLocked(c.id)) continue;
      const qty = c.required ?? (loose(c.product) ? undefined : 1);
      if (qty === undefined) continue;
      if (qty > available(c.product)) continue;
      next[c.id] = qty;
      count++;
    }
    B(next);
    if (count > 0) {
      setEnteredNote(
        `Applied ${count} available item(s) to quote (held temporarily on Send)`,
      );
    }
  }

  async function runAiQuoteBuilder() {
    if (!note?.trim()) return;
    setAiQuoteBusy(true);
    try {
      const res = await fetch("/api/ai/quote-builder", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "merchant" },
        body: JSON.stringify({ store: state.store?.id, note }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Quote builder failed");
      const next = { ...b };
      let applied = 0;
      for (const row of data.lines || []) {
        const prod = products.find((x) => x.id === Number(row.id));
        if (!prod || isLocked(prod.id)) continue;
        const cap = available(prod);
        const q = Math.min(cap, Math.max(0, Number(row.qty) || 0));
        if (q > 0) {
          next[prod.id] = q;
          applied++;
        }
      }
      B(next);
      setAiQuoteOut({
        engine: data.engine,
        summary: data.summary,
        unmatched: Array.isArray(data.unmatched) ? data.unmatched : [],
      });
      setEnteredNote(
        applied > 0
          ? `${data.engine}: matched ${applied} available item(s) into quote`
          : data.summary || "No available matches found",
      );
    } catch (err: any) {
      notice(err?.message || "Could not run AI quote builder", true);
    } finally {
      setAiQuoteBusy(false);
    }
  }

  function saveRestock() {
    if (!restockItem) return;
    const qty = Math.round(Number(restockQty));
    if (!Number.isSafeInteger(qty) || qty < 1) {
      notice("Enter positive stock quantity", true);
      return;
    }
    act(
      {
        op: "product",
        previous: restockItem.stock,
        product: { ...restockItem, stock: restockItem.stock + qty },
      },
      () => {
        setEnteredNote(
          `Restocked ${restockItem.name} (+${amount(restockItem, qty)})`,
        );
        setRestockItem(undefined);
      },
    );
  }

  function renderCheckRows(
    checks: ItemCheck[],
    unknowns: string[],
    prefix: string,
    clearQuery: boolean,
    unknownLabel: string,
  ) {
    const activeUnknowns =
      prefix === "note"
        ? unknowns.filter((u) => !skippedUnknowns.includes(u))
        : unknowns;
    const renderUnknownRow = (item: string, index: number) => (
      <div
        className="availability-row needs-check"
        key={prefix + "-unknown-" + index}
      >
        <span>{item}</span>
        <div className="row wrap">
          <strong>{unknownLabel}</strong>
          {merchant && (requestId || forOrder) && (
            <>
              <button
                type="button"
                className="outline blue-tint enter-btn"
                onClick={() =>
                  setAddDraft((prev) => ({
                    name: item,
                    seq: (prev?.seq || 0) + 1,
                  }))
                }
              >
                + Add to inventory
              </button>
              <button
                type="button"
                className="outline amber-tint enter-btn"
                onClick={() => {
                  searchRef.current?.focus();
                  searchRef.current?.scrollIntoView({ block: "nearest" });
                }}
              >
                Swap item
              </button>
              {prefix === "note" && (
                <button
                  type="button"
                  className="cancel-link enter-btn"
                  onClick={() =>
                    setSkippedUnknowns((prev) =>
                      prev.includes(item) ? prev : [...prev, item],
                    )
                  }
                >
                  Skip
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
    return (
      <>
        {checks.map((item, index) => {
          const qty = item.needsCheck
            ? undefined
            : (item.required ?? (loose(item.product) ? undefined : 1));
          const currentVal = b[item.id] || 0;
          const isEntered = !clearQuery && currentVal > 0;
          const maxQty =
            available(item.product) + allocatedQty(item.id);
          return (
            <div
              className={
                "availability-row " +
                (item.needsCheck
                  ? "needs-check"
                  : item.available
                    ? "in-stock"
                    : "out-stock") +
                (isEntered ? " is-entered" : "")
              }
              key={item.id + "-" + prefix + "-" + index}
            >
              <span>
                {item.name}
                {item.required !== undefined &&
                  !Number.isNaN(item.required) &&
                  " · " + amount(item.product, item.required)}
                {isEntered && (
                  <small className="stock-available" style={{ fontWeight: 750 }}>
                    ✓ Entered · {amount(item.product, currentVal)}
                  </small>
                )}
                {item.matchedFrom && (
                  <small style={{ display: "block", fontWeight: 400 }}>
                    Matched from “{item.matchedFrom}”
                  </small>
                )}
              </span>
              <div className="row wrap">
                <strong>{item.status}</strong>
                {item.available &&
                  !item.needsCheck &&
                  !isLocked(item.id) &&
                  (prefix === "note" &&
                  (isEntered || (loose(item.product) && qty === undefined)) ? (
                    loose(item.product) ? (
                      <>
                        <WeightInput
                          value={currentVal}
                          onChange={(grams) =>
                            B((prev) => ({ ...prev, [item.id]: grams }))
                          }
                          kgAriaLabel={"List kg " + item.id}
                          gramsAriaLabel={"List g " + item.id}
                          max={merchant ? maxQty : undefined}
                        />
                        {isEntered && (
                          <button
                            type="button"
                            className="cancel-link enter-btn"
                            title="Clear item"
                            onClick={() =>
                              B((prev) => ({ ...prev, [item.id]: 0 }))
                            }
                          >
                            Remove
                          </button>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="inline-stepper">
                          <button
                            type="button"
                            aria-label="Decrease quantity"
                            onClick={() =>
                              B((prev) => ({
                                ...prev,
                                [item.id]: Math.max(0, currentVal - 1),
                              }))
                            }
                          >
                            -
                          </button>
                          <input
                            ref={(el) => {
                              topInputRefs.current[item.id] = el;
                            }}
                            aria-label={"List qty " + item.id}
                            type="number"
                            min="0"
                            max={merchant ? maxQty : undefined}
                            value={currentVal || ""}
                            onChange={(e) => {
                              const next = Math.max(
                                0,
                                Math.round(Number(e.target.value) || 0),
                              );
                              B((prev) => ({
                                ...prev,
                                [item.id]: merchant
                                  ? Math.min(maxQty, next)
                                  : next,
                              }));
                            }}
                          />
                          <button
                            type="button"
                            aria-label="Increase quantity"
                            onClick={() =>
                              B((prev) => ({
                                ...prev,
                                [item.id]: merchant
                                  ? Math.min(maxQty, currentVal + 1)
                                  : currentVal + 1,
                              }))
                            }
                          >
                            +
                          </button>
                        </div>
                        <button
                          type="button"
                          className="outline enter-btn"
                          onClick={() => {
                            topInputRefs.current[item.id]?.focus();
                            topInputRefs.current[item.id]?.select();
                          }}
                        >
                          Edit
                        </button>
                      </>
                    )
                  ) : (
                    <button
                      type="button"
                      className="outline enter-btn"
                      onClick={() => enterItem(item.product, qty, clearQuery)}
                    >
                      {qty !== undefined
                        ? "Enter " + amount(item.product, qty)
                        : "Enter qty"}
                    </button>
                  ))}
                {!item.available &&
                  !item.needsCheck &&
                  merchant &&
                  (requestId || forOrder) && (
                    <button
                      type="button"
                      className="outline enter-btn"
                      onClick={() => {
                        const stockProduct = products.find(
                          (product) => product.id === item.id,
                        );
                        if (!stockProduct) return;
                        setRestockItem(stockProduct);
                        setRestockQty(loose(stockProduct) ? "1000" : "10");
                      }}
                    >
                      Restock
                    </button>
                  )}
              </div>
            </div>
          );
        })}
        {prefix === "note" && unknowns.length > 2 ? (
          <details className="original-list-text amber-summary">
            <summary>
              {activeUnknowns.length} items not in your shop (tap to add or
              swap)
              {skippedUnknowns.length > 0 &&
                ` · ${skippedUnknowns.length} skipped`}
            </summary>
            <div className="stack">
              {activeUnknowns.map(renderUnknownRow)}
              {skippedUnknowns.length > 0 && (
                <button
                  type="button"
                  className="linklike"
                  onClick={() => setSkippedUnknowns([])}
                >
                  Show {skippedUnknowns.length} skipped items
                </button>
              )}
            </div>
          </details>
        ) : (
          activeUnknowns.map(renderUnknownRow)
        )}
      </>
    );
  }

  return (
    <div className="stack">
      {noteAnalysis && (
        <aside className="list-availability quote-note">
          <div className="row between wrap">
            <b>From customer's list</b>
            <div className="row wrap" style={{ gap: 6 }}>
              {merchant && note?.trim() && (
                <button
                  type="button"
                  className="outline blue-tint enter-btn"
                  disabled={aiQuoteBusy}
                  onClick={runAiQuoteBuilder}
                >
                  <Sparkles size={13} />
                  <span>{aiQuoteBusy ? "Building..." : "AI Auto-Fill Quote"}</span>
                </button>
              )}
              {merchant && (matchableNoteItems?.length ?? 0) > 0 && (
                <button
                  type="button"
                  className="outline enter-btn"
                  onClick={applyAllAvailable}
                >
                  Add {matchableNoteItems!.length} matched item
                  {matchableNoteItems!.length === 1 ? "" : "s"}
                </button>
              )}
            </div>
          </div>
          {aiQuoteOut && (
            <div className="stack" style={{ gap: 5, marginTop: 4 }}>
              <small>
                <b>{aiQuoteOut.engine}:</b> {aiQuoteOut.summary}
              </small>
              {aiQuoteOut.unmatched.map((u, idx) => (
                <div className="row between wrap availability-row needs-check" key={"ai-unm-" + idx}>
                  <small>
                    <b>{u.raw}</b> · {u.reason}
                  </small>
                  {u.substituteId !== undefined && u.substituteName && (
                    <button
                      type="button"
                      className="outline blue-tint enter-btn"
                      onClick={() => {
                        const subProd = products.find((x) => x.id === u.substituteId);
                        if (subProd) {
                          enterItem(
                            subProd,
                            loose(subProd) ? Math.min(available(subProd), 500) : 1,
                          );
                        }
                      }}
                    >
                      Use {u.substituteName}
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
          {note &&
            (note.length > 70 || note.includes("\n") ? (
              <details className="original-list-text">
                <summary>View raw list text</summary>
                <div className="request-note">{note}</div>
              </details>
            ) : (
              <small>{note}</small>
            ))}
          {renderCheckRows(
            noteAnalysis.checks,
            noteAnalysis.unknown,
            "note",
            false,
            "Not matched · Shop will confirm",
          )}
        </aside>
      )}
      {restockItem && (
        <div className="card stack">
          <div className="row between">
            <b>Restock {restockItem.name}</b>
            <button
              type="button"
              className="cancel-link"
              onClick={() => setRestockItem(undefined)}
            >
              Cancel
            </button>
          </div>
          <div className="row wrap">
            {loose(restockItem) ? (
              <div className="stack grow">
                <small>Add stock (kg &amp; g)</small>
                <WeightInput
                  value={Number(restockQty) || 0}
                  onChange={(grams) => setRestockQty(String(grams))}
                  gramsAriaLabel="Restock grams"
                />
              </div>
            ) : (
              <label className="grow">
                Add packets / units
                <input
                  type="number"
                  min="1"
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                />
              </label>
            )}
            <button type="button" className="primary" onClick={saveRestock}>
              Save stock
            </button>
          </div>
        </div>
      )}
      <form
        className="row item-entry"
        onSubmit={(e) => {
          e.preventDefault();
          const firstAvailable = entryChecks.find(
            (c) => c.available && !c.needsCheck && !isLocked(c.id),
          );
          if (!firstAvailable) return;
          const qty =
            firstAvailable.required ??
            (loose(firstAvailable.product) ? undefined : 1);
          enterItem(firstAvailable.product, qty, qty !== undefined);
        }}
      >
        <input
          ref={searchRef}
          type="search"
          placeholder="Enter or find an item (e.g. 1 kg dal, milk)"
          value={query}
          onChange={(e) => {
            Q(e.target.value);
            setEnteredNote("");
          }}
        />
        {entryChecks.some(
          (c) => c.available && !c.needsCheck && !isLocked(c.id),
        ) && (
          <button type="submit" className="outline enter-btn">
            Enter
          </button>
        )}
      </form>
      {(entryChecks.length > 0 || unknownEntries.length > 0) && (
        <div className="list-availability item-check" aria-live="polite">
          {renderCheckRows(
            entryChecks,
            unknownEntries,
            "entry",
            true,
            "Not matched · Shop will confirm",
          )}
        </div>
      )}
      {enteredNote && <small className="stock-available">{enteredNote}</small>}
      <small>
        <b>Shop items</b> ({matches.length}
        {ls.length ? ` · ${ls.length} selected first` : ""}) — type qty or
        weight (kg / g)
      </small>
      <div className="choices">
        {[...matches]
          .sort(
            (x, y) =>
              Number((b[y.id] || 0) > 0) - Number((b[x.id] || 0) > 0),
          )
          .map((p) => {
          const avail = available(p);
          const pre = allocatedQty(p.id);
          const maxQty = avail + pre;
          const isSelected = (b[p.id] || 0) > 0;
          return (
            <div
              key={p.id}
              className={
                "row between choice-row" + (isSelected ? " is-entered" : "")
              }
            >
              <Photo p={p} />
              <span className="grow">
                <b>{p.name}</b>{" "}
                {productTeluguLabel(p) && (
                  <small className="te-pill">{productTeluguLabel(p)}</small>
                )}{" "}
                · {money(p.price)} / {p.unit}
                {p.mrpPrice && <small>MRP {money(p.mrpPrice)}</small>}
                {isSelected && (
                  <span className="inv-badge ok">
                    ✓ {amount(p, b[p.id])}
                  </span>
                )}
                <small
                  className={
                    avail || pre ? "stock-available" : "stock-unavailable"
                  }
                >
                  {avail
                    ? "Available · " +
                      amount(p, avail) +
                      (pre ? " (" + amount(p, pre) + " entered)" : "")
                    : pre
                      ? amount(p, pre) + " entered · 0 remaining"
                      : "Out of stock"}
                </small>
              </span>
              {loose(p) ? (
                <WeightInput
                  value={b[p.id] || 0}
                  onChange={(grams) => B({ ...b, [p.id]: grams })}
                  gramsAriaLabel={p.name}
                  max={merchant ? maxQty : undefined}
                  disabled={isLocked(p.id) || (maxQty === 0 && !b[p.id])}
                  gramsRef={(el) => {
                    inputRefs.current[p.id] = el;
                  }}
                />
              ) : (
                <input
                  ref={(el) => {
                    inputRefs.current[p.id] = el;
                  }}
                  aria-label={p.name}
                  type="number"
                  placeholder="qty"
                  min="0"
                  value={b[p.id] || ""}
                  onChange={(e) => B({ ...b, [p.id]: +e.target.value })}
                  max={merchant ? maxQty : undefined}
                  disabled={isLocked(p.id) || (maxQty === 0 && !b[p.id])}
                />
              )}
            </div>
          );
        })}
      </div>
      {!!blocked.length && manageInventory && (
        <aside className="stock-warning">
          <span>
            {blocked.map((p) => p.name).join(", ")}{" "}
            {blocked.length === 1 ? "has" : "have"} no stock available. Update
            the on-hand count before quoting.
          </span>
          <button
            type="button"
            className="outline"
            onClick={() => manageInventory()}
          >
            Open inventory
          </button>
        </aside>
      )}
      {ls.length > 0 && (
        <aside className="selected-strip">
          <div className="row between wrap">
            <b>
              Selected ({ls.length} {ls.length === 1 ? "item" : "items"})
            </b>
            <strong>{money(bill(ls))}</strong>
          </div>
          <small>
            {ls.map((l) => `${l.name} (${amount(l, l.qty)})`).join(" · ")}
          </small>
        </aside>
      )}
      {merchant && (requestId || forOrder) && (
        <QuickAddProduct
          key={addDraft?.seq || 0}
          initialName={addDraft?.name || ""}
          startOpen={Boolean(addDraft)}
          onAdded={(added) => {
            B((prev) => ({
              ...prev,
              [added.id]: loose(added) ? Math.min(added.stock, 500) : 1,
            }));
            Q(added.name);
            setEnteredNote("Added " + added.name + " to inventory");
            setAddDraft(undefined);
          }}
        />
      )}
      {withNote && (
        <label>
          Note to shopper (optional)
          <input
            maxLength={140}
            value={proposalNote}
            onChange={(e) => setProposalNote(e.target.value)}
            placeholder="e.g. Only Aashirvaad available today"
          />
        </label>
      )}
      <div className="modal-sticky-cta">
        <button
          type="button"
          disabled={!ls.length || overStock}
          className="primary"
          onClick={() => send(ls, proposalNote.trim() || undefined)}
        >
          Send for approval · {ls.length} items
          {ls.length > 0 ? " (" + money(bill(ls)) + ")" : ""}
        </button>
      </div>
    </div>
  );
}
async function queryPermState(
  name: "camera" | "microphone",
): Promise<"granted" | "denied" | "prompt" | "unknown"> {
  try {
    const res = await navigator.permissions?.query({
      name: name as PermissionName,
    });
    return (res?.state as any) || "unknown";
  } catch {
    return "unknown";
  }
}

export type HighResCameraHandle = {
  stream: MediaStream;
  track?: MediaStreamTrack;
  hasTorch: boolean;
  setTorch: (on: boolean) => Promise<boolean>;
  resolution: string;
};

/**
 * Opens a high-resolution camera stream (1080p ideal + continuous autofocus) with safe fallbacks.
 */
export async function openHighResCamera(opts?: {
  deviceId?: string;
  facingMode?: "environment" | "user";
}): Promise<HighResCameraHandle> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera API unavailable");
  }
  const primaryVideo: MediaTrackConstraints = opts?.deviceId
    ? {
        deviceId: { exact: opts.deviceId },
        width: { ideal: 1920, min: 640 },
        height: { ideal: 1080, min: 480 },
        frameRate: { ideal: 30, min: 15 },
      }
    : {
        facingMode: { ideal: opts?.facingMode || "environment" },
        width: { ideal: 1920, min: 640 },
        height: { ideal: 1080, min: 480 },
        frameRate: { ideal: 30, min: 15 },
      };

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: primaryVideo,
      audio: false,
    });
  } catch {
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: opts?.facingMode || "environment" },
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
        audio: false,
      });
    } catch {
      stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });
    }
  }

  const track = stream.getVideoTracks()[0];
  let hasTorch = false;
  let resolution = "HD";
  if (track) {
    const caps: any = track.getCapabilities?.() || {};
    hasTorch = Boolean(caps.torch);
    const adv: any[] = [];
    if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
      adv.push({ focusMode: "continuous" });
    }
    if (Array.isArray(caps.exposureMode) && caps.exposureMode.includes("continuous")) {
      adv.push({ exposureMode: "continuous" });
    }
    if (
      Array.isArray(caps.whiteBalanceMode) &&
      caps.whiteBalanceMode.includes("continuous")
    ) {
      adv.push({ whiteBalanceMode: "continuous" });
    }
    if (adv.length && track.applyConstraints) {
      await track.applyConstraints({ advanced: adv } as any).catch(() => {});
    }
    const settings = track.getSettings?.() || {};
    if (settings.width && settings.height) {
      resolution = `${settings.width}×${settings.height}`;
    }
  }

  return {
    stream,
    track,
    hasTorch,
    resolution,
    setTorch: async (on: boolean) => {
      if (!track || !hasTorch || !track.applyConstraints) return false;
      try {
        await track.applyConstraints({ advanced: [{ torch: on }] } as any);
        return true;
      } catch {
        return false;
      }
    },
  };
}

/**
 * Ensures microphone permission is granted before invoking SpeechRecognition.
 */
export async function requestMicPermissionForVoice(): Promise<
  "granted" | "denied" | "error"
> {
  if (!navigator.mediaDevices?.getUserMedia) return "granted";
  const st = await queryPermState("microphone");
  if (st === "granted") return "granted";
  if (st === "denied") return "denied";
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: false,
    });
    s.getTracks().forEach((t) => t.stop());
    return "granted";
  } catch (err: any) {
    if (
      err?.name === "NotAllowedError" ||
      err?.name === "PermissionDeniedError" ||
      err?.name === "SecurityError"
    ) {
      return "denied";
    }
    return "error";
  }
}

/**
 * Requests Camera + Mic permission proactively once on app/web startup
 * (or on first tap if browser blocks non-gesture startup requests) and releases streams immediately.
 */
export function AutoMediaPermissionRequester() {
  useEffect(() => {
    if (!navigator.mediaDevices?.getUserMedia) return;
    let cancelled = false;
    let removeGesture: (() => void) | undefined;

    const unlockOnce = async () => {
      if (cancelled) return;
      const [cam, mic] = await Promise.all([
        queryPermState("camera"),
        queryPermState("microphone"),
      ]);
      const wantCam = cam === "prompt" || cam === "unknown";
      const wantMic = mic === "prompt" || mic === "unknown";
      if (!wantCam && !wantMic) return;
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: wantCam,
          audio: wantMic,
        });
        s.getTracks().forEach((t) => t.stop());
      } catch {
        // Fallback: try asking independently if device lacks either hardware piece
        for (const constraint of [
          ...(wantMic ? [{ audio: true, video: false }] : []),
          ...(wantCam ? [{ video: true, audio: false }] : []),
        ]) {
          try {
            const s = await navigator.mediaDevices.getUserMedia(constraint);
            s.getTracks().forEach((t) => t.stop());
          } catch {
            // Attach one-shot gesture unlock if blocked before interaction
            if (!cancelled && !removeGesture) {
              const onTap = () => {
                cleanup();
                void unlockOnce();
              };
              const cleanup = () => {
                window.removeEventListener("pointerdown", onTap, true);
                removeGesture = undefined;
              };
              removeGesture = cleanup;
              window.addEventListener("pointerdown", onTap, {
                capture: true,
                passive: true,
                once: true,
              });
            }
          }
        }
      }
    };

    const askedKey = "neki:auto-media-asked";
    let timer: number | undefined;
    if (sessionStorage.getItem(askedKey) !== "1") {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        sessionStorage.setItem(askedKey, "1");
        void unlockOnce();
      }, 950);
    }

    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
      removeGesture?.();
    };
  }, []);

  return null;
}

export function Scanner({ read }: { read: (s: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [error, E] = useState("");
  useEffect(() => {
    let stop = false,
      stream: MediaStream | undefined;
    async function start() {
      try {
        const [{ default: scan }, cam] = await Promise.all([
          import("jsqr"),
          openHighResCamera({ facingMode: "environment" }),
        ]);
        stream = cam.stream;
        if (stop) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const v = ref.current!;
        v.srcObject = stream;
        await v.play().catch(() => {});
        const canvas = document.createElement("canvas");
        canvas.width = 480;
        canvas.height = 360;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        function tick() {
          if (stop) return;
          if (v.readyState >= 2 && v.videoWidth > 0) {
            ctx.drawImage(v, 0, 0, 480, 360);
            const code = scan(ctx.getImageData(0, 0, 480, 360).data, 480, 360);
            if (code) {
              read(code.data);
              return;
            }
          }
          setTimeout(tick, 180);
        }
        tick();
      } catch {
        E("Camera unavailable. Enter the pickup PIN instead.");
      }
    }
    start();
    return () => {
      stop = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  return (
    <>
      {error || (
        <>
          <ScanLine /> <video autoPlay muted playsInline ref={ref} />
        </>
      )}
    </>
  );
}
export function QR({
  value,
  size = 210,
  label = "Pickup QR",
}: {
  value: string;
  size?: number;
  label?: string;
}) {
  const [url, set] = useState("");
  useEffect(() => {
    let valid = true;
    import("qrcode")
      .then((m) => m.default.toDataURL(value, { width: size, margin: 1 }))
      .then((u) => {
        if (valid) set(u);
      });
    return () => {
      valid = false;
    };
  }, [value, size]);
  return url ? (
    <img src={url} width={size} height={size} alt={label} />
  ) : null;
}

export function AccountMenu({
  name,
  subtitle,
  badge,
  accent = "green",
  items,
  onLogout,
  onLogoutAll,
  logoutLabel = "Sign out",
}: {
  name: string;
  subtitle: string;
  badge?: string;
  accent?: "green" | "teal" | "indigo";
  items: {
    label: string;
    detail?: string;
    badge?: string | number;
    icon?: React.ReactNode;
    onClick: () => void;
  }[];
  onLogout: () => void;
  onLogoutAll?: () => void;
  logoutLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const initial = (name || "A").trim().charAt(0).toUpperCase() || "A";

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="account-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        aria-label="Account"
        aria-expanded={open}
        className={`account-menu-trigger accent-${accent}`}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={`account-avatar-dot accent-${accent}`}>{initial}</span>
        <span className="account-name-chip">{name}</span>
        {badge && <span className="account-role-chip">{badge}</span>}
        <ChevronDown size={14} className="account-caret" />
      </button>
      {open && (
        <div className="account-popover card" role="menu">
          <div className="account-popover-head row">
            <span className={`account-avatar-dot lg accent-${accent}`}>
              {initial}
            </span>
            <div className="stack-tight grow">
              <b>{name}</b>
              <small>{subtitle}</small>
            </div>
          </div>
          <div className="account-popover-list">
            {items.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                className="account-popover-item"
                onClick={() => {
                  setOpen(false);
                  item.onClick();
                }}
              >
                {item.icon && <span className="popover-ic">{item.icon}</span>}
                <span className="stack-tight grow">
                  <b>{item.label}</b>
                  {item.detail && <small>{item.detail}</small>}
                </span>
                {item.badge !== undefined && Number(item.badge) > 0 && (
                  <span className="pill">{item.badge}</span>
                )}
              </button>
            ))}
          </div>
          <div className="account-popover-foot stack-tight">
            <button
              type="button"
              className="outline"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
            >
              <LogOut size={15} />
              <span>{logoutLabel}</span>
            </button>
            {onLogoutAll && (
              <button
                type="button"
                className="linklike"
                onClick={() => {
                  setOpen(false);
                  onLogoutAll();
                }}
              >
                Sign out all devices
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function SiteFooter({
  showCustomerLink = false,
  showMerchantLinks = true,
  showAdminLink = true,
}: {
  storeLabel?: string;
  showCustomerLink?: boolean;
  showMerchantLinks?: boolean;
  showAdminLink?: boolean;
}) {
  const year = new Date().getFullYear();
  return (
    <footer className="row between wrap site-footer">
      <div className="footer-copy">
        <span>© {year} NearbyKiranam. All rights reserved.</span>
        <span className="footer-sep" aria-hidden="true">·</span>
        <span>Developed by Lagishetti Vignesh</span>
      </div>
      <div className="row wrap footer-links">
        {showCustomerLink && (
          <a href={customerPath("/login")} {...portalLinkProps(customerPath("/login"))}>
            Customer Sign In
          </a>
        )}
        <a href={customerPath("/privacy")}>Privacy Policy</a>
        <a href={customerPath("/terms")}>Terms of Service</a>
        {showMerchantLinks && (
          <>
            <a href={customerPath("/apply")}>Partner With Us</a>
            <a href="/merchant/" {...portalLinkProps("/merchant")}>
              Merchant Portal
            </a>
          </>
        )}
        {showAdminLink && (
          <a href="/admin/" {...portalLinkProps("/admin")}>
            Admin Portal
          </a>
        )}
      </div>
    </footer>
  );
}

export function readImageFile(
  file: File | undefined,
  maxBytes: number,
  notice: (s: string, failure?: boolean) => void,
  onLoad: (dataUrl: string) => void,
) {
  if (!file) return;
  const hardLimit = Math.max(maxBytes, 15000000);
  if (file.size > hardLimit) {
    notice(`Choose a photo under ${Math.round(hardLimit / 1000000)} MB`, true);
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => notice("Could not read selected photo", true);
  reader.onload = () => {
    const rawUrl = String(reader.result || "");
    if (!rawUrl) return;
    if (file.size <= 350000 && /^data:image\/jpeg/i.test(rawUrl)) {
      onLoad(rawUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const scale = Math.min(1, 1400 / Math.max(img.width, img.height, 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          onLoad(rawUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        onLoad(canvas.toDataURL("image/jpeg", 0.86));
      } catch {
        onLoad(rawUrl);
      }
    };
    img.onerror = () => onLoad(rawUrl);
    img.src = rawUrl;
  };
  reader.readAsDataURL(file);
}
