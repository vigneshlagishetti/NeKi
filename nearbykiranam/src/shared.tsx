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
  products: (Product & { reserved?: number })[];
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
  const [code, setCode] = useState("");
  const [name, N] = useState(""),
    [phone, P] = useState(""),
    [password, S] = useState(""),
    [staffLogin, setStaffLogin] = useState(false),
    [storePick, setStorePick] = useState(state.store?.id || "pooja");
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!merchant && !isAdmin && !code)
          act({ op: "otp", phone }, (r) => setCode(r.code));
        else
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
              placeholder="10-digit demo number"
              maxLength={10}
              value={phone}
              onChange={(e) => {
                P(e.target.value);
                setCode("");
              }}
            />
          </label>
          {code ? (
            <aside>
              Demo code <strong>{code}</strong> · No SMS sent
            </aside>
          ) : (
            <small>Local simulation. Use a fictional number.</small>
          )}
        </>
      )}
      {(merchant || isAdmin || code) && (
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
            : code
              ? "Verify & continue"
              : "Get demo code"}
      </button>
      {code && (
        <button type="button" onClick={() => setCode("")}>
          Change number or resend
        </button>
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

  useEffect(() => {
    if (startOpen) {
      setOpen(true);
      if (initialName) setName(initialName);
    }
  }, [initialName, startOpen]);

  if (!open) {
    return (
      <button
        type="button"
        className="outline"
        onClick={() => setOpen(true)}
      >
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
    <div className="card stack">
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
        (forOrder || requestId
          ? initial.find((l) => l.id === p.id)?.qty || 0
          : 0),
    );
  const isLocked = (id: number) => locked && initial.some((l) => l.id === id);
  const inventory = products.map((p) => ({ ...p, stock: available(p) }));
  const { matches, entryChecks, unknownEntries } = evaluateEntry(
    query,
    inventory,
  );
  const noteAnalysis = note?.trim() ? checkItems(note, inventory) : undefined;
  const blocked = matches.filter(
    (p) => merchant && available(p) === 0 && allocatedQty(p.id) === 0,
  );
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
      if (!c.available || isLocked(c.id)) continue;
      const qty = c.required ?? (loose(c.product) ? 500 : 1);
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
    return (
      <>
        {checks.map((item, index) => {
          const qty = item.required ?? (loose(item.product) ? undefined : 1);
          const entered = !clearQuery && qty !== undefined && b[item.id] === qty;
          return (
            <div
              className={
                "availability-row " +
                (item.available ? "in-stock" : "out-stock")
              }
              key={item.id + "-" + prefix + "-" + index}
            >
              <span>
                {item.name}
                {item.required !== undefined &&
                  " · " + amount(item.product, item.required)}
              </span>
              <div className="row wrap">
                <strong>{item.status}</strong>
                {item.available && !isLocked(item.id) && (
                  <button
                    type="button"
                    className="outline enter-btn"
                    onClick={() => enterItem(item.product, qty, clearQuery)}
                  >
                    {entered
                      ? "Entered"
                      : qty !== undefined
                        ? "Enter " + amount(item.product, qty)
                        : "Enter qty"}
                  </button>
                )}
                {!item.available && merchant && (requestId || forOrder) && (
                  <button
                    type="button"
                    className="outline enter-btn"
                    onClick={() => {
                      setRestockItem(item.product);
                      setRestockQty(loose(item.product) ? "1000" : "10");
                    }}
                  >
                    Restock
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {unknowns.map((item, index) => (
          <div
            className="availability-row out-stock"
            key={prefix + "-unknown-" + index}
          >
            <span>{item}</span>
            <div className="row wrap">
              <strong>{unknownLabel}</strong>
              {merchant && (requestId || forOrder) && (
                <>
                  <button
                    type="button"
                    className="outline enter-btn"
                    onClick={() =>
                      setAddDraft((prev) => ({
                        name: item,
                        seq: (prev?.seq || 0) + 1,
                      }))
                    }
                  >
                    Add item
                  </button>
                  <button
                    type="button"
                    className="outline enter-btn"
                    onClick={() => {
                      searchRef.current?.focus();
                      searchRef.current?.scrollIntoView({ block: "nearest" });
                    }}
                  >
                    Substitute
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </>
    );
  }

  return (
    <div className="stack">
      {noteAnalysis && (
        <aside className="list-availability quote-note">
          <div className="row between wrap">
            <b>Requested items</b>
            {merchant &&
              noteAnalysis.checks.some((c) => c.available && !isLocked(c.id)) && (
                <button
                  type="button"
                  className="outline enter-btn"
                  onClick={applyAllAvailable}
                >
                  Apply available items
                </button>
              )}
          </div>
          <small>{note}</small>
          {renderCheckRows(
            noteAnalysis.checks,
            noteAnalysis.unknown,
            "note",
            false,
            "Not in inventory",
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
          <div className="row">
            <label className="grow">
              Add {loose(restockItem) ? "grams" : "packets / units"}
              <input
                type="number"
                min="1"
                value={restockQty}
                onChange={(e) => setRestockQty(e.target.value)}
              />
            </label>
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
            (c) => c.available && !isLocked(c.id),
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
        {entryChecks.some((c) => c.available && !isLocked(c.id)) && (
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
            "Out of stock · Not in inventory",
          )}
        </div>
      )}
      {enteredNote && <small className="stock-available">{enteredNote}</small>}
      <div className="choices">
        {matches.map((p) => {
          const avail = available(p);
          const pre = allocatedQty(p.id);
          const maxQty = avail + pre;
          return (
            <label key={p.id} className="row between">
              <span className="grow">
                {p.name} · {money(p.price)} / {p.unit}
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
              <input
                ref={(el) => {
                  inputRefs.current[p.id] = el;
                }}
                aria-label={p.name}
                type="number"
                placeholder={loose(p) ? "grams" : "qty"}
                min="0"
                value={b[p.id] || ""}
                onChange={(e) => B({ ...b, [p.id]: +e.target.value })}
                max={merchant ? maxQty : undefined}
                disabled={isLocked(p.id) || (maxQty === 0 && !b[p.id])}
              />
            </label>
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
      {merchant && requestId && (
        <aside className="stock-available">
          <b>Virtual stock hold:</b> Sending this quote holds items temporarily
          without cutting shelf stock. Stock is permanently cut only after the
          customer approves &amp; picks up, and auto-releases if declined.
        </aside>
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
      <button
        type="button"
        disabled={!ls.length || overStock}
        className="primary"
        onClick={() => send(ls, proposalNote.trim() || undefined)}
      >
        Send for approval · {ls.length} items
      </button>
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
