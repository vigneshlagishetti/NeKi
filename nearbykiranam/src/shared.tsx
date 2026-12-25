import React, {
  useState,
  useEffect,
  useRef,
  createContext,
  useContext,
} from "react";
import { Minus, Plus, X, ShoppingBag, Store, ScanLine } from "lucide-react";
import { checkItems, evaluateEntry, ItemCheck } from "./ListAvailability";
import {
  AuditEntry,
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
export const merchant = location.pathname === "/merchant";
export const isAdmin = location.pathname === "/admin";
export const isApply = location.pathname === "/apply";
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
  applications?: PartnerApplication[];
  audits?: AuditEntry[];
  defaultAdminPassword?: boolean;
  auth?: {
    demoOtp: boolean;
    smsOtp: boolean;
    emailOtp: boolean;
    googleOAuth: boolean;
    passwordAuth: boolean;
    storageMode: "supabase" | "database";
    dbMode: "postgres" | "pglite";
  };
};
export type Data = {
  state: State;
  selectStore: (idOrCode: string) => void;
  act: (
    a: Record<string, unknown>,
    success?: (r: any) => void,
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
  return p.id < 16 ? (
    <img className="photo" src={"/" + p.id + ".webp"} alt={p.name} />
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
export function Auth({ after }: { after?: () => void }) {
  const { state, act, selectStore } = useApp();
  const caps = state.auth;
  const otpAvailable = !caps || caps.demoOtp || caps.smsOtp;
  const [authMode, setAuthMode] = useState<"otp" | "password" | "email">(
    otpAvailable ? "otp" : "password",
  );
  const [registerMode, setRegisterMode] = useState(false);
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [emailSent, setEmailSent] = useState(false);
  const [name, N] = useState(""),
    [phone, P] = useState(""),
    [email, E] = useState(""),
    [password, S] = useState(""),
    [staffLogin, setStaffLogin] = useState(false),
    [storePick, setStorePick] = useState(state.store?.id || "pooja");

  const isCustomer = !merchant && !isAdmin;

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (isCustomer) {
          if (authMode === "password") {
            act(
              {
                op: "login",
                authType: "password",
                register: registerMode,
                name,
                phone,
                password,
              },
              after,
            );
            return;
          }
          if (authMode === "email") {
            if (!emailSent) {
              act({ op: "email_otp", email }, () => setEmailSent(true));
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
                after,
              );
            }
            return;
          }
          if (!otpSent && !code) {
            act({ op: "otp", phone }, (r) => {
              setOtpSent(true);
              if (r?.code) setCode(r.code);
            });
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
            after,
          );
          return;
        }
        act(
          {
            op: "login",
            name,
            phone: merchant && !staffLogin ? "" : phone,
            password,
            code: password,
            ...(merchant ? { store: storePick } : {}),
          },
          after,
        );
      }}
    >
      {isAdmin ? (
        <>
          <Store size={36} />
          <h2>Platform admin sign in</h2>
          {state.defaultAdminPassword && (
            <aside>
              Local demo admin password <b>neki-admin</b>
            </aside>
          )}
        </>
      ) : merchant ? (
        <>
          <Store size={36} />
          <h2>Merchant sign in</h2>
          {state.defaultPassword && (
            <aside>
              Local demo password <b>neki-demo</b>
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
          {staffLogin ? (
            <label>
              Staff mobile
              <input
                type="tel"
                name="staff_phone"
                autoComplete="off"
                placeholder="10-digit staff phone"
                maxLength={10}
                value={phone}
                onChange={(e) => P(e.target.value)}
              />
            </label>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setStaffLogin(!staffLogin);
              P("");
            }}
          >
            {staffLogin
              ? "Use default store owner login"
              : "Sign in as team member (Manager / Packer / Cashier)"}
          </button>
        </>
      ) : (
        <>
          <p>Sign in to order from {state.store?.name || "Pooja Kiranam"}.</p>
          <div className="row tabs">
            {otpAvailable && (
              <button
                type="button"
                className={authMode === "otp" ? "outline" : ""}
                onClick={() => {
                  setAuthMode("otp");
                  S("");
                }}
              >
                Mobile OTP
              </button>
            )}
            <button
              type="button"
              className={authMode === "password" ? "outline" : ""}
              onClick={() => {
                setAuthMode("password");
                S("");
              }}
            >
              Mobile + PIN
            </button>
            {caps?.emailOtp && (
              <button
                type="button"
                className={authMode === "email" ? "outline" : ""}
                onClick={() => {
                  setAuthMode("email");
                  S("");
                }}
              >
                Email OTP
              </button>
            )}
          </div>

          {authMode === "password" && (
            <>
              <div className="row wrap">
                <button
                  type="button"
                  className={!registerMode ? "outline blue-tint" : ""}
                  onClick={() => setRegisterMode(false)}
                >
                  Existing account
                </button>
                <button
                  type="button"
                  className={registerMode ? "outline blue-tint" : ""}
                  onClick={() => setRegisterMode(true)}
                >
                  Create account
                </button>
              </div>
              {registerMode && (
                <label>
                  Your name
                  <input
                    required
                    maxLength={60}
                    value={name}
                    onChange={(e) => N(e.target.value)}
                  />
                </label>
              )}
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
              <label>
                PIN or password
                <input
                  type="password"
                  required
                  minLength={4}
                  maxLength={64}
                  placeholder="4+ characters"
                  autoComplete={
                    registerMode ? "new-password" : "current-password"
                  }
                  value={password}
                  onChange={(e) => S(e.target.value)}
                />
              </label>
            </>
          )}

          {authMode === "email" && (
            <>
              <label>
                Your name
                <input
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => N(e.target.value)}
                />
              </label>
              <label>
                Mobile number (for shop pickup pass)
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
              <label>
                Email address
                <input
                  type="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => {
                    E(e.target.value);
                    setEmailSent(false);
                  }}
                />
              </label>
              {emailSent && (
                <label>
                  Email verification code
                  <input
                    type="text"
                    required
                    autoComplete="one-time-code"
                    placeholder="6-digit code from your email"
                    value={password}
                    onChange={(e) => S(e.target.value)}
                  />
                </label>
              )}
            </>
          )}

          {authMode === "otp" && (
            <>
              <label>
                Your name
                <input
                  required
                  maxLength={60}
                  value={name}
                  onChange={(e) => N(e.target.value)}
                />
              </label>
              <label>
                Mobile number
                <input
                  type="tel"
                  required
                  pattern="[6-9][0-9]{9}"
                  placeholder={
                    caps?.smsOtp ? "10-digit mobile number" : "10-digit demo number"
                  }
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
                <aside>
                  Demo code <strong>{code}</strong> · No SMS sent
                </aside>
              ) : otpSent ? (
                <aside>Verification code sent to +91 {phone}</aside>
              ) : (
                <small>
                  {caps?.smsOtp
                    ? "We will send a 6-digit verification code via SMS."
                    : "Local simulation. Use a fictional number."}
                </small>
              )}
            </>
          )}
        </>
      )}
      {(merchant || isAdmin || (authMode === "otp" && (otpSent || code))) && (
        <label>
          {merchant || isAdmin ? "Password" : "Verification code"}
          <input
            type={merchant || isAdmin ? "password" : "text"}
            required
            autoComplete={
              merchant || isAdmin ? "current-password" : "one-time-code"
            }
            value={password}
            onChange={(e) => S(e.target.value)}
          />
        </label>
      )}
      <button className="primary">
        {isAdmin
          ? "Open platform admin"
          : merchant
            ? "Open dashboard"
            : authMode === "password"
              ? registerMode
                ? "Create account & continue"
                : "Sign in"
              : authMode === "email"
                ? emailSent
                  ? "Verify email & continue"
                  : "Send email code"
                : otpSent || code
                  ? "Verify & continue"
                  : caps?.smsOtp
                    ? "Send SMS code"
                    : "Get demo code"}
      </button>
      {isCustomer && authMode === "otp" && (otpSent || code) && (
        <button
          type="button"
          onClick={() => {
            setCode("");
            setOtpSent(false);
          }}
        >
          Change number or resend
        </button>
      )}
      {isCustomer && caps?.googleOAuth && (
        <a className="outline auth-google-btn" href="/api/auth/google">
          Continue with Google
        </a>
      )}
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
                <b>{p.name}</b> · {money(p.price)} / {p.unit}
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
export function Scanner({ read }: { read: (s: string) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [error, E] = useState("");
  useEffect(() => {
    let stop = false,
      stream: MediaStream | undefined;
    async function start() {
      try {
        const { default: scan } = await import("jsqr");
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (stop) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const v = ref.current!;
        v.srcObject = stream;
        await v.play();
        const canvas = document.createElement("canvas");
        canvas.width = 480;
        canvas.height = 360;
        const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
        function tick() {
          if (stop) return;
          ctx.drawImage(v, 0, 0, 480, 360);
          const code = scan(ctx.getImageData(0, 0, 480, 360).data, 480, 360);
          if (code) read(code.data);
          else setTimeout(tick, 220);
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
          <ScanLine /> <video muted playsInline ref={ref} />
        </>
      )}
    </>
  );
}
export function QR({ value }: { value: string }) {
  const [url, set] = useState("");
  useEffect(() => {
    let valid = true;
    import("qrcode")
      .then((m) => m.default.toDataURL(value, { width: 210 }))
      .then((u) => {
        if (valid) set(u);
      });
    return () => {
      valid = false;
    };
  }, [value]);
  return url ? (
    <img src={url} width="210" height="210" alt="Pickup QR" />
  ) : null;
}
