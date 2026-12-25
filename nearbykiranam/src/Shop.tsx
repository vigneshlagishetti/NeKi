import React, { useEffect, useRef, useState } from "react";
import {
  MapPin,
  ChevronDown,
  Search,
  ShoppingBag,
  UserRound,
  ClipboardList,
  ArrowRight,
  Upload,
  Plus,
  Heart,
  Home,
  LayoutGrid,
  X,
  Store,
  Camera,
  Trash2,
} from "lucide-react";
import {
  Auth,
  Brand,
  Pop,
  useApp,
  Photo,
  Step,
  cache,
  asLines,
  payload,
  toBasket,
} from "./shared";
import { Requests, Ticket } from "./Orders";
import { ListAvailability } from "./ListAvailability";
import { StoreDiscovery, SupportPanel } from "./Discovery";
import { LiveUpdate, ShopDock, UpdateFeed, useOrderUpdates } from "./Tracking";
import {
  Basket,
  Product,
  Line,
  bill,
  cost,
  money,
  amount,
  cats,
  loose,
  groupImages,
  time,
  terminal,
} from "./model";
export default function Shop() {
  const { state: s, act, notice, ask } = useApp();
  const storeId = s.store?.id || "pooja";
  const storeName = s.store?.name || "Pooja Kiranam";
  const storeSuspended = s.store?.status === "Suspended";
  const [b, B] = cache<Basket>(
      storeId === "pooja" ? "neki:basket" : "neki:basket:" + storeId,
      {},
    ),
    [saved, L] = cache<number[]>(
      storeId === "pooja" ? "neki:list" : "neki:list:" + storeId,
      [],
    ),
    [lang, setLang] = cache<"en" | "te">("neki:lang", "en");
  const uiLang = s.profile?.language || lang;
  const te = uiLang === "te";
  const [q, Q] = useState(""),
    [cat, C] = useState(-1),
    [panel, V] = useState(""),
    [selected, F] = useState<Product>(),
    [slot, H] = useState(0),
    [method, M] = useState("Counter"),
    [bag, G] = useState("Bring my own bag"),
    [link, K] = useState<{ request: string; rev: number }>();
  const [note, N] = useState(""),
    [photo, I] = useState(""),
    [unit, U] = useState("g"),
    [qty, Y] = useState(1);
  const anchor = useRef<HTMLElement>(null);
  const products = s.products;
  const ls = asLines(products, b),
    total = bill(ls),
    active = s.orders.filter((o) => !terminal(o)),
    hidden = Object.keys(b).some(
      (id) => b[+id] > 0 && !products.some((p) => p.id === +id),
    );
  const settings = s.settings;
  const hits = products.filter(
    (p) =>
      (cat < 0 || cat === p.cat) &&
      (p.name + " " + p.aliases + " " + (p.barcode || "") + " " + cats[p.cat])
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const first = storeSuspended ? undefined : s.slots[0],
    mins = first ? Math.ceil((first - Date.now()) / 60000) : 0;
  const eta = storeSuspended
    ? "Store suspended"
    : !first
      ? "Orders paused"
      : mins <= 30
        ? "Pickup in " + mins + " min"
        : "Pickup " + time(first);
  const [focusOrder, setFocusOrder] = useState("");
  const [filter, setFilter] = useState("All");
  const filtered = s.orders.filter(
    (o) =>
      filter === "All" ||
      (filter === "Active" ? !terminal(o) : o.status === filter),
  );
  const visibleOrders = [
    ...filtered.filter((o) => o.id === focusOrder),
    ...filtered.filter((o) => o.id !== focusOrder),
  ];
  const { feed, notification, unread, dismiss } = useOrderUpdates(
    panel === "My account" || panel === "My orders",
  );
  const hasActiveOrders =
    s.orders.some((o) => !terminal(o)) || s.requests.length > 0;
  function openOrder(id: string, tab?: string) {
    setFilter(tab ?? (id ? "All" : hasActiveOrders ? "Active" : "All"));
    setFocusOrder(id);
    V("My orders");
  }
  useEffect(() => {
    if (
      notification?.cancelled &&
      panel === "My orders" &&
      filter === "Active"
    ) {
      openOrder(notification.id, "Cancelled");
    }
  }, [notification]);
  const closed = () => {
    setFilter("All");
    setFocusOrder("");
    V("");
  };
  function change(id: number, n: number) {
    const item = products.find((p) => p.id === id);
    if (item && n === 0) notice(item.name + " removed from basket");
    else if (item && panel === "My basket")
      notice(item.name + " · " + amount(item, n));
    B((prev) => ({ ...prev, [id]: n }));
  }
  function toggle(id: number) {
    notice(
      saved.includes(id)
        ? "Removed from shopping list"
        : "Saved to shopping list",
    );
    L(saved.includes(id) ? saved.filter((i) => i !== id) : [...saved, id]);
  }
  function browse(i: number) {
    Q("");
    C(i);
    V("");
    requestAnimationFrame(() =>
      anchor.current?.scrollIntoView({ block: "start" }),
    );
  }
  function detail(p: Product) {
    F(p);
    U(loose(p) ? "g" : "pcs");
    Y(b[p.id] || (loose(p) ? 500 : 1));
    V("Product details");
  }
  const p = products.find((x) => x.id === selected?.id);
  const n = p && unit === "₹" ? Math.floor((qty * 100000) / p.price) : qty;
  const priceKey = JSON.stringify(payload(ls));
  const [reviewed, review] = useState("");
  const changed = panel === "Checkout" && priceKey !== reviewed;
  function checkout() {
    act(
      { op: "checkout", lines: payload(ls), total, method, bag, slot, ...link },
      ({ id }) => {
        B({});
        K(undefined);
        H(0);
        openOrder(id);
      },
    );
  }
  function replaceBasket(proceed: () => void) {
    if (!ls.length) proceed();
    else
      ask(
        "Replace your basket?",
        "Your current items will be replaced. You can check quantities and prices before checkout.",
        "Replace basket",
        proceed,
      );
  }
  function reorder(items: Line[]) {
    const next: Basket = {};
    let changed = false;
    for (const l of items) {
      const p = products.find((p) => p.id === l.id);
      if (p && p.stock >= l.qty) next[l.id] = l.qty;
      else changed = true;
    }
    if (!Object.keys(next).length) {
      notice("These items are currently unavailable");
      return;
    }
    replaceBasket(() => {
      B(next);
      K(undefined);
      V("My basket");
      notice(
        changed
          ? "Unavailable items skipped · Check your basket"
          : "Basket updated · Review current prices",
      );
    });
  }
  function photoInput(file?: File) {
    I("");
    if (!file) return;
    if (file.size > 3000000) {
      notice("Choose a photo under 3 MB");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => I(reader.result as string);
    reader.readAsDataURL(file);
  }
  function product(p: Product) {
    return (
      <article className="product" key={p.id}>
        <button
          aria-label={"Save " + p.name}
          className={"save " + (saved.includes(p.id) ? "liked" : "")}
          onClick={() => toggle(p.id)}
        >
          <Heart />
        </button>
        <button className="plink" onClick={() => detail(p)}>
          <Photo p={p} />
          <strong>{p.name}</strong>
          <small>{loose(p) ? "1 kg · Loose" : p.unit}</small>
        </button>
        <div className="row between">
          <b>{money(p.price)}</b>
          {b[p.id] ? (
            <Step p={p} q={b[p.id]} set={(x) => change(p.id, x)} />
          ) : p.stock ? (
            <button
              className="add"
              onClick={() => (loose(p) ? detail(p) : change(p.id, 1))}
            >
              Add <Plus />
            </button>
          ) : (
            <div className="row">
              <button disabled className="add">
                Sold out
              </button>
            </div>
          )}
        </div>
        {!p.stock && (
          <button
            type="button"
            className="stock-link"
            onClick={() => {
              if (!s.user) V("My account");
              else act({ op: "subscribe_restock", productId: p.id });
            }}
          >
            {s.restockAlerts?.some((r) => r.productId === p.id)
              ? "Alert active"
              : "Notify when back"}
          </button>
        )}
      </article>
    );
  }
  const login =
    !s.user &&
    ["My orders", "Checkout", "Upload list", "My account"].includes(panel);
  return (
    <>
      {notification && (
        <LiveUpdate
          key={notification.key + panel}
          event={notification}
          dismiss={dismiss}
          open={
            !panel
              ? () => {
                  dismiss();
                  openOrder(
                    notification.list ? "" : notification.id,
                    notification.cancelled ? "Cancelled" : "All",
                  );
                }
              : undefined
          }
        />
      )}
      <header>
        <div className="wrap row bar">
          <Brand />
          <button className="shopname" onClick={() => V("Switch store")}>
            <MapPin />
            <span>
              {storeName}
              <small>{eta}</small>
            </span>
            <ChevronDown size={15} />
          </button>
          <div className="search row">
            <Search />
            <input
              type="search"
              value={q}
              placeholder={
                te
                  ? "బియ్యం, పాలు, పిండి లేదా బార్‌కోడ్…"
                  : "Search for rice, milk, atta or barcode…"
              }
              aria-label="Search groceries"
              onChange={(e) => {
                Q(e.target.value);
                C(-1);
                scrollTo(0, 0);
              }}
            />
          </div>
          <button className="desktop order-link" onClick={() => openOrder("")}>
            <ClipboardList />
            {unread && <span className="unread" title="New order updates" />}
            Orders{active.length ? " (" + active.length + ")" : ""}
          </button>
          <button
            className="savedMobile"
            aria-label="My list"
            onClick={() => V("Shopping list")}
          >
            <Heart fill={saved.length ? "currentColor" : "none"} />
          </button>
          <button
            aria-label="Account"
            className="icon account"
            onClick={() => V("My account")}
          >
            <UserRound />
            {unread && <span className="unread" title="New order updates" />}
          </button>
          <button className="primary cart" onClick={() => V("My basket")}>
            <ShoppingBag />
            Basket <span>{ls.length}</span>
          </button>
        </div>
      </header>
      <main className="wrap shop">
        {(storeSuspended || !first) && (
          <aside className="stock-warning">
            <b>
              {storeName} is currently{" "}
              {storeSuspended ? "suspended" : "paused / closed for new orders"}.
            </b>
            <span>
              Your basket for this store stays saved. Switch to another partner
              store anytime.
            </span>
            <button
              type="button"
              className="outline"
              onClick={() => V("Switch store")}
            >
              Find another store
            </button>
          </aside>
        )}
        {!q && (
          <>
            <section className="hero">
              <div className="eyebrow">
                <span />{" "}
                {first ? "STORE PICKUP · " + (s.store?.code || "PK1001") : "ORDERS PAUSED"}
              </div>
              <h1>
                {te ? (
                  <>
                    క్యూలో వేచి ఉండకండి.
                    <br />
                    <em>నవ్వుతూ</em> తీసుకోండి.
                  </>
                ) : (
                  <>
                    Skip the queue.
                    <br />
                    Pick up <em>happy.</em>
                  </>
                )}
              </h1>
              <p>
                {te
                  ? `ఆన్‌లైన్‌లో ఆర్డర్ చేయండి. ${storeName}లో సిద్ధంగా ఉంచుతాము.`
                  : `Order online. We’ll pack it at ${storeName}.`}
              </p>
              <div className="row actions">
                <button className="primary" onClick={() => V("Upload list")}>
                  <Upload />
                  {te ? "లిస్ట్ పంపండి" : "Upload list"}
                </button>
                <button
                  className="secondary"
                  onClick={() => V("Shopping list")}
                >
                  <Heart />
                  {te ? "నా లిస్ట్" : "My list"}{" "}
                  {saved.length ? "(" + saved.length + ")" : ""}
                </button>
              </div>
            </section>
            <section id="categories">
              <div className="row between heading">
                <h2>{te ? "వర్గాల వారీగా కొనండి" : "Shop by category"}</h2>
                <button onClick={() => browse(-1)}>
                  View all <ArrowRight />
                </button>
              </div>
              <div className="categories">
                {cats.map((c, i) => (
                  <button
                    key={i}
                    className={cat === i ? "chosen" : ""}
                    onClick={() => browse(i === cat ? -1 : i)}
                  >
                    <div>
                      <img src={"/" + groupImages[i] + ".webp"} alt="" />
                    </div>
                    {c}
                  </button>
                ))}
              </div>
            </section>
          </>
        )}
        <section ref={anchor} id="catalog">
          <div className="row between heading">
            <h2>
              {q
                ? te
                  ? "శోధన ఫలితాలు"
                  : "Search results"
                : cat < 0
                  ? te
                    ? "నిత్యావసరాలు"
                    : "Everyday essentials"
                  : cats[cat]}
            </h2>
            {cat >= 0 || q ? (
              <button
                onClick={() => {
                  Q("");
                  C(-1);
                }}
              >
                Clear filter <X />
              </button>
            ) : (
              <button onClick={() => openOrder("", "Collected")}>
                Buy again <ArrowRight />
              </button>
            )}
          </div>
          <div className="grid">{hits.map(product)}</div>
          {!hits.length && (
            <aside>No matches yet. Try another name or request it below.</aside>
          )}
          <button
            className="request"
            onClick={() => {
              N(q);
              V("Upload list");
            }}
          >
            Can’t find something? Request an item <ArrowRight />
          </button>
        </section>
        <footer className="row between">
          <span>
            NearbyKiranam · {storeName} ({s.store?.code || "PK1001"})
          </span>
          <div className="row">
            <a href="/apply">Partner with NeKi ↗</a>
            <a href="/merchant">Merchant portal ↗</a>
            <a href="/admin">Platform admin ↗</a>
          </div>
        </footer>
      </main>
      <ShopDock
        lines={ls}
        total={total}
        active={active}
        openOrder={openOrder}
        openBasket={() => V("My basket")}
      />
      <nav className="mobile">
        <button
          onClick={() => {
            Q("");
            C(-1);
            scrollTo(0, 0);
          }}
        >
          <Home />
          Home
        </button>
        <button
          onClick={() => {
            Q("");
            requestAnimationFrame(() =>
              document.getElementById("categories")?.scrollIntoView(),
            );
          }}
        >
          <LayoutGrid />
          Categories
        </button>
        <button className="order-link" onClick={() => openOrder("")}>
          <ClipboardList />
          {unread && <span className="unread" title="New order updates" />}
          Orders
        </button>
        <button onClick={() => V("My basket")}>
          <ShoppingBag />
          Basket ({ls.length})
        </button>
      </nav>
      {panel && (
        <Pop
          key={panel === "My orders" ? panel + filter + focusOrder : panel}
          title={login ? "Sign in" : panel}
          close={closed}
        >
          {login ? (
            <Auth />
          ) : panel === "Switch store" ? (
            <StoreDiscovery close={closed} />
          ) : panel === "Support" ? (
            <SupportPanel />
          ) : panel === "Store details" ? (
            <div className="stack">
              <Store />
              <h3>
                {storeName} · {s.store?.code || "PK1001"}
              </h3>
              {settings.address}
              <p>
                Open {settings.open}:00 – {settings.close}:00 IST
              </p>
              <aside>{eta} · Collection only</aside>
              <button
                type="button"
                className="outline"
                onClick={() => V("Switch store")}
              >
                Find or switch stores
              </button>
              <a href="/merchant">Merchant sign in ↗</a>
            </div>
          ) : panel === "My account" ? (
            <div className="stack account-panel">
              <div className="row between">
                <div>
                  <h3>{s.user?.name || "Customer"}</h3>
                  <small>{s.user?.phone}</small>
                </div>
                <div className="order-filters" role="group" aria-label="Language">
                  {(["en", "te"] as const).map((code) => (
                    <button
                      key={code}
                      type="button"
                      aria-pressed={uiLang === code}
                      onClick={() => {
                        setLang(code);
                        if (s.user) act({ op: "set_language", language: code });
                      }}
                    >
                      {code === "en" ? "EN" : "తెలుగు"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="account-menu">
                <div className="row between account-row">
                  <div>
                    <b>Home Store</b>
                    <small>
                      {s.homeStore
                        ? `${s.homeStore.name} (${s.homeStore.code})`
                        : "Pooja Kiranam (default)"}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="outline enter-btn"
                    onClick={() => V("Switch store")}
                  >
                    Switch
                  </button>
                </div>
                <button
                  type="button"
                  className="row between account-row"
                  onClick={() => openOrder("")}
                >
                  <b>Order history</b>
                  <small>{s.orders.length} orders ›</small>
                </button>
                <button
                  type="button"
                  className="row between account-row"
                  onClick={() => V("Support")}
                >
                  <b>Help &amp; support</b>
                  <small>
                    {s.tickets?.length ? `${s.tickets.length} tickets ›` : "Open ›"}
                  </small>
                </button>
              </div>
              {s.restockAlerts && s.restockAlerts.length > 0 && (
                <div className="card stack">
                  <b>Restock alerts</b>
                  {s.restockAlerts.map((r) => (
                    <div key={r.productId} className="row between">
                      <span>{r.productName || "#" + r.productId}</span>
                      <span className="pill">
                        {r.inStock ? "Back in stock!" : "Waiting"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <UpdateFeed feed={feed} open={openOrder} />
              <div className="row between">
                <a href="/merchant">Merchant portal ↗</a>
                <button
                  className="outline"
                  onClick={() =>
                    act({ op: "logout" }, () => {
                      B({});
                      L([]);
                      K(undefined);
                      closed();
                    })
                  }
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : panel === "Product details" && p ? (
            <div className="stack">
              <div className="detail">
                <Photo p={p} />
              </div>
              <h2>{p.name}</h2>
              <span>
                {money(p.price)} / {p.unit} · {p.stock}
                {loose(p) ? " g" : ""} available
              </span>
              {loose(p) && (
                <div className="row">
                  {["g", "₹"].map((x) => (
                    <button
                      key={x}
                      className={unit === x ? "primary" : "outline"}
                      onClick={() => {
                        U(x);
                        Y(x === "g" ? 500 : 30);
                      }}
                    >
                      {x === "g" ? "By weight" : "By amount"}
                    </button>
                  ))}
                </div>
              )}
              <label>
                {unit === "₹"
                  ? "Amount (₹)"
                  : unit === "g"
                    ? "Weight (g)"
                    : "Quantity"}
                <input
                  type="number"
                  min="1"
                  step="any"
                  value={qty || ""}
                  onChange={(e) => Y(+e.target.value)}
                />
              </label>
              <b>
                {amount(p, n)} · {money(cost(p, n))}
              </b>
              <button
                className="primary"
                disabled={n < 1 || n > p.stock || !Number.isInteger(n)}
                onClick={() => {
                  change(p.id, n);
                  closed();
                }}
              >
                {n > p.stock
                  ? "Unavailable"
                  : b[p.id]
                    ? "Update basket"
                    : "Add to basket"}
              </button>
            </div>
          ) : panel === "Shopping list" ? (
            <div className="stack">
              <small>
                Saved on this device. Tap a heart to save a product.
              </small>
              {products
                .filter((p) => saved.includes(p.id))
                .map((p) => (
                  <div className="item row" key={p.id}>
                    <Photo p={p} />
                    <b className="grow">{p.name}</b>
                    <button onClick={() => toggle(p.id)}>
                      <Trash2 />
                    </button>
                  </div>
                ))}
              {saved.length > 0 && (
                <button
                  className="primary"
                  onClick={() => {
                    const next = { ...b };
                    for (const p of products)
                      if (saved.includes(p.id) && p.stock && !next[p.id])
                        next[p.id] = Math.min(p.stock, loose(p) ? 500 : 1);
                    B(next);
                    V("My basket");
                  }}
                >
                  Add available items to basket
                </button>
              )}
              <button onClick={() => V("Upload list")}>
                <Camera /> Send a photo instead
              </button>
            </div>
          ) : panel === "Upload list" ? (
            <div className="stack">
              <p>
                Send a photo or type what you need. The shop will send a quote
                to My orders for approval.
              </p>
              <label>
                Grocery photo · up to 3 MB
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => photoInput(e.target.files?.[0])}
                />
              </label>
              <textarea
                rows={5}
                value={note}
                onChange={(e) => N(e.target.value)}
                placeholder="2 kg rice, 1 packet milk…"
              />
              <ListAvailability note={note} products={s.products} />
              <button
                disabled={!photo && !note.trim()}
                className="primary"
                onClick={() =>
                  act({ op: "list", photo, note: note.trim() }, () => {
                    I("");
                    N("");
                    openOrder("");
                  })
                }
              >
                Send to shop
              </button>
            </div>
          ) : panel === "My orders" ? (
            <div className="stack orders-list">
              <div
                className="order-filters"
                role="group"
                aria-label="Filter orders"
              >
                {["All", "Active", "Collected", "Cancelled"].map((tab) => (
                  <button
                    key={tab}
                    aria-pressed={filter === tab}
                    onClick={() => openOrder("", tab)}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              {(filter === "All" || filter === "Active") && !focusOrder && (
                <Requests
                  review={(id) => {
                    const r = s.requests.find((x) => x.id === id)!;
                    replaceBasket(() => {
                      B(toBasket(r.quote!));
                      K({ request: id, rev: r.version });
                      V("My basket");
                      notice("Quote added · Review your basket");
                    });
                  }}
                />
              )}
              {visibleOrders.map((o) => (
                <Ticket
                  key={o.id}
                  o={o}
                  reorder={reorder}
                  onCancelled={() => openOrder(o.id, "Cancelled")}
                />
              ))}
              {filter === "All" && focusOrder && s.requests.length > 0 && (
                <button className="outline" onClick={() => openOrder("")}>
                  View grocery requests ({s.requests.length})
                </button>
              )}
              {!visibleOrders.length &&
                (filter !== "All" || !s.requests.length) && (
                  <aside>
                    {filter === "All"
                      ? "Your orders and grocery requests will appear here."
                      : "No " + filter.toLowerCase() + " orders yet."}
                  </aside>
                )}
            </div>
          ) : ["My basket", "Checkout"].includes(panel) ? (
            <div className="stack">
              {hidden && <aside>Unavailable items were removed.</aside>}
              {link && (
                <button onClick={() => K(undefined)}>
                  Shop quote linked · Unlink
                </button>
              )}
              {!ls.length ? (
                <>
                  <ShoppingBag />
                  <p>Your basket is empty.</p>
                  <button className="primary" onClick={closed}>
                    Continue shopping
                  </button>
                </>
              ) : (
                <>
                  {ls.map((l) => (
                    <div key={l.id} className="row item">
                      <Photo p={l} />
                      <div className="grow">
                        <b>{l.name}</b>
                        <small>
                          {amount(l, l.qty)} · {money(cost(l, l.qty))}
                        </small>
                        {l.qty > l.stock && (
                          <small>Only {l.stock} available</small>
                        )}
                      </div>
                      {panel === "My basket" && (
                        <>
                          <Step p={l} q={l.qty} set={(x) => change(l.id, x)} />
                          <button
                            aria-label={"Delete " + l.name}
                            onClick={() => change(l.id, 0)}
                          >
                            <Trash2 size={17} />
                          </button>
                        </>
                      )}
                    </div>
                  ))}
                  {panel === "Checkout" && (
                    <>
                      <aside>
                        {settings.address}
                        <small>
                          {s.user?.name} · {s.user?.phone}
                        </small>
                      </aside>
                      <label>
                        Pickup time · IST
                        <select
                          value={slot}
                          onChange={(e) => H(+e.target.value)}
                        >
                          <option value={0}>Choose a window</option>
                          {s.slots.map((t) => (
                            <option key={t} value={t}>
                              {time(t)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Bag preference
                        <select value={bag} onChange={(e) => G(e.target.value)}>
                          <option>Bring my own bag</option>
                          <option>Store carry bag</option>
                          <option>Cardboard box</option>
                        </select>
                      </label>
                      <label>
                        Payment
                        <select
                          value={method}
                          onChange={(e) => M(e.target.value)}
                        >
                          <option value="Counter">Cash or UPI at pickup</option>
                          <option>Demo prepaid</option>
                        </select>
                      </label>
                      {method === "Demo prepaid" && (
                        <aside>Simulated payment. No money will move.</aside>
                      )}
                      <button onClick={() => V("My basket")}>
                        Edit basket
                      </button>
                    </>
                  )}
                  {changed && (
                    <aside>
                      The basket changed. Check the latest quantities and
                      prices, then tap Edit basket to review.
                    </aside>
                  )}
                  <div className="row between">
                    <h3>Total</h3>
                    <h2>{money(total)}</h2>
                  </div>
                  <button
                    className="primary"
                    disabled={
                      changed ||
                      !first ||
                      ls.some((l) => l.qty > l.stock) ||
                      (panel === "Checkout" && !s.slots.includes(slot))
                    }
                    onClick={() =>
                      panel === "Checkout"
                        ? checkout()
                        : (review(priceKey), V("Checkout"))
                    }
                  >
                    {!first
                      ? "Orders paused"
                      : panel === "My basket"
                        ? "Checkout"
                        : method === "Counter"
                          ? "Place order"
                          : "Simulate payment & order"}
                    <ArrowRight />
                  </button>
                </>
              )}
            </div>
          ) : (
            <p>Item unavailable</p>
          )}
        </Pop>
      )}
    </>
  );
}
