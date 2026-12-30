import React, { useEffect, useRef, useState } from "react";
import {
  MapPin,
  ChevronDown,
  Search,
  ShoppingBag,
  UserRound,
  ClipboardList,
  ArrowRight,
  Bell,
  Upload,
  Plus,
  Heart,
  Home,
  LayoutGrid,
  X,
  Store,
  Camera,
  Trash2,
  LifeBuoy,
  Headset,
  LogOut,
  Mic,
  Repeat,
  Sparkles,
  Utensils,
} from "lucide-react";
import {
  Auth,
  Brand,
  PasswordStrength,
  Pop,
  QR,
  RazorpayLogo,
  SiteFooter,
  UpiLogo,
  openRazorpayCheckout,
  portalLinkProps,
  readImageFile,
  requestMicPermissionForVoice,
  useApp,
  Photo,
  Step,
  WeightInput,
  cache,
  asLines,
  payload,
  toBasket,
} from "./shared";
import { Requests, Ticket } from "./Orders";
import { ListAvailability } from "./ListAvailability";
import { readShoppingListPhoto } from "./ocr";
import { StoreDiscovery, SupportPanel } from "./Discovery";
import { LiveUpdate, ShopDock, UpdateFeed, useOrderUpdates } from "./Tracking";
import {
  InstallAppButton,
  NotificationPromptBanner,
  PhonePushControl,
  useNotificationDeepLink,
} from "./push";
import {
  Basket,
  Product,
  formatPromoBadge,
  productTeluguLabel,
  scoreProductSearch,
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
  const [photoScan, setPhotoScan] = useState<{
    phase: "idle" | "working" | "ready" | "empty" | "error";
    progress: number;
  }>({ phase: "idle", progress: 0 });
  const [aiPlan, setAiPlan] = useState<{
    busy?: boolean;
    engine?: string;
    reply?: string;
    items?: { id: number; name: string; unit: string; qty: number; price: number }[];
    unavailable?: { query: string; suggestion?: string }[];
  }>();
  const photoScanId = useRef(0);
  const extractedPhotoText = useRef("");
  const anchor = useRef<HTMLElement>(null);
  const [pwOpen, setPwOpen] = useState(false);
  const [curPw, setCurPw] = useState("");
  const [nextPw, setNextPw] = useState("");
  const [nextPin, setNextPin] = useState("");
  const [totpOpen, setTotpOpen] = useState(false);
  const [totpSetup, setTotpSetup] = useState<{ secret: string; uri: string }>();
  const [totpCode, setTotpCode] = useState("");
  const products = s.products;
  const ls = asLines(products, b),
    total = bill(ls),
    active = s.orders.filter((o) => !terminal(o)),
    hidden = Object.keys(b).some(
      (id) => b[+id] > 0 && !products.some((p) => p.id === +id),
    );
  const settings = s.settings;
  const [aiSearch, setAiSearch] = useState<{
    query: string;
    productIds: number[];
    explanation: string;
  }>();
  const [aiSearchBusy, setAiSearchBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [visionBusy, setVisionBusy] = useState(false);
  const [aiSearchBasket, setAiSearchBasket] = useState<{
    query: string;
    engine: string;
    reply: string;
    items: { id: number; name: string; unit: string; qty: number; price: number }[];
  }>();
  const [aiTab, setAiTab] = useState<"meal" | "reorder">("meal");
  const [mealPrompt, setMealPrompt] = useState("Sambar & Dal Tadka");
  const [mealBudgetInr, setMealBudgetInr] = useState("");
  const [mealBusy, setMealBusy] = useState(false);
  const [mealResult, setMealResult] = useState<{
    engine: string;
    title: string;
    summary: string;
    totalPaise: number;
    totalSavingsPaise: number;
    items: {
      id: number;
      name: string;
      nameTe?: string;
      unit: string;
      qty: number;
      price: number;
      lineTotal: number;
      mrpSavings: number;
    }[];
  }>();
  const [reorderBusy, setReorderBusy] = useState(false);
  const [reorderResult, setReorderResult] = useState<{
    engine: string;
    summary: string;
    usualItems: {
      id: number;
      name: string;
      nameTe?: string;
      unit: string;
      qty: number;
      price: number;
      lineTotal: number;
      mrpSavings: number;
    }[];
    dealsBelowMrp: {
      id: number;
      name: string;
      nameTe?: string;
      unit: string;
      qty: number;
      price: number;
      lineTotal: number;
      mrpSavings: number;
    }[];
  }>();

  async function triggerCustomerAiSearch(rawQuery: string) {
    const clean = rawQuery.trim();
    if (!clean) {
      setAiTab("meal");
      V("AI Helpers");
      void runMealAgent("Sambar & Dal Tadka");
      return;
    }
    setAiSearchBusy(true);
    scrollTo(0, 0);
    try {
      const [searchRes, assistRes] = await Promise.all([
        fetch("/api/ai/smart-search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-neki": "customer" },
          body: JSON.stringify({ query: clean, store: s.store?.id }),
        }),
        clean.split(/\s+/).length >= 2 || /\d/.test(clean)
          ? fetch("/api/ai/shop-assistant", {
              method: "POST",
              headers: { "Content-Type": "application/json", "x-neki": "customer" },
              body: JSON.stringify({ message: clean, store: s.store?.id }),
            })
          : Promise.resolve(undefined),
      ]);
      if (searchRes.ok) {
        const sData = await searchRes.json();
        if (Array.isArray(sData.productIds)) {
          setAiSearch({
            query: clean,
            productIds: sData.productIds,
            explanation: String(sData.explanation || ""),
          });
        }
      }
      if (assistRes && assistRes.ok) {
        const aData = await assistRes.json();
        if (Array.isArray(aData.items) && aData.items.length > 0) {
          setAiSearchBasket({
            query: clean,
            engine: String(aData.engine || "AI Search Basket"),
            reply: String(aData.reply || ""),
            items: aData.items,
          });
        } else {
          setAiSearchBasket(undefined);
        }
      } else {
        setAiSearchBasket(undefined);
      }
    } catch {
      notice("Could not run AI search right now", true);
    } finally {
      setAiSearchBusy(false);
    }
  }

  async function runCustomerVisionSearch(dataUrl: string) {
    setVisionBusy(true);
    scrollTo(0, 0);
    try {
      const res = await fetch("/api/ai/customer-vision-search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "customer" },
        body: JSON.stringify({ image: dataUrl, store: s.store?.id }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d?.message || "Could not scan packet");
      const matched: Product[] = Array.isArray(d.matchedProducts) ? d.matchedProducts : [];
      const searchLabel =
        String(d.detectedName || "").trim() || matched[0]?.name || "";
      if (searchLabel) {
        Q(searchLabel);
        C(-1);
        setAiSearch({
          query: searchLabel,
          productIds: matched.map((m) => m.id),
          explanation: matched.length
            ? `Visual AI (${d.engine || "Vinsa Vision"}) found ${matched.length} store match(es) for "${searchLabel}"`
            : `Scanned "${searchLabel}" — no exact match in ${storeName} right now`,
        });
      }
      const stocked = matched.filter((m) => m.stock > 0);
      if (stocked.length > 0 && searchLabel) {
        setAiSearchBasket({
          query: searchLabel,
          engine: `Vinsa Visual Shop (${d.engine || "Vision"})`,
          reply: `${stocked[0].name}${stocked[0].nameTe ? ` (${stocked[0].nameTe})` : ""} matched in ${storeName}`,
          items: [
            {
              id: stocked[0].id,
              name: stocked[0].name,
              unit: stocked[0].unit,
              qty: loose(stocked[0]) ? Math.min(1000, stocked[0].stock) : 1,
              price: stocked[0].price,
            },
          ],
        });
      } else {
        setAiSearchBasket(undefined);
        if (!searchLabel) {
          notice(d.sceneSummary || "Hold packet label closer and try again", true);
        }
      }
    } catch (e: any) {
      notice(e?.message || "Could not search from packet photo", true);
    } finally {
      setVisionBusy(false);
    }
  }

  function pickBestCustomerVoice(spoken: string, alts: string[]): string {
    const candidates = [spoken, ...alts].map((x) => x.trim()).filter(Boolean);
    let best = spoken;
    let bestScore = -1;
    for (const cand of candidates) {
      const topHit = products.reduce(
        (m, p) => Math.max(m, scoreProductSearch(cand, p)),
        0,
      );
      if (topHit > bestScore) {
        bestScore = topHit;
        best = cand;
      }
    }
    return bestScore >= 32 ? best : spoken;
  }

  async function startVoiceSearch() {
    const SpeechRec =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      notice("Voice input works in Chrome/Android; type English or తెలుగు or click ✨ AI.", true);
      return;
    }
    const perm = await requestMicPermissionForVoice();
    if (perm === "denied") {
      notice(
        "Microphone permission blocked. Tap the lock/tune icon in your address bar → Allow Microphone.",
        true,
      );
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = te ? "te-IN" : "en-IN";
      rec.interimResults = true;
      rec.maxAlternatives = 5;
      setVoiceBusy(true);
      rec.onresult = (ev: any) => {
        const res = ev?.results?.[ev.results.length - 1];
        const rawSpoken = String(res?.[0]?.transcript || "").trim();
        const alts: string[] = [];
        for (let i = 1; i < Math.min(5, res?.length || 1); i++) {
          const t = String(res?.[i]?.transcript || "").trim();
          if (t) alts.push(t);
        }
        const bestSpoken = rawSpoken ? pickBestCustomerVoice(rawSpoken, alts) : "";
        if (bestSpoken) {
          Q(bestSpoken);
          C(-1);
        }
        if (res?.isFinal) {
          setVoiceBusy(false);
          if (bestSpoken) void triggerCustomerAiSearch(bestSpoken);
        }
      };
      rec.onerror = (ev: any) => {
        setVoiceBusy(false);
        const code = String(ev?.error || "");
        if (code === "not-allowed" || code === "service-not-allowed") {
          notice(
            "Microphone permission needed. Tap Allow when browser asks or enable Mic in site settings.",
            true,
          );
        } else if (code === "no-speech") {
          notice("No speech heard — tap mic and speak closer", true);
        } else if (code !== "aborted") {
          notice("Voice input interrupted — try again", true);
        }
      };
      rec.onend = () => setVoiceBusy(false);
      rec.start();
    } catch {
      setVoiceBusy(false);
      notice("Could not start microphone right now", true);
    }
  }

  async function runMealAgent(promptOverride?: string, budgetOverride?: string) {
    const txt = (promptOverride ?? mealPrompt).trim();
    const bStr = (budgetOverride ?? mealBudgetInr).trim();
    const budgetInr = bStr ? Number(bStr) : undefined;
    setMealBusy(true);
    try {
      const res = await fetch("/api/ai/customer-meal", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "customer" },
        body: JSON.stringify({
          store: s.store?.id,
          prompt: txt,
          ...(budgetInr && Number.isFinite(budgetInr) ? { budgetInr } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Meal planner failed");
      setMealResult(data);
    } catch (e: any) {
      notice(e?.message || "Could not build AI combo", true);
    } finally {
      setMealBusy(false);
    }
  }

  async function runReorderAgent() {
    setReorderBusy(true);
    try {
      const res = await fetch("/api/ai/customer-reorder", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "customer" },
        body: JSON.stringify({ store: s.store?.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Reorder advisor failed");
      setReorderResult(data);
    } catch (e: any) {
      notice(e?.message || "Could not load smart reorder", true);
    } finally {
      setReorderBusy(false);
    }
  }

  function addAgentItemsToBasket(
    items: { id: number; qty: number; name: string }[],
    openBasketAfter = false,
  ) {
    if (!items.length) return;
    B((prev) => {
      const next = { ...prev };
      for (const it of items) {
        const p = products.find((x) => x.id === it.id);
        if (!p || p.stock <= 0) continue;
        next[it.id] = Math.min(p.stock, (next[it.id] || 0) + it.qty);
      }
      return next;
    });
    notice(`Added ${items.length} item(s) to your basket`);
    if (openBasketAfter) V("My basket");
  }
  const localScoredHits = products
    .filter((p) => {
      if (cat >= 0 && cat !== p.cat) return false;
      const qClean = q.trim();
      if (!qClean) return true;
      return scoreProductSearch(qClean, p) >= 32;
    })
    .sort((a, b) =>
      q.trim() ? scoreProductSearch(q, b) - scoreProductSearch(q, a) : a.id - b.id,
    );
  const aiExtraHits =
    q.trim() && aiSearch?.query === q.trim()
      ? aiSearch.productIds
          .map((id) => products.find((p) => p.id === id))
          .filter((p): p is Product => Boolean(p))
          .filter(
            (p) =>
              (cat < 0 || cat === p.cat) &&
              !localScoredHits.some((x) => x.id === p.id),
          )
      : [];
  const hits = [...localScoredHits, ...aiExtraHits];

  useEffect(() => {
    const qClean = q.trim();
    if (qClean.length < 3) {
      setAiSearch(undefined);
      return;
    }
    if (localScoredHits.length >= 2) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch("/api/ai/smart-search", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-neki": "customer" },
          body: JSON.stringify({ query: qClean, store: s.store?.id }),
        });
        if (!res.ok || !active) return;
        const data = await res.json();
        if (active && Array.isArray(data.productIds)) {
          setAiSearch({
            query: qClean,
            productIds: data.productIds,
            explanation: String(data.explanation || ""),
          });
        }
      } catch {
        // Ignore silent background AI search error
      }
    }, 320);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [q, localScoredHits.length, s.store?.id]);
  const first = storeSuspended ? undefined : s.slots[0],
    activeSlot = s.slots.includes(slot) ? slot : first || 0,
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
    panel === "Notifications" || panel === "My orders",
  );
  const hasActiveOrders =
    s.orders.some((o) => !terminal(o)) || s.requests.length > 0;
  function openOrder(id: string, tab?: string) {
    setFilter(tab ?? (id ? "All" : hasActiveOrders ? "Active" : "All"));
    setFocusOrder(id);
    V("My orders");
  }
  useNotificationDeepLink((url) => {
    const orderId = url.searchParams.get("order");
    const targetPanel = url.searchParams.get("panel");
    const pid = url.searchParams.get("product");
    if (orderId) {
      openOrder(orderId, url.searchParams.get("status") || "All");
      return;
    }
    if (targetPanel) {
      V(targetPanel);
      return;
    }
    if (pid) {
      const found = products.find((p) => String(p.id) === pid);
      V("");
      C(-1);
      Q(found ? found.name : "");
      setTimeout(() => anchor.current?.scrollIntoView({ behavior: "smooth" }), 120);
    }
  });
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
  const openTicketsCount = (s.tickets || []).filter(
    (t) => t.status !== "Resolved",
  ).length;
  const n = p && unit === "₹" ? Math.floor((qty * 100000) / p.price) : qty;
  const priceKey = JSON.stringify(payload(ls));
  const [reviewed, review] = useState("");
  const changed = panel === "Checkout" && priceKey !== reviewed;
  async function checkout() {
    if (method === "Razorpay") {
      await openRazorpayCheckout({
        amountPaise: total,
        receipt: "neki_" + Date.now(),
        storeCode: s.store?.code,
        storeName: s.store?.name,
        description: "Kirana order payment",
        user: s.user,
        notice,
        onSuccess: (resp) => {
          act(
            {
              op: "checkout",
              lines: payload(ls),
              total,
              method: "Razorpay",
              razorpayOrderId: resp.razorpayOrderId,
              razorpayPaymentId: resp.razorpayPaymentId,
              razorpaySignature: resp.razorpaySignature,
              bag,
              slot: activeSlot,
              ...link,
            },
            ({ id }) => {
              B({});
              K(undefined);
              H(0);
              openOrder(id);
            },
          );
        },
      });
      return;
    }
    act(
      {
        op: "checkout",
        lines: payload(ls),
        total,
        method,
        bag,
        slot: activeSlot,
        ...link,
      },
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
    if (!file) return;
    if (file.size > 3000000) {
      notice("Choose a photo under 3 MB");
      return;
    }
    const scanId = ++photoScanId.current;
    const previousScan = extractedPhotoText.current;
    extractedPhotoText.current = "";
    if (previousScan)
      N((previous) => previous.replace(previousScan, "").trim());
    I("");
    setPhotoScan({ phase: "working", progress: 0 });
    const reader = new FileReader();
    reader.onerror = () => {
      if (scanId === photoScanId.current)
        setPhotoScan({ phase: "error", progress: 0 });
    };
    reader.onload = async () => {
      if (scanId !== photoScanId.current) return;
      const image = typeof reader.result === "string" ? reader.result : "";
      if (!image) {
        setPhotoScan({ phase: "error", progress: 0 });
        return;
      }
      I(image);
      try {
        const extracted = await readShoppingListPhoto(file, ({ progress }) => {
          if (scanId === photoScanId.current)
            setPhotoScan({
              phase: "working",
              progress: Math.max(0, Math.min(progress, 1)),
            });
        });
        if (scanId !== photoScanId.current) return;
        const text = extracted
          .replace(/\r/g, "")
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean)
          .join("\n")
          .slice(0, 5000);
        if (!text) {
          setPhotoScan({ phase: "empty", progress: 1 });
          return;
        }
        extractedPhotoText.current = text;
        N((previous) =>
          ((previous.trim() ? previous.trim() + "\n" : "") + text).slice(
            0,
            5000,
          ),
        );
        setPhotoScan({ phase: "ready", progress: 1 });
        notice("Photo text extracted · Review the stock matches");
      } catch {
        if (scanId === photoScanId.current)
          setPhotoScan({ phase: "error", progress: 0 });
      }
    };
    reader.readAsDataURL(file);
  }
  async function textListInput(file?: File) {
    if (!file) return;
    photoScanId.current++;
    extractedPhotoText.current = "";
    I("");
    setPhotoScan({ phase: "idle", progress: 0 });
    if (file.size > 1000000) {
      notice("Choose a text list under 1 MB");
      return;
    }
    try {
      const text = (await file.text()).trim();
      N(text.slice(0, 5000));
      setPhotoScan({ phase: "idle", progress: 0 });
      notice(
        text.length > 5000
          ? "Text list loaded · First 5,000 characters checked"
          : "Text list loaded · Checking store stock",
      );
    } catch {
      notice("Could not read this text file", true);
    }
  }
  function product(p: Product) {
    return (
      <article className={"product" + (!p.stock ? " out" : "")} key={p.id}>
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
          {productTeluguLabel(p) && (
            <small className="te-sub">{productTeluguLabel(p)}</small>
          )}
          <small>
            {loose(p) ? "1 kg · Loose" : p.unit}
            {p.productType ? ` · ${p.productType}` : ""}
          </small>
          {p.promo && (
            <span className="promo-pill">{formatPromoBadge(p.promo)}</span>
          )}
          {p.stock > 0 && p.stock <= (loose(p) ? 1000 : 5) && (
            <small className="low-stock-note">
              Only {loose(p) ? amount(p, p.stock) : p.stock} left
            </small>
          )}
        </button>
        <div className="row between">
          <div>
            <b>{money(p.price)}</b>
            {p.mrpPrice && p.mrpPrice > p.price ? (
              <small className="mrp-compare">
                <s>MRP {money(p.mrpPrice)}</s> ·{" "}
                <span className="mrp-save">
                  Save {money(p.mrpPrice - p.price)}
                </span>
              </small>
            ) : p.mrpPrice ? (
              <small className="mrp-compare">MRP {money(p.mrpPrice)}</small>
            ) : null}
          </div>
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
            <span className="inv-badge out">Out of stock</span>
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
                  if (notification.ticket) {
                    V("Support");
                    return;
                  }
                  if (notification.restock) {
                    const prod = products.find((x) => String(x.id) === notification.id);
                    if (prod) detail(prod);
                    return;
                  }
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
                  ? "బియ్యం, పిండి, ఆవాలు, మెంతులు, బెల్లం…"
                  : "Search rice, pindi, aavalu, menthulu, bellam…"
              }
              aria-label="Search groceries"
              onKeyDown={(e) => {
                if (e.key === "Enter" && q.trim()) {
                  e.preventDefault();
                  void triggerCustomerAiSearch(q);
                }
              }}
              onChange={(e) => {
                Q(e.target.value);
                C(-1);
                if (!e.target.value.trim()) setAiSearchBasket(undefined);
                scrollTo(0, 0);
              }}
            />
            <button
              type="button"
              className={"search-mic-btn" + (voiceBusy ? " busy" : "")}
              aria-label="Voice search in Telugu or English"
              title={te ? "తెలుగు / English లో మాట్లాడండి" : "Speak in Telugu or English"}
              onClick={startVoiceSearch}
            >
              <Mic size={15} />
            </button>
            <label
              className={"search-vision-btn" + (visionBusy ? " busy" : "")}
              aria-label="Snap or upload product packet to search"
              title={te ? "ప్యాకెట్ ఫోటోతో వెతకండి" : "Snap packet photo to find product"}
            >
              <Camera size={15} />
              <input
                type="file"
                accept="image/*"
                capture="environment"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  readImageFile(file, 8000000, notice, (url) => {
                    void runCustomerVisionSearch(url);
                  });
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="search-ai-btn"
              disabled={aiSearchBusy}
              title={
                q.trim()
                  ? "Run AI Telugu/English search & basket match"
                  : "Open AI Dish, Budget & Reorder Helpers"
              }
              onClick={() => void triggerCustomerAiSearch(q)}
            >
              <Sparkles size={13} />
              <span>{aiSearchBusy ? "..." : "AI"}</span>
            </button>
          </div>
          <div className="nav-actions">
            <button
              className={
                "desktop order-link" + (active.length ? " has-active" : "")
              }
              onClick={() => openOrder("")}
              title="Track active orders & pickup passes"
            >
              <ClipboardList size={16} />
              <span>Orders{active.length ? " (" + active.length + ")" : ""}</span>
            </button>
            <button
              type="button"
              className={
                "desktop support-link" + (openTicketsCount ? " has-active" : "")
              }
              onClick={() => V(s.user ? "Support" : "My account")}
              title="Help, Support & Order Tickets"
            >
              <LifeBuoy size={16} />
              <span>
                Support{openTicketsCount > 0 ? " (" + openTicketsCount + ")" : ""}
              </span>
            </button>
            <button
              className="savedMobile"
              aria-label="My list"
              onClick={() => V("Shopping list")}
            >
              <Heart fill={saved.length ? "currentColor" : "none"} />
            </button>
            <button
              aria-label="Notifications"
              className="icon bell-btn"
              onClick={() => V("Notifications")}
              title="Notifications"
            >
              <Bell />
              {unread && <span className="unread" title="New notifications" />}
            </button>
            <button
              className="primary cart"
              onClick={() => V("My basket")}
              title="Open shopping basket"
            >
              <ShoppingBag size={16} />
              <span>Basket</span>
              <span>{ls.length}</span>
            </button>
            <button
              aria-label="Account"
              className={"icon account" + (s.user ? " signed-in" : "")}
              onClick={() => V("My account")}
              title={
                s.user
                  ? `Account: ${s.user.name || s.user.phone}`
                  : "Sign in / Account"
              }
            >
              {s.user ? (
                <>
                  <span className="account-avatar-dot">
                    {(s.user.name || s.user.phone || "U")
                      .trim()
                      .charAt(0)
                      .toUpperCase()}
                  </span>
                  <span className="account-name-chip">
                    {s.user.name || s.user.phone}
                  </span>
                  <ChevronDown size={14} className="account-caret" />
                </>
              ) : (
                <UserRound />
              )}
            </button>
          </div>
        </div>
      </header>
      <main className="wrap shop">
        <NotificationPromptBanner roleLabel="customer" />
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
                {first
                  ? "STORE PICKUP · " + (s.store?.code || "PK1001")
                  : "ORDERS PAUSED"}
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
              <div className="shop-ai-strip">
                <button
                  type="button"
                  className="shop-ai-pill"
                  onClick={() => {
                    setAiTab("meal");
                    V("AI Helpers");
                    if (!mealResult) void runMealAgent();
                  }}
                >
                  <Utensils size={14} />
                  <span>{te ? "AI వంట / బడ్జెట్ కాంబో" : "AI Recipe & Budget Combo"}</span>
                </button>
                <button
                  type="button"
                  className="shop-ai-pill"
                  onClick={() => {
                    setAiTab("reorder");
                    V("AI Helpers");
                    void runReorderAgent();
                  }}
                >
                  <Repeat size={14} />
                  <span>{te ? "AI స్మార్ట్ రీఆర్డర్ & ఆఫర్లు" : "Smart Reorder & MRP Deals"}</span>
                </button>
                <button
                  type="button"
                  className="shop-ai-pill"
                  onClick={startVoiceSearch}
                >
                  <Mic size={14} />
                  <span>{voiceBusy ? "Listening..." : te ? "మాట్లాడి కొనండి" : "Voice Shop (EN/తెలుగు)"}</span>
                </button>
                <label className="shop-ai-pill" style={{ cursor: "pointer" }}>
                  <Camera size={14} />
                  <span>{visionBusy ? "Scanning..." : te ? "ఫోటోతో వెతకండి" : "Snap Packet to Find"}</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      readImageFile(file, 8000000, notice, (url) => {
                        void runCustomerVisionSearch(url);
                      });
                      e.target.value = "";
                    }}
                  />
                </label>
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
          {q.trim() && aiSearch?.query === q.trim() && aiSearch.explanation && (
            <small className="workflow-help" style={{ marginTop: 0 }}>
              <b>AI Search:</b> {aiSearch.explanation}
            </small>
          )}
          {q.trim() && aiSearchBasket && aiSearchBasket.query === q.trim() && (
            <aside className="card stack rate-sim-box" style={{ padding: "12px 14px", marginBottom: 12 }}>
              <div className="row between wrap">
                <div>
                  <b>{aiSearchBasket.engine}</b>
                  <small> · {aiSearchBasket.reply}</small>
                </div>
                <button
                  type="button"
                  className="primary"
                  onClick={() => addAgentItemsToBasket(aiSearchBasket.items, true)}
                >
                  Add {aiSearchBasket.items.length} matched to basket
                </button>
              </div>
              <div className="row wrap" style={{ gap: 6 }}>
                {aiSearchBasket.items.map((it) => (
                  <span key={it.id} className="inv-badge ok">
                    {it.name} ({it.unit === "kg" ? `${it.qty}g` : `×${it.qty}`})
                  </span>
                ))}
              </div>
            </aside>
          )}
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
          <div className="support-spotlight">
            <div className="support-spotlight-icon">
              <Headset size={22} />
            </div>
            <div className="stack-tight grow">
              <div className="row wrap">
                <b>Need help? Customer Support &amp; Tickets</b>
                {openTicketsCount > 0 && (
                  <span className="inv-badge low">{openTicketsCount} open</span>
                )}
              </div>
              <small>
                Report missing items, UPI/payment issues, or track shop &amp; admin ticket replies in real time.
              </small>
            </div>
            <button
              type="button"
              className="outline support-spotlight-btn"
              onClick={() => V(s.user ? "Support" : "My account")}
            >
              <LifeBuoy size={16} />
              <span>{s.user ? "Open Help & Support" : "Sign in for Support"}</span>
              <ArrowRight size={15} className="spotlight-arrow" />
            </button>
          </div>
        </section>
        <ShopDock
          lines={ls}
          total={total}
          active={active}
          openOrder={openOrder}
          openBasket={() => V("My basket")}
        />
        <SiteFooter
          storeLabel={`${storeName} (${s.store?.code || "PK1001"})`}
          showCustomerLink={!s.user}
        />
      </main>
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
        <button
          className="support-mobile-btn"
          onClick={() => V(s.user ? "Support" : "My account")}
        >
          <LifeBuoy />
          {openTicketsCount > 0 && (
            <span className="unread" title="Open support tickets" />
          )}
          Support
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
          ) : panel === "AI Helpers" ? (
            <div className="stack">
              <div className="auth-segmented" role="tablist" aria-label="Customer AI tools">
                <button
                  type="button"
                  role="tab"
                  aria-selected={aiTab === "meal"}
                  className={"auth-seg-btn " + (aiTab === "meal" ? "active" : "")}
                  onClick={() => {
                    setAiTab("meal");
                    if (!mealResult) void runMealAgent();
                  }}
                >
                  <Utensils size={14} />
                  <span>Dish &amp; Budget Planner</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={aiTab === "reorder"}
                  className={"auth-seg-btn " + (aiTab === "reorder" ? "active" : "")}
                  onClick={() => {
                    setAiTab("reorder");
                    if (!reorderResult) void runReorderAgent();
                  }}
                >
                  <Repeat size={14} />
                  <span>Reorder &amp; Deals</span>
                </button>
              </div>
              {aiTab === "meal" ? (
                <div className="stack">
                  <small>
                    Pick a dish, festival, or weekly budget — AI matches live in-stock items from {storeName}.
                  </small>
                  <div className="row wrap" style={{ gap: 6 }}>
                    {[
                      "Sambar & Dal Tadka",
                      "Biryani & Pulao",
                      "Breakfast & Flour",
                      "Festival & Sweet",
                      "Evening Chai & Snacks",
                    ].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={"pill-btn" + (mealPrompt === preset ? " active" : "")}
                        onClick={() => {
                          setMealPrompt(preset);
                          void runMealAgent(preset);
                        }}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                  <div className="rate-filter-bar">
                    <input
                      type="text"
                      placeholder="Dish, recipe, or Telugu request..."
                      value={mealPrompt}
                      onChange={(e) => setMealPrompt(e.target.value)}
                    />
                    <input
                      type="number"
                      min="50"
                      step="10"
                      placeholder="Max ₹ budget (optional)"
                      value={mealBudgetInr}
                      onChange={(e) => setMealBudgetInr(e.target.value)}
                    />
                  </div>
                  <button
                    type="button"
                    className="primary"
                    disabled={mealBusy}
                    onClick={() => void runMealAgent()}
                  >
                    <Sparkles size={15} />
                    <span>{mealBusy ? "Planning basket..." : "Build AI Combo Basket"}</span>
                  </button>
                  {mealResult && (
                    <div className="card stack rate-sim-box">
                      <div className="row between wrap">
                        <div>
                          <b>{mealResult.title}</b>
                          <small>
                            {mealResult.engine} · {mealResult.summary}
                          </small>
                        </div>
                        {mealResult.totalSavingsPaise > 0 && (
                          <span className="inv-badge ok">
                            Save {money(mealResult.totalSavingsPaise)} vs MRP
                          </span>
                        )}
                      </div>
                      <div className="stack" style={{ gap: 6 }}>
                        {mealResult.items.map((it) => (
                          <div key={it.id} className="row between wrap restock-row">
                            <span>
                              <b>{it.name}</b>{" "}
                              {it.nameTe && <span className="te-pill">{it.nameTe}</span>}{" "}
                              <small>
                                ({it.unit === "kg" ? `${it.qty} g` : `${it.qty} × ${it.unit}`})
                              </small>
                            </span>
                            <b>{money(it.lineTotal)}</b>
                          </div>
                        ))}
                      </div>
                      {mealResult.items.length > 0 && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => addAgentItemsToBasket(mealResult.items, true)}
                        >
                          Add Combo to Basket · {money(mealResult.totalPaise)}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="stack">
                  <div className="row between wrap">
                    <small>
                      {reorderResult
                        ? reorderResult.summary
                        : "Checks your repeat essentials and live items priced below MRP."}
                    </small>
                    <button
                      type="button"
                      className="outline blue-tint"
                      disabled={reorderBusy}
                      onClick={() => void runReorderAgent()}
                    >
                      <Sparkles size={14} />
                      <span>{reorderBusy ? "Checking..." : "Refresh"}</span>
                    </button>
                  </div>
                  {reorderResult && reorderResult.usualItems.length > 0 && (
                    <div className="card stack">
                      <div className="row between wrap">
                        <b>Your Usual Staples</b>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => addAgentItemsToBasket(reorderResult.usualItems, true)}
                        >
                          Refill All ({reorderResult.usualItems.length})
                        </button>
                      </div>
                      {reorderResult.usualItems.map((it) => (
                        <div key={it.id} className="row between wrap restock-row">
                          <span>
                            <b>{it.name}</b>{" "}
                            {it.nameTe && <span className="te-pill">{it.nameTe}</span>} ·{" "}
                            {money(it.lineTotal)}
                          </span>
                          <button
                            type="button"
                            className="outline enter-btn"
                            onClick={() => addAgentItemsToBasket([it])}
                          >
                            + Add
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {reorderResult && reorderResult.dealsBelowMrp.length > 0 && (
                    <div className="card stack">
                      <b>Today&apos;s Below-MRP Deals</b>
                      {reorderResult.dealsBelowMrp.map((it) => (
                        <div key={it.id} className="row between wrap restock-row">
                          <div>
                            <b>{it.name}</b>{" "}
                            {it.nameTe && <span className="te-pill">{it.nameTe}</span>}
                            <small>
                              {money(it.lineTotal)}
                              {it.mrpSavings > 0 && ` · Save ${money(it.mrpSavings)} vs MRP`}
                            </small>
                          </div>
                          <button
                            type="button"
                            className="outline enter-btn"
                            onClick={() => addAgentItemsToBasket([it])}
                          >
                            + Add
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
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
              <a href="/merchant/" {...portalLinkProps("/merchant")}>Merchant sign in ↗</a>
            </div>
          ) : panel === "Notifications" ? (
            <div className="stack">
              {!s.user ? (
                <aside className="stack">
                  <b>Sign in to see notifications</b>
                  <small>
                    Order updates and back-in-stock alerts appear here.
                  </small>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => V("My account")}
                  >
                    Sign in
                  </button>
                </aside>
              ) : (
                <>
                  <PhonePushControl roleLabel="customer" compact />
                  {s.restockAlerts && s.restockAlerts.length > 0 && (
                    <div className="card stack">
                      <b>Back-in-stock alerts</b>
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
                  <UpdateFeed
                    feed={feed}
                    open={(id, kind) => {
                      if (kind === "ticket") V("Support");
                      else if (kind === "restock") {
                        const prod = products.find((x) => String(x.id) === id);
                        if (prod) detail(prod);
                        else closed();
                      } else openOrder(kind === "list" ? "" : id);
                    }}
                  />
                </>
              )}
            </div>
          ) : panel === "My account" ? (
            <div className="stack account-panel">
              <div className="account-profile-card row between wrap">
                <div className="row">
                  <span className="account-avatar-dot lg">
                    {(s.user?.name || s.user?.phone || "U")
                      .trim()
                      .charAt(0)
                      .toUpperCase()}
                  </span>
                  <div className="stack-tight">
                    <h3>{s.user?.name || "Customer"}</h3>
                    <small>{s.user?.phone} · Active NeKi Account</small>
                  </div>
                </div>
                <div
                  className="order-filters"
                  role="group"
                  aria-label="Language"
                >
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
                    <b>My Store</b>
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
                  onClick={() => setPwOpen(!pwOpen)}
                >
                  <b>Password &amp; Quick PIN</b>
                  <small>{pwOpen ? "Close" : "Change ›"}</small>
                </button>
                {pwOpen && (
                  <form
                    className="stack auth-reset-box"
                    onSubmit={(e) => {
                      e.preventDefault();
                      act(
                        {
                          op: "change_password",
                          currentPassword: curPw,
                          newPassword: nextPw,
                          ...(nextPin ? { newPin: nextPin } : {}),
                        },
                        () => {
                          setCurPw("");
                          setNextPw("");
                          setNextPin("");
                          setPwOpen(false);
                          notice("Password updated & other devices signed out!");
                        },
                      );
                    }}
                  >
                    <label>
                      Current password or PIN (if set)
                      <input
                        type="password"
                        maxLength={64}
                        placeholder="Current password / PIN"
                        value={curPw}
                        onChange={(e) => setCurPw(e.target.value)}
                      />
                    </label>
                    <label>
                      New Corporate Password (8+ chars, A–Z, a–z, 0–9, !@#)
                      <input
                        type="password"
                        required
                        minLength={8}
                        maxLength={64}
                        placeholder="e.g. StorePass@2026"
                        value={nextPw}
                        onChange={(e) => setNextPw(e.target.value)}
                      />
                      <PasswordStrength password={nextPw} />
                    </label>
                    <label>
                      New Quick PIN (4–6 digits, optional)
                      <input
                        type="password"
                        inputMode="numeric"
                        pattern="\d{4,6}"
                        maxLength={6}
                        placeholder="e.g. 2580"
                        value={nextPin}
                        onChange={(e) =>
                          setNextPin(e.target.value.replace(/\D/g, ""))
                        }
                      />
                    </label>
                    <button type="submit" className="primary">
                      Update password &amp; PIN
                    </button>
                  </form>
                )}
                <button
                  type="button"
                  className="row between account-row"
                  onClick={() => setTotpOpen(!totpOpen)}
                >
                  <b>2FA Authenticator App</b>
                  <small>
                    {s.customerTotpEnabled
                      ? "Active ✓"
                      : totpOpen
                        ? "Close"
                        : "Set up ›"}
                  </small>
                </button>
                {totpOpen && (
                  <div className="stack auth-reset-box">
                    {s.customerTotpEnabled ? (
                      <>
                        <small>
                          2FA is enabled. You can use your 6-digit Authenticator
                          code both as a 2nd verification step and via the{" "}
                          <b>2FA</b> tab on the login screen.
                        </small>
                        <button
                          type="button"
                          className="outline"
                          onClick={() =>
                            act({ op: "disable_totp" }, () => {
                              setTotpSetup(undefined);
                              notice("Customer 2FA disabled");
                            })
                          }
                        >
                          Disable 2FA
                        </button>
                      </>
                    ) : totpSetup ? (
                      <form
                        className="stack"
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(
                            { op: "confirm_totp", code: totpCode },
                            () => {
                              setTotpSetup(undefined);
                              setTotpCode("");
                              notice(
                                "2FA Authenticator activated! You can now sign in with 2FA too.",
                              );
                            },
                          );
                        }}
                      >
                        <small>
                          Scan with Google Authenticator, Microsoft
                          Authenticator, or Authy:
                        </small>
                        <div className="row wrap">
                          <QR
                            value={totpSetup.uri}
                            size={136}
                            label="Customer 2FA QR"
                          />
                          <div className="stack grow">
                            <code className="mfa-secret">{totpSetup.secret}</code>
                            <input
                              required
                              inputMode="numeric"
                              maxLength={6}
                              placeholder="Enter 6-digit code"
                              value={totpCode}
                              onChange={(e) =>
                                setTotpCode(e.target.value.replace(/\D/g, ""))
                              }
                            />
                            <div className="row wrap">
                              <button type="submit" className="primary">
                                Confirm 2FA
                              </button>
                              <button
                                type="button"
                                className="outline"
                                onClick={() => {
                                  setTotpSetup(undefined);
                                  setTotpCode("");
                                }}
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        </div>
                      </form>
                    ) : (
                      <>
                        <small>
                          Link an Authenticator app for stronger login security
                          plus fast one-code sign-in via the <b>2FA</b> tab.
                        </small>
                        <button
                          type="button"
                          className="outline blue-tint"
                          onClick={() =>
                            act({ op: "setup_totp" }, (res) =>
                              setTotpSetup(res),
                            )
                          }
                        >
                          Enable 2FA Authenticator
                        </button>
                      </>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  className="row between account-row support-account-row"
                  onClick={() => V("Support")}
                >
                  <span className="row">
                    <LifeBuoy size={17} />
                    <b>Help &amp; support</b>
                  </span>
                  <small>
                    {openTicketsCount
                      ? `${openTicketsCount} active ›`
                      : s.tickets?.length
                        ? `${s.tickets.length} tickets ›`
                        : "Raise ticket ›"}
                  </small>
                </button>
              </div>
              <PhonePushControl roleLabel="customer" compact />
              <InstallAppButton roleLabel="customer" className="outline" />
              <div className="row wrap">
                <button
                  className="outline grow"
                  onClick={() =>
                    act({ op: "logout" }, () => {
                      B({});
                      L([]);
                      K(undefined);
                      closed();
                    })
                  }
                >
                  <LogOut size={15} />
                  <span>Sign out</span>
                </button>
                <button
                  className="outline"
                  onClick={() =>
                    act({ op: "logout_all" }, () => {
                      B({});
                      L([]);
                      K(undefined);
                      closed();
                    })
                  }
                >
                  Sign out all devices
                </button>
              </div>
            </div>
          ) : panel === "Product details" && p ? (
            <div className="stack">
              <div className="detail">
                <Photo p={p} />
              </div>
              <h2>{p.name}</h2>
              <div className="row wrap" style={{ gap: 6 }}>
                {productTeluguLabel(p) && (
                  <span className="te-pill">{productTeluguLabel(p)}</span>
                )}
                {p.productType && (
                  <span className="type-pill">{p.productType}</span>
                )}
                {p.promo && (
                  <span className="promo-pill">{formatPromoBadge(p.promo)}</span>
                )}
              </div>
              <span>
                {money(p.price)} / {p.unit} · {amount(p, p.stock)} available
              </span>
              {p.mrpPrice && p.mrpPrice > p.price ? (
                <small className="mrp-compare">
                  <s>MRP {money(p.mrpPrice)} / {p.unit}</s> ·{" "}
                  <span className="mrp-save">
                    Save {money(p.mrpPrice - p.price)} ({Math.round(((p.mrpPrice - p.price) / p.mrpPrice) * 100)}% below MRP)
                  </span>
                </small>
              ) : p.mrpPrice ? (
                <small>MRP {money(p.mrpPrice)} / {p.unit}</small>
              ) : null}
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
              {loose(p) && unit === "g" ? (
                <div className="stack">
                  <small>Weight (kg &amp; g)</small>
                  <WeightInput
                    value={qty}
                    onChange={(grams) => Y(grams)}
                    gramsAriaLabel="Weight in grams"
                  />
                </div>
              ) : (
                <label>
                  {unit === "₹" ? "Amount (₹)" : "Quantity"}
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={qty || ""}
                    onChange={(e) => Y(+e.target.value)}
                  />
                </label>
              )}
              <b>
                {amount(p, n)} · {money(cost(p, n))}
              </b>
              {p.stock > 0 && n > p.stock && (
                <small className="low-stock-note">
                  Only {amount(p, p.stock)} in stock — only available stock can be selected and paid.
                </small>
              )}
              <button
                className="primary"
                disabled={p.stock <= 0 || n < 1 || !Number.isInteger(n)}
                onClick={() => {
                  const chosen = Math.min(n, p.stock);
                  change(p.id, chosen);
                  if (n > p.stock) {
                    notice(`Adjusted to ${amount(p, chosen)} (max in stock)`);
                  }
                  closed();
                }}
              >
                {p.stock <= 0
                  ? "Out of stock"
                  : n > p.stock
                    ? `Select max available (${amount(p, p.stock)})`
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
                Take a photo of your list or type items below. {storeName} will
                confirm the price in <b>Orders</b>.
              </p>
              <div className="upload-drop-card stack">
                <div className="row between wrap">
                  <span>
                    <b>Shopping list photo · up to 3 MB</b>
                    <small>
                      {photo
                        ? "Photo ready · tap below to replace"
                        : "Take a new photo or upload from gallery — AI reads grocery items"}
                    </small>
                  </span>
                  {photo && (
                    <button
                      type="button"
                      className="cancel-link"
                      onClick={() => {
                        I("");
                        extractedPhotoText.current = "";
                        setPhotoScan({ phase: "idle", progress: 0 });
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="upload-actions">
                  <label className="upload-action primary-tint">
                    <Camera size={16} />
                    <span>Scan photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      disabled={photoScan.phase === "working"}
                      onChange={(e) => photoInput(e.target.files?.[0])}
                    />
                  </label>
                  <label className="upload-action secondary-tint">
                    <Upload size={16} />
                    <span>Upload photo</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={photoScan.phase === "working"}
                      onChange={(e) => photoInput(e.target.files?.[0])}
                    />
                  </label>
                </div>
                {photo && (
                  <img
                    className="upload-thumb"
                    src={photo}
                    alt="Uploaded shopping list preview"
                  />
                )}
              </div>
              {photoScan.phase === "working" && (
                <div className="ocr-status" aria-live="polite">
                  <span>Reading photo…</span>
                  <progress value={photoScan.progress} max={1} />
                </div>
              )}
              {photoScan.phase === "ready" && (
                <small className="ocr-status success">
                  Photo read cleanly. Check the items below.
                </small>
              )}
              {photoScan.phase === "empty" && (
                <small className="ocr-status warning">
                  Could not read clear text. Type your items below — your photo
                  is still sent to the shop.
                </small>
              )}
              {photoScan.phase === "error" && (
                <small className="ocr-status warning">
                  Could not read photo. Type your items below — your photo is
                  still sent to the shop.
                </small>
              )}
              <label htmlFor="shopping-list-text">
                {photo ? "Scanned items · edit if needed" : "Type your items"}
              </label>
              <textarea
                id="shopping-list-text"
                rows={4}
                maxLength={5000}
                value={note}
                onChange={(e) => N(e.target.value)}
                placeholder="2 kg rice, 1 packet milk…"
              />
              <div className="row wrap">
                <button
                  type="button"
                  className="outline blue-tint"
                  disabled={!note.trim() || aiPlan?.busy}
                  onClick={async () => {
                    setAiPlan({ busy: true });
                    try {
                      const res = await fetch("/api/ai/shop-assistant", {
                        method: "POST",
                        headers: {
                          "Content-Type": "application/json",
                          "x-neki": "customer",
                        },
                        body: JSON.stringify({ message: note, store: s.store?.id }),
                      });
                      const data = await res.json();
                      if (!res.ok) throw new Error(data.message || "AI failed");
                      setAiPlan(data);
                    } catch (e: any) {
                      setAiPlan(undefined);
                      notice(e?.message || "Could not run AI matcher", true);
                    }
                  }}
                >
                  {aiPlan?.busy ? "Matching with AI..." : "AI Match & Fill Basket"}
                </button>
              </div>
              {aiPlan && !aiPlan.busy && (
                <aside className="stack upi-verify-box">
                  <div className="row between wrap">
                    <b>{aiPlan.engine || "AI Assistant"}</b>
                    <button type="button" onClick={() => setAiPlan(undefined)}>
                      Dismiss
                    </button>
                  </div>
                  <small>{aiPlan.reply}</small>
                  {aiPlan.items && aiPlan.items.length > 0 && (
                    <>
                      <div className="stack">
                        {aiPlan.items.map((it) => (
                          <small key={it.id}>
                            + <b>{it.name}</b> ({it.unit === "kg" ? `${it.qty} g` : `${it.qty} × ${it.unit}`})
                          </small>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          B((prev) => {
                            const next = { ...prev };
                            for (const it of aiPlan.items!) {
                              const p = s.products.find((x) => x.id === it.id);
                              if (p) next[it.id] = Math.min(p.stock, (next[it.id] || 0) + it.qty);
                            }
                            return next;
                          });
                          notice(`Added ${aiPlan.items!.length} matched item(s) to basket`);
                          setAiPlan(undefined);
                          V("My basket");
                        }}
                      >
                        Add {aiPlan.items.length} item(s) to basket
                      </button>
                    </>
                  )}
                  {aiPlan.unavailable && aiPlan.unavailable.length > 0 && (
                    <small>
                      Needs shop check:{" "}
                      {aiPlan.unavailable
                        .map((u) => (u.suggestion ? `${u.query} (${u.suggestion})` : u.query))
                        .join(", ")}
                    </small>
                  )}
                </aside>
              )}
              <ListAvailability note={note} products={s.products} />
              <details className="original-list-text">
                <summary>Or import from a text / CSV file</summary>
                <label>
                  Choose .txt or .csv file
                  <input
                    type="file"
                    accept=".txt,.csv,text/plain,text/csv"
                    onChange={(e) => textListInput(e.target.files?.[0])}
                  />
                </label>
              </details>
              <div className="modal-sticky-cta">
                <button
                  disabled={
                    (!photo && !note.trim()) || photoScan.phase === "working"
                  }
                  className="primary"
                  onClick={() =>
                    act(
                      {
                        op: "list",
                        photo,
                        note: note.trim(),
                        photoScanned: photoScan.phase === "ready",
                      },
                      () => {
                        I("");
                        extractedPhotoText.current = "";
                        N("");
                        setPhotoScan({ phase: "idle", progress: 0 });
                        openOrder("");
                      },
                    )
                  }
                >
                  {photo ? "Send scanned list for quote" : "Send list for quote"}
                </button>
              </div>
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
                          {l.promo?.kind === "bundle_price" && l.qty >= l.promo.buyQty
                            ? ` (${formatPromoBadge(l.promo)} applied)`
                            : l.promo
                              ? ` · ${formatPromoBadge(l.promo)}`
                              : ""}
                        </small>
                        {l.qty > l.stock && (
                          <small className="low-stock-note">
                            {l.stock > 0
                              ? `Only ${amount(l, l.stock)} in stock (capped for checkout)`
                              : "Currently out of stock"}
                          </small>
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
                          value={activeSlot}
                          onChange={(e) => H(+e.target.value)}
                        >
                          {!s.slots.length && (
                            <option value={0}>No windows available</option>
                          )}
                          {s.slots.map((t, i) => (
                            <option key={t} value={t}>
                              {i === 0 ? `${time(t)} (Soonest)` : time(t)}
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
                          value={method === "Razorpay" ? "UPI" : method}
                          onChange={(e) => M(e.target.value)}
                        >
                          <option value="Counter">
                            Pay at Store (Cash / Counter UPI)
                          </option>
                          <option value="UPI">
                            Pay Online (UPI &amp; Razorpay)
                          </option>
                          <option>Demo prepaid</option>
                        </select>
                      </label>
                      <div className="pay-mode-switch" role="group" aria-label="Choose Store or Online mode">
                        <button
                          type="button"
                          className={"pay-mode-tab pay-store " + (method === "Counter" ? "active" : "")}
                          onClick={() => M("Counter")}
                        >
                          <div className="row between" style={{ width: "100%" }}>
                            <b>Pay at Store</b>
                            <span className="mode-badge mode-offline">
                              {method === "Counter" ? "SELECTED" : "OFFLINE"}
                            </span>
                          </div>
                          <small>Cash or UPI QR at counter</small>
                        </button>
                        <button
                          type="button"
                          className={
                            "pay-mode-tab pay-online " +
                            (method === "UPI" || method === "Razorpay" ? "active" : "")
                          }
                          onClick={() => {
                            if (method !== "UPI" && method !== "Razorpay") M("UPI");
                          }}
                        >
                          <div className="row between" style={{ width: "100%" }}>
                            <b>Pay Online</b>
                            <span className="mode-badge mode-online">
                              {method === "UPI" || method === "Razorpay" ? "SELECTED" : "INSTANT"}
                            </span>
                          </div>
                          <div className="pay-logo-pair">
                            <UpiLogo />
                            <RazorpayLogo />
                          </div>
                        </button>
                      </div>
                      {method === "Counter" && (
                        <aside className="stack store-pay-box">
                          <small>
                            Pay <b>{money(total)}</b> by Cash or shop UPI QR
                            when picking up your packed bag at the counter.
                          </small>
                        </aside>
                      )}
                      {(method === "UPI" || method === "Razorpay") && (
                        <aside className="stack pay-online-sheet">
                          <div className="pay-rail-grid" role="radiogroup" aria-label="Online payment option">
                            <button
                              type="button"
                              role="radio"
                              aria-checked={method === "UPI"}
                              className={"pay-rail-card " + (method === "UPI" ? "active" : "")}
                              onClick={() => M("UPI")}
                            >
                              <UpiLogo />
                              <b>Direct UPI</b>
                              <small>GPay / PhonePe · ₹0 fee</small>
                            </button>
                            <button
                              type="button"
                              role="radio"
                              aria-checked={method === "Razorpay"}
                              disabled={!s.payments?.razorpay}
                              className={"pay-rail-card " + (method === "Razorpay" ? "active" : "")}
                              onClick={() => M("Razorpay")}
                            >
                              <RazorpayLogo />
                              <b>Razorpay</b>
                              <small>
                                {s.payments?.razorpay
                                  ? "Cards / UPI · Auto-refund"
                                  : "Add API keys to enable"}
                              </small>
                            </button>
                          </div>
                          <small className="pay-online-hint">
                            {method === "Razorpay"
                              ? "Opens Razorpay instant checkout with automatic refund on cancel."
                              : `Pay ${money(total)} directly to ${s.store?.settlementUpi || "7997238424@ibl"} via QR or UPI app.`}
                          </small>
                        </aside>
                      )}
                      {method === "Demo prepaid" && (
                        <aside>Simulated payment. No money will move.</aside>
                      )}
                      <button onClick={() => V("My basket")}>
                        Edit basket
                      </button>
                    </>
                  )}
                  {ls.some((l) => l.qty > l.stock) && (
                    <aside className="stack review-change">
                      <small>
                        Some quantities exceed current store stock. Adjust to the available stock so you only pay for items in stock.
                      </small>
                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          B((prev) => {
                            const next = { ...prev };
                            for (const l of ls) {
                              if (l.qty > l.stock) {
                                if (l.stock > 0) next[l.id] = l.stock;
                                else delete next[l.id];
                              }
                            }
                            return next;
                          });
                          notice("Basket adjusted to available stock");
                        }}
                      >
                        Adjust basket to available stock
                      </button>
                    </aside>
                  )}
                  {changed && (
                    <aside className="stack review-change">
                      <small>
                        The store updated an item price or quantity in your
                        basket. Review the updated total ({money(total)}) below.
                      </small>
                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          review(priceKey);
                          notice("Updated basket total confirmed");
                        }}
                      >
                        Accept updated total ({money(total)})
                      </button>
                    </aside>
                  )}
                  <div className="row between total-strip">
                    <h3>Total</h3>
                    <h2>{money(total)}</h2>
                  </div>
                  <button
                    className="primary"
                    disabled={
                      changed ||
                      !first ||
                      ls.some((l) => l.qty > l.stock) ||
                      (panel === "Checkout" && !s.slots.includes(activeSlot)) ||
                      (panel === "Checkout" && method === "Razorpay" && !s.payments?.razorpay)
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
                          : method === "UPI"
                            ? "Place order & Pay via UPI"
                            : method === "Razorpay"
                              ? "Pay & Place order"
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
