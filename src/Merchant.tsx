import React, { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Bell,
  Calculator,
  Camera,
  ClipboardList,
  FileText,
  ImagePlus,
  LifeBuoy,
  Lock,
  Mic,
  Package,
  RotateCcw,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  SwitchCamera,
  TrendingUp,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from "lucide-react";
import {
  AccountMenu,
  Auth,
  Brand,
  HighResCameraHandle,
  openHighResCamera,
  PasswordStrength,
  Photo,
  Pop,
  QR,
  requestMicPermissionForVoice,
  SiteFooter,
  WeightInput,
  cache,
  portalLinkProps,
  useApp,
} from "./shared";
import { Requests, Ticket } from "./Orders";
import { LiveUpdate, UpdateFeed, useOrderUpdates } from "./Tracking";
import {
  InstallAppButton,
  NotificationPromptBanner,
  PhonePushControl,
  useNotificationDeepLink,
} from "./push";
import { evaluateEntry } from "./ListAvailability";
import { readDealerBillPhoto, readShoppingListPhoto } from "./ocr";
import {
  cats,
  cost,
  CostBasis,
  computeBatchWac,
  computeDynamicPrice,
  formatPackSpecLabel,
  formatPricingRule,
  formatPromoBadge,
  InventoryBatch,
  PricingMode,
  PricingRounding,
  PricingRule,
  Product,
  ProductPackSpec,
  ProductPromo,
  productTeluguLabel,
  scoreProductSearch,
  StaffRole,
  money,
  amount,
  loose,
  terminal,
  time,
  priceMarkupPercent,
  grossMarginPercent,
  suggestedSellingPrice,
} from "./model";

function UnifiedInventoryBar({
  query,
  setQuery,
  onAiIds,
}: {
  query: string;
  setQuery: (val: string) => void;
  onAiIds: (ids: number[] | undefined) => void;
}) {
  const { state: s, act, notice } = useApp();
  const [status, setStatus] = useState("");
  const [aiNote, setAiNote] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [visionBusy, setVisionBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);

  const availableProducts = s.products
    .filter((p) => p.active)
    .map((p) => ({ ...p, stock: Math.max(0, p.stock - (p.reserved || 0)) }));
  const { entryChecks, unknownEntries, searchTerm } = evaluateEntry(
    query,
    availableProducts,
  );
  const hasExplicitQty = entryChecks.some((c) => c.required !== undefined);
  const ready =
    entryChecks.length === 1 && entryChecks[0].available && entryChecks[0].required
      ? entryChecks[0]
      : undefined;

  async function runAiSearch(manual = false) {
    const q = (searchTerm || query).trim();
    if (q.length < 2) return;
    setAiBusy(true);
    try {
      const res = await fetch("/api/ai/smart-search", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "merchant" },
        body: JSON.stringify({ query: q, store: s.store?.id }),
      });
      if (res.status === 404) {
        if (manual) {
          notice(
            "Restart the NeKi server (Ctrl+C then npm run dev) to activate AI search.",
            true,
          );
        }
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        if (manual) notice(data.message || "Search failed", true);
        return;
      }
      const ids = Array.isArray(data.productIds) ? data.productIds : [];
      onAiIds(ids);
      if (manual || ids.length > 0) {
        setAiNote(`${data.engine}: ${data.explanation}`);
      }
    } catch {
      if (manual) notice("Could not run AI search", true);
    } finally {
      setAiBusy(false);
    }
  }

  useEffect(() => {
    const clean = (searchTerm || query).trim();
    if (clean.length < 2) return;
    const t = setTimeout(() => {
      void runAiSearch(false);
    }, 280);
    return () => clearTimeout(t);
  }, [query, searchTerm, s.store?.id]);

  function runVisionSearch(file?: File) {
    readImageFile(file, 3000000, notice, async (dataUrl) => {
      setVisionBusy(true);
      try {
        const res = await fetch("/api/scan-product", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-neki": "merchant" },
          body: JSON.stringify({ image: dataUrl }),
        });
        const d = await res.json();
        if (!res.ok) {
          notice(d.message || "Could not recognize packet", true);
          return;
        }
        const matched =
          d.matchedProductId !== undefined
            ? s.products.find((p) => p.id === Number(d.matchedProductId))
            : undefined;
        const term = matched?.name || d.barcode || d.name || "";
        if (!term || term === "Scanned Item") {
          notice("Could not read product text or barcode from photo", true);
          return;
        }
        setQuery(term);
        setStatus("");
        if (matched) {
          onAiIds([matched.id]);
          setAiNote(`AI Vision (${d.engine}): matched ${matched.name}`);
        } else {
          onAiIds(undefined);
          setAiNote(`AI Vision (${d.engine}): searched "${term}"`);
        }
      } catch {
        notice("Vision search failed", true);
      } finally {
        setVisionBusy(false);
      }
    });
  }

  async function startVoiceSearch() {
    const SpeechRec =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      notice("Voice search works in Chrome/Android; type item or tap Vision.", true);
      return;
    }
    const perm = await requestMicPermissionForVoice();
    if (perm === "denied") {
      notice("Microphone permission blocked — allow Microphone in browser site settings.", true);
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = "en-IN";
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      setVoiceBusy(true);
      rec.onresult = (ev: any) => {
        const res = ev?.results?.[ev.results.length - 1];
        const spoken = String(res?.[0]?.transcript || "").trim();
        if (spoken) {
          setQuery(spoken);
          setStatus("");
        }
        if (res?.isFinal && spoken) {
          setVoiceBusy(false);
          void runAiSearch(true);
        }
      };
      rec.onerror = () => setVoiceBusy(false);
      rec.onend = () => setVoiceBusy(false);
      rec.start();
    } catch {
      setVoiceBusy(false);
    }
  }

  function submit(product: Product, qty: number) {
    act(
      { op: "deduct", id: product.id, qty },
      (res: { previousStock: number; stock: number }) => {
        setStatus(
          product.name +
            " · " +
            amount(product, qty) +
            " deducted · DB updated: " +
            amount(product, res.previousStock) +
            " → " +
            amount(product, res.stock) +
            " remaining",
        );
        setQuery("");
        onAiIds(undefined);
        setAiNote("");
      },
    );
  }

  return (
    <div className="stack inv-unified-bar" style={{ gap: 6 }}>
      <form
        className="stack inv-search-form"
        style={{ gap: 6 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready?.required) submit(ready.product, ready.required);
          else if (query.trim().length >= 2) void runAiSearch(true);
        }}
      >
        <div className="inv-search-row">
          <input
            type="search"
            placeholder="Enter item & qty or search…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setStatus("");
              onAiIds(undefined);
              setAiNote("");
            }}
          />
          <button
            type="button"
            className={"outline enter-btn" + (voiceBusy ? " blue-tint" : "")}
            title="Voice search (English / తెలుగు)"
            aria-label="Voice search inventory"
            onClick={() => void startVoiceSearch()}
          >
            <Mic size={16} />
          </button>
          <label
            className="outline blue-tint enter-btn inv-vision-btn"
            title="Photo Find: snap or upload a packet photo to find product"
            style={{ cursor: "pointer" }}
          >
            <Camera size={15} />
            <span>{visionBusy ? "Finding..." : "Find"}</span>
            <input
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: "none" }}
              disabled={visionBusy}
              onChange={(e) => {
                runVisionSearch(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
        </div>
        {(ready?.required || query.trim().length >= 2) && (
          <div className="inv-search-sub-actions">
            {ready?.required && (
              <button type="submit" className="primary enter-btn">
                Deduct {amount(ready.product, ready.required)}
              </button>
            )}
            {query.trim().length >= 2 && (
              <button
                type="button"
                className="outline blue-tint enter-btn"
                disabled={aiBusy}
                onClick={() => void runAiSearch(true)}
              >
                <Sparkles size={14} />
                <span>{aiBusy ? "Searching..." : "AI Search"}</span>
              </button>
            )}
          </div>
        )}
      </form>
      {aiNote && <small className="stock-available">{aiNote}</small>}
      {hasExplicitQty && (entryChecks.length > 0 || unknownEntries.length > 0) && (
        <div
          className="list-availability item-check quick-stock-results"
          aria-live="polite"
        >
          {entryChecks.map((item, index) => {
            const teLabel = productTeluguLabel(item.product);
            return (
              <div
                className={
                  "availability-row " +
                  (item.available ? "in-stock" : "out-stock")
                }
                key={item.id + "-inv-" + index}
              >
                <span>
                  <b>{item.name}</b>
                  {teLabel ? (
                    <small style={{ marginLeft: 6, color: "#0e6b4a", fontWeight: 600 }}>
                      {teLabel}
                    </small>
                  ) : null}
                  {item.required !== undefined &&
                    " · " + amount(item.product, item.required)}
                </span>
                <div className="row wrap">
                  <strong>
                    {item.available && item.required
                      ? "Available · " +
                        amount(item.product, item.stock - item.required) +
                        " left after update"
                      : item.status}
                  </strong>
                  {item.available && item.required ? (
                    <button
                      type="button"
                      className="outline enter-btn"
                      onClick={() => submit(item.product, item.required!)}
                    >
                      Enter {amount(item.product, item.required)}
                    </button>
                  ) : null}
                </div>
              </div>
            );
          })}
          {entryChecks.length === 0 &&
            unknownEntries.map((item, index) => (
              <div
                className="availability-row out-stock"
                key={"inv-unknown-" + index}
              >
                <span>{item}</span>
                <strong>Out of stock · Not in inventory</strong>
              </div>
            ))}
        </div>
      )}
      {status && <small className="stock-available">{status}</small>}
    </div>
  );
}
function CsvImportModal({ close }: { close: () => void }) {
  const { act, notice } = useApp();
  const [csv, setCsv] = useState(
    "name,unit,price_inr,stock,barcode,cost_inr,aliases\nIdli rava,1 kg,65,20,89012345001,52,rava\nToor dal,kg,155,5000,89012345002,130,pappu",
  );
  const parsed = csv
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter(
      (line, idx) => !(idx === 0 && line.toLowerCase().startsWith("name,")),
    )
    .map((line) => {
      const [name, unit, priceInr, stock, barcode, costInr, aliases] = line
        .split(",")
        .map((c) => c.trim());
      const price = Math.round(Number(priceInr) * 100);
      const qty = Number(stock || 0);
      const costPrice = costInr ? Math.round(Number(costInr) * 100) : undefined;
      const valid =
        Boolean(name) &&
        Boolean(unit) &&
        Number.isSafeInteger(price) &&
        price > 0 &&
        Number.isSafeInteger(qty) &&
        qty >= 0;
      return {
        name,
        unit: unit || "1 pack",
        price,
        stock: qty,
        barcode,
        costPrice,
        aliases: aliases || "",
        valid,
      };
    });
  const validRows = parsed.filter((r) => r.valid);

  return (
    <Pop title="Import catalog CSV" close={close}>
      <div className="stack">
        <small>
          Columns: name, unit (use kg for loose), price_inr, stock, barcode,
          cost_inr, aliases
        </small>
        <textarea
          rows={5}
          value={csv}
          onChange={(e) => setCsv(e.target.value)}
        />
        <div className="list-availability">
          <b>
            Validation preview · {validRows.length} of {parsed.length} valid
          </b>
          {parsed.map((r, i) => (
            <div
              key={i}
              className={
                "availability-row " + (r.valid ? "in-stock" : "out-stock")
              }
            >
              <span>
                {r.name || "(missing name)"} · {r.unit}
                {r.barcode ? " · #" + r.barcode : ""}
              </span>
              <strong>
                {r.valid ? money(r.price) + " · +" + r.stock : "Invalid row"}
              </strong>
            </div>
          ))}
        </div>
        <button
          type="button"
          className="primary"
          disabled={!validRows.length}
          onClick={() =>
            act({ op: "import_products", rows: validRows }, () => close())
          }
        >
          Import {validRows.length} items
        </button>
      </div>
    </Pop>
  );
}

function encodeVideoFrame(
  video: HTMLVideoElement,
  canvas: HTMLCanvasElement,
  maxDim = 960,
  quality = 0.82,
) {
  const scale = Math.min(
    1,
    maxDim / Math.max(video.videoWidth, video.videoHeight),
  );
  canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
  canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", quality);
}

async function waitForVideoFrame(video: HTMLVideoElement): Promise<boolean> {
  if (video.readyState >= 2 && video.videoWidth > 0) return true;
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener("loadeddata", done);
      resolve();
    };
    video.addEventListener("loadeddata", done, { once: true });
    window.setTimeout(done, 450);
  });
  return video.readyState >= 2 && video.videoWidth > 0;
}

function readImageFile(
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

async function requestStudioPhoto(
  imageDataUrl: string,
  mode: "standard" | "ai_pro" = "standard",
): Promise<{
  image: string;
  enhanced: boolean;
  bgRemoved: boolean;
  engine: string;
} | undefined> {
  const ac = new AbortController();
  const tid = window.setTimeout(() => ac.abort(), mode === "ai_pro" ? 11000 : 9000);
  try {
    const r = await fetch("/api/ai/studio-photo", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-neki": "merchant",
      },
      signal: ac.signal,
      body: JSON.stringify({ image: imageDataUrl, mode }),
    });
    if (!r.ok) return undefined;
    const d = await r.json();
    if (d && typeof d.image === "string" && d.image.startsWith("data:image/")) {
      return d;
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    window.clearTimeout(tid);
  }
}

function ProductPhotoPicker({
  product,
  photo,
  removed,
  onSelect,
  onRemove,
  notice,
}: {
  product: Product;
  photo: string;
  removed: boolean;
  onSelect: (dataUrl: string) => void;
  onRemove: () => void;
  notice: (s: string, failure?: boolean) => void;
}) {
  const { state: appState } = useApp();
  const storeId = appState.store?.id || "pooja";
  const videoRef = useRef<HTMLVideoElement>(null);
  const studioSeqRef = useRef(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [studioMode, setStudioMode] = useState(true);
  const [studioBusy, setStudioBusy] = useState(false);
  const [studioNote, setStudioNote] = useState("");
  const [rawPhoto, setRawPhoto] = useState("");

  useEffect(() => () => {
    studioSeqRef.current += 1;
  }, []);

  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    (async () => {
      try {
        const cam = await openHighResCamera({ facingMode: "environment" });
        stream = cam.stream;
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch {
        notice("Camera unavailable — upload a photo instead", true);
        setCameraOn(false);
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cameraOn]);

  async function applyStudioOrPass(
    dataUrl: string,
    forceEnhance = false,
    proMode: "standard" | "ai_pro" = "ai_pro",
  ) {
    setRawPhoto(dataUrl);
    onSelect(dataUrl);
    if (!studioMode && !forceEnhance) {
      setStudioNote("");
      return;
    }
    const seq = ++studioSeqRef.current;
    setStudioBusy(true);
    setStudioNote(
      proMode === "ai_pro"
        ? "AI Studio Pro: removing hands & relighting…"
        : "Removing background & enhancing…",
    );
    const res = await requestStudioPhoto(dataUrl, proMode);
    if (seq !== studioSeqRef.current) return;
    setStudioBusy(false);
    if (res?.image) {
      onSelect(res.image);
      setStudioNote(`${res.engine || "Amazon Studio"} ✓`);
    } else {
      setStudioNote("");
    }
  }

  async function enhanceExistingSavedPhoto(proMode: "standard" | "ai_pro" = "standard") {
    if (!product.photo || removed) return;
    const seq = ++studioSeqRef.current;
    setStudioBusy(true);
    setStudioNote("Removing background & enhancing…");
    try {
      const resp = await fetch(
        `/api/product-photo/${encodeURIComponent(storeId)}/${product.id}?v=${product.photo}`,
      );
      if (!resp.ok) throw new Error("fetch failed");
      const blob = await resp.blob();
      const rawUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("read failed"));
        reader.readAsDataURL(blob);
      });
      if (seq !== studioSeqRef.current) return;
      await applyStudioOrPass(rawUrl, true, proMode);
    } catch {
      if (seq === studioSeqRef.current) {
        setStudioBusy(false);
        setStudioNote("");
        notice("Could not load existing photo for studio enhance", true);
      }
    }
  }

  async function capturePhoto() {
    const video = videoRef.current;
    if (!video || !(await waitForVideoFrame(video))) {
      notice("Camera frame not ready yet — tap Snap photo again", true);
      return;
    }
    const canvas = document.createElement("canvas");
    const rawUrl = encodeVideoFrame(video, canvas, 1280, 0.88);
    setCameraOn(false);
    void applyStudioOrPass(rawUrl);
  }

  return (
    <div className="stack photo-picker studio-photo-box">
      <div className="row wrap" style={{ alignItems: "flex-start" }}>
        <div className="studio-preview-frame">
          {photo ? (
            <img
              className="photo studio-preview-img"
              src={photo}
              alt={product.name || "New photo"}
            />
          ) : !removed ? (
            <Photo p={product} />
          ) : (
            <small className="studio-empty-label">No photo</small>
          )}
        </div>
        <div className="stack grow" style={{ gap: 6, minWidth: 0 }}>
          <div className="row between wrap" style={{ gap: 6 }}>
            <small>
              <b>Main Product Photo</b> (Amazon white background)
            </small>
            <label className="row" style={{ gap: 5, fontSize: 12, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={studioMode}
                onChange={(e) => setStudioMode(e.target.checked)}
              />
              Auto Erase BG &amp; Enhance
            </label>
          </div>
          <div className="row wrap studio-actions-row">
            <button
              type="button"
              className="outline"
              onClick={() => setCameraOn((v) => !v)}
            >
              <Camera size={16} />{" "}
              {cameraOn ? "Stop camera" : "Capture with camera"}
            </button>
            <label
              className="outline"
              style={{
                cursor: "pointer",
                display: "inline-flex",
                alignItems: "center",
              }}
            >
              Upload photo
              <input
                type="file"
                accept="image/*"
                style={{ display: "none" }}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  readImageFile(file, 3000000, notice, (url) => {
                    setCameraOn(false);
                    void applyStudioOrPass(url);
                  });
                  e.target.value = "";
                }}
              />
            </label>
            {rawPhoto ? (
              <>
                <button
                  type="button"
                  className="outline blue-tint"
                  disabled={studioBusy}
                  onClick={() => void applyStudioOrPass(rawPhoto, true, "standard")}
                >
                  <Sparkles size={14} /> {studioBusy ? "Enhancing..." : "Erase BG"}
                </button>
                <button
                  type="button"
                  className="outline blue-tint"
                  disabled={studioBusy}
                  title="AI removes hands/counters and straightens product upright"
                  onClick={() => void applyStudioOrPass(rawPhoto, true, "ai_pro")}
                >
                  <Sparkles size={14} /> AI Studio Pro
                </button>
                {photo !== rawPhoto && (
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      studioSeqRef.current += 1;
                      setStudioBusy(false);
                      onSelect(rawPhoto);
                      setStudioNote("Showing original photo");
                    }}
                  >
                    Use original
                  </button>
                )}
              </>
            ) : (
              product.photo &&
              !removed && (
                <>
                  <button
                    type="button"
                    className="outline blue-tint"
                    disabled={studioBusy}
                    onClick={() => void enhanceExistingSavedPhoto("standard")}
                  >
                    <Sparkles size={14} /> {studioBusy ? "Enhancing..." : "Erase BG & Enhance"}
                  </button>
                  <button
                    type="button"
                    className="outline blue-tint"
                    disabled={studioBusy}
                    onClick={() => void enhanceExistingSavedPhoto("ai_pro")}
                  >
                    <Sparkles size={14} /> AI Studio Pro
                  </button>
                </>
              )
            )}
          </div>
          {studioNote && (
            <small className="studio-status-note">
              <Sparkles size={12} /> {studioNote}
            </small>
          )}
          {(photo || (product.photo && !removed)) && (
            <button
              type="button"
              className="cancel-link"
              onClick={() => {
                studioSeqRef.current += 1;
                setStudioBusy(false);
                setRawPhoto("");
                setStudioNote("");
                onRemove();
              }}
            >
              Remove custom photo
            </button>
          )}
        </div>
      </div>
      {cameraOn && (
        <div className="stack">
          <video autoPlay muted playsInline ref={videoRef} />
          <button type="button" className="primary" onClick={capturePhoto}>
            Snap photo
          </button>
        </div>
      )}
    </div>
  );
}

type PromoKind = "none" | "bogo" | "free_gift" | "bundle_price";

function buildPromoPayload(
  kind: PromoKind,
  buyQtyStr: string,
  getQtyStr: string,
  giftText: string,
  bundlePriceInrStr: string,
  labelStr?: string,
): ProductPromo | undefined {
  const buyQty = Math.max(1, Math.round(Number(buyQtyStr) || 1));
  const label = labelStr?.trim() ? labelStr.trim() : undefined;
  if (kind === "bogo") {
    const getQty = Math.max(1, Math.round(Number(getQtyStr) || 1));
    return { kind: "bogo", buyQty, getQty, ...(label ? { label } : {}) };
  }
  if (kind === "free_gift") {
    const gift = giftText.trim();
    if (!gift) return undefined;
    return { kind: "free_gift", buyQty, giftText: gift, ...(label ? { label } : {}) };
  }
  if (kind === "bundle_price") {
    const minBuy = Math.max(2, buyQty);
    const bp = Math.round((Number(bundlePriceInrStr) || 0) * 100);
    if (!Number.isFinite(bp) || bp <= 0) return undefined;
    return { kind: "bundle_price", buyQty: minBuy, bundlePrice: bp, ...(label ? { label } : {}) };
  }
  return undefined;
}

function buildPackSpecPayload(
  packName: string,
  packsPerCaseStr: string,
  itemsPerPackStr: string,
): ProductPackSpec | undefined {
  const packsPerCase = Math.round(Number(packsPerCaseStr) || 0);
  if (!packsPerCase || packsPerCase <= 0) return undefined;
  const itemsPerPackNum = Math.round(Number(itemsPerPackStr) || 0);
  return {
    packName: packName.trim() || "Case",
    packsPerCase,
    ...(itemsPerPackNum > 1 ? { itemsPerPack: itemsPerPackNum } : {}),
  };
}

function ScanStockModal({
  products,
  onOpenReceipt,
  close,
}: {
  products: Product[];
  onOpenReceipt?: () => void;
  close: () => void;
}) {
  const { act, notice } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const camHandleRef = useRef<HighResCameraHandle | undefined>(undefined);
  const liveAbortRef = useRef<AbortController | undefined>(undefined);
  const liveTriggerRef = useRef<(() => void) | undefined>(undefined);
  const lastSpokenRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const scanningRef = useRef(false);
  const scanSeqRef = useRef(0);
  const sweepAbortRef = useRef(false);
  const sweepFinishEarlyRef = useRef(false);
  const sweepSnapNowRef = useRef<(() => void) | undefined>(undefined);
  const dirtyRef = useRef(false);
  const usedCameraRef = useRef(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [autoLock, setAutoLock] = useState(false);
  const [voiceSpeak, setVoiceSpeak] = useState(false);
  const [liveHit, setLiveHit] = useState<{
    name: string;
    nameTe?: string;
    productType: string;
    unit: string;
    price: number;
    engine: string;
    sceneKind?: string;
    sceneSummary?: string;
    visualTags?: string[];
    suggestedAction?: string;
  }>();
  const [sweepActive, setSweepActive] = useState(false);
  const [extraAngles, setExtraAngles] = useState<string[]>([]);
  const [autoAiScan, setAutoAiScan] = useState(true);
  const [autoDirectSave, setAutoDirectSave] = useState(false);
  const [camRes, setCamRes] = useState("HD");
  const [hasTorch, setHasTorch] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [scanning, setScanning] = useState(false);
  const [autoNote, setAutoNote] = useState("");
  const [preview, setPreview] = useState("");
  const [mainPhoto, setMainPhoto] = useState("");
  const [rawMainPhoto, setRawMainPhoto] = useState("");
  const [studioAuto, setStudioAuto] = useState(true);
  const [studioBusy, setStudioBusy] = useState(false);
  const [studioNote, setStudioNote] = useState("");
  const [from360, setFrom360] = useState(false);
  const [studioPanelOpen, setStudioPanelOpen] = useState(false);
  const [mainCamOn, setMainCamOn] = useState(false);
  const mainVideoRef = useRef<HTMLVideoElement>(null);
  const studioSeqRef = useRef(0);
  const [engine, setEngine] = useState("");
  const [rawText, setRawText] = useState("");
  const [expiryHint, setExpiryHint] = useState("");
  const [camVoiceListening, setCamVoiceListening] = useState(false);
  const camVoiceRef = useRef<any>(null);
  const camVoiceActionsRef = useRef<{
    capture?: () => void;
    sweep?: () => void;
    save?: () => void;
    stopCam?: () => void;
    setMrp?: (v: string) => void;
    setSell?: (v: string) => void;
    setQty?: (v: string) => void;
  }>({});
  const [appendBack, setAppendBack] = useState(false);
  const [matchedId, setMatchedId] = useState<number | undefined>();
  const [addNew, setAddNew] = useState(true);
  const [name, setName] = useState("");
  const [nameTe, setNameTe] = useState("");
  const [productType, setProductType] = useState("");
  const [unit, setUnit] = useState("1 pack");
  const [priceInr, setPriceInr] = useState("");
  const [costInr, setCostInr] = useState("");
  const [mrpInr, setMrpInr] = useState("");
  const [cat, setCat] = useState(0);
  const [barcode, setBarcode] = useState("");
  const [aliases, setAliases] = useState("");
  const [qty, setQty] = useState("1");
  const [promoKind, setPromoKind] = useState<PromoKind>("none");
  const [promoBuyQty, setPromoBuyQty] = useState("1");
  const [promoGetQty, setPromoGetQty] = useState("1");
  const [promoGiftText, setPromoGiftText] = useState("Free small pack");
  const [promoBundlePriceInr, setPromoBundlePriceInr] = useState("");
  const [packEnabled, setPackEnabled] = useState(false);
  const [packName, setPackName] = useState("Case");
  const [packsPerCase, setPacksPerCase] = useState("20");
  const [itemsPerPack, setItemsPerPack] = useState("");
  const [casesToAdd, setCasesToAdd] = useState("");

  const prefsRef = useRef({ autoAiScan, autoLock, voiceSpeak, autoDirectSave, studioAuto });
  prefsRef.current = { autoAiScan, autoLock, voiceSpeak, autoDirectSave, studioAuto };

  useEffect(() => {
    if (!cameraOn) {
      setAutoNote("");
      setLiveHit(undefined);
      liveAbortRef.current?.abort();
      liveAbortRef.current = undefined;
      liveTriggerRef.current = undefined;
      return;
    }
    setMainCamOn(false);
    usedCameraRef.current = true;
    let cancelled = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let lastScannedSample: Uint8ClampedArray | undefined;
    let lastAttemptAt = 0;
    let lastHadProduct = false;
    const canvas = document.createElement("canvas");
    const sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = 24;
    sampleCanvas.height = 24;
    const sampleCtx = sampleCanvas.getContext("2d", {
      willReadFrequently: true,
    });
    const Detector = (window as any).BarcodeDetector;
    const detector = Detector ? new Detector() : undefined;
    const FaceDet = (window as any).FaceDetector;
    const faceDetector = FaceDet ? new FaceDet({ fastMode: true, maxDetectedFaces: 3 }) : undefined;

    function speakVinsa(phrase: string) {
      if (!prefsRef.current.voiceSpeak || !phrase.trim() || !window.speechSynthesis) return;
      const now = Date.now();
      if (
        lastSpokenRef.current.text === phrase &&
        now - lastSpokenRef.current.at < 4800
      ) {
        return;
      }
      lastSpokenRef.current = { text: phrase, at: now };
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(phrase);
        u.rate = 1.05;
        window.speechSynthesis.speak(u);
      } catch {
        // ignore speech synthesis errors
      }
    }

    function frameDelta(video: HTMLVideoElement): { sample?: Uint8ClampedArray; diff: number } {
      if (!sampleCtx) return { diff: 99 };
      sampleCtx.drawImage(video, 0, 0, 24, 24);
      const data = new Uint8ClampedArray(sampleCtx.getImageData(0, 0, 24, 24).data);
      if (!lastScannedSample) return { sample: data, diff: 99 };
      let diff = 0;
      for (let i = 0; i < data.length; i += 4) {
        diff += Math.abs(data[i] - lastScannedSample[i]);
      }
      return { sample: data, diff: diff / (24 * 24) };
    }

    async function grabAndScan(force = false) {
      const video = videoRef.current;
      if (
        cancelled ||
        !video ||
        video.readyState < 2 ||
        !video.videoWidth ||
        (!force && scanningRef.current)
      )
        return;

      let detectedBarcode = "";
      if (detector) {
        try {
          const codes = await detector.detect(video);
          if (codes?.[0]?.rawValue) detectedBarcode = codes[0].rawValue;
        } catch {
          // ignore BarcodeDetector frame errors
        }
      }
      if (detectedBarcode) {
        const localHit = products.find(
          (p) => p.barcode && p.barcode.toLowerCase() === detectedBarcode.toLowerCase(),
        );
        if (localHit) {
          const snap = encodeVideoFrame(video, canvas, 896, 0.86);
          setPreview(snap);
          void processMainPhoto(snap);
          setEngine("Instant Barcode AI Match");
          setRawText(detectedBarcode);
          setMatchedId(localHit.id);
          setAddNew(false);
          setName(localHit.name);
          setProductType(localHit.productType || "");
          setUnit(localHit.unit);
          setPriceInr(String(localHit.price / 100));
          setMrpInr(localHit.mrpPrice ? String(localHit.mrpPrice / 100) : String(localHit.price / 100));
          setCat(localHit.cat);
          setBarcode(detectedBarcode);
          setAliases(localHit.aliases);
          setQty("1");
          setLiveHit({
            name: localHit.name,
            productType: localHit.productType || "",
            unit: localHit.unit,
            price: localHit.price,
            engine: "Instant Barcode",
          });
          setAutoNote("Barcode matched!");
          if (autoLock || force) setCameraOn(false);
          return;
        }
      }

      if (!force && (sweepActive || !prefsRef.current.autoAiScan) && !detectedBarcode) return;
      let faceCount = 0;
      if (faceDetector) {
        try {
          const faces = await faceDetector.detect(video);
          faceCount = Array.isArray(faces) ? faces.length : 0;
        } catch {
          // ignore FaceDetector runtime errors
        }
      }
      const { sample, diff } = frameDelta(video);
      const steadyRetryDue = !lastHadProduct && Date.now() - lastAttemptAt >= 2000;
      if (!force && !detectedBarcode && diff < 2.2 && !steadyRetryDue) {
        return;
      }

      // Compact 512px JPEG (~20 KB) for near-instant real-time Vision AI inference
      const liveFrame = encodeVideoFrame(video, canvas, 512, 0.78);
      setAutoNote("Vinsa AI is analyzing…");
      lastAttemptAt = Date.now();
      const ok = await runScan(
        {
          image: liveFrame,
          barcode: detectedBarcode || undefined,
          fast: true,
        },
        !force,
        faceCount,
        speakVinsa,
      );
      lastHadProduct = ok;
      if (sample && ok) {
        lastScannedSample = sample;
      } else if (sample && !ok) {
        lastScannedSample = sample;
      }
      if (ok && !cancelled && prefsRef.current.autoLock) {
        const hi = encodeVideoFrame(video, canvas, 960, 0.86);
        setPreview(hi);
        void processMainPhoto(hi);
        setCameraOn(false);
      }
    }

    liveTriggerRef.current = () => {
      lastScannedSample = undefined;
      void grabAndScan(true);
    };

    async function start() {
      try {
        const cam = await openHighResCamera({
          deviceId: selectedDeviceId || undefined,
          facingMode: "environment",
        });
        camHandleRef.current = cam;
        stream = cam.stream;
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        setCamRes(cam.resolution);
        setHasTorch(cam.hasTorch);
        setTorchOn(false);
        navigator.mediaDevices
          ?.enumerateDevices?.()
          .then((devs) => {
            if (!cancelled) {
              setVideoDevices(devs.filter((d) => d.kind === "videoinput"));
            }
          })
          .catch(() => {});
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setAutoNote(
          prefsRef.current.autoAiScan
            ? "Real-Time AI Camera active"
            : "Camera ready — tap video or Capture",
        );
        timer = window.setTimeout(async function loop() {
          if (cancelled) return;
          await grabAndScan(false);
          if (!cancelled) timer = window.setTimeout(loop, 280);
        }, 60);
      } catch {
        notice("Camera unavailable — upload a packet photo instead", true);
        setCameraOn(false);
      }
    }
    start();
    return () => {
      cancelled = true;
      camHandleRef.current = undefined;
      liveTriggerRef.current = undefined;
      liveAbortRef.current?.abort();
      setTorchOn(false);
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
      try {
        camVoiceRef.current?.stop?.();
        window.speechSynthesis?.cancel();
      } catch {
        // ignore
      }
      setCamVoiceListening(false);
    };
  }, [cameraOn, selectedDeviceId]);

  useEffect(() => {
    if (!mainCamOn) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    (async () => {
      try {
        const cam = await openHighResCamera({
          deviceId: selectedDeviceId || undefined,
          facingMode: "environment",
        });
        stream = cam.stream;
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (mainVideoRef.current) {
          mainVideoRef.current.srcObject = stream;
          await mainVideoRef.current.play().catch(() => {});
        }
      } catch {
        notice("Camera unavailable — upload a main photo instead", true);
        setMainCamOn(false);
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [mainCamOn, selectedDeviceId]);

  async function processMainPhoto(
    rawUrl: string,
    forceEnhance = false,
    proMode: "standard" | "ai_pro" = "ai_pro",
  ): Promise<string> {
    setRawMainPhoto(rawUrl);
    setMainPhoto(rawUrl);
    setFrom360(false);
    if (!studioAuto && !forceEnhance) {
      setStudioNote("");
      return rawUrl;
    }
    const seq = ++studioSeqRef.current;
    setStudioBusy(true);
    setStudioNote(
      proMode === "ai_pro"
        ? "AI Studio Pro: removing hands, straightening & relighting…"
        : "Erasing background & enhancing cleanly like Amazon…",
    );
    const res = await requestStudioPhoto(rawUrl, proMode);
    if (seq !== studioSeqRef.current) return rawUrl;
    setStudioBusy(false);
    if (res?.image) {
      setMainPhoto(res.image);
      setStudioNote(`${res.engine || "Amazon Studio"} ✓`);
      return res.image;
    }
    setStudioNote("");
    return rawUrl;
  }

  async function snapMainPhoto() {
    const video = mainVideoRef.current;
    if (!video || !(await waitForVideoFrame(video))) {
      notice("Camera frame not ready — tap Snap Main Photo again", true);
      return;
    }
    const canvas = document.createElement("canvas");
    const shot = encodeVideoFrame(video, canvas, 1280, 0.88);
    setMainCamOn(false);
    void processMainPhoto(shot, true);
  }

  async function runScan(
    payload: {
      image?: string;
      images?: string[];
      text?: string;
      barcode?: string;
      fast?: boolean;
    },
    autoMode = false,
    clientFaces = 0,
    onSpeak?: (text: string) => void,
  ): Promise<boolean> {
    if (autoMode && scanningRef.current) return false;
    if (!autoMode) liveAbortRef.current?.abort();
    const seq = ++scanSeqRef.current;
    scanningRef.current = true;
    if (!autoMode) setScanning(true);
    const ac = new AbortController();
    if (autoMode) liveAbortRef.current = ac;
    const timeoutId = window.setTimeout(
      () => ac.abort(),
      autoMode ? 8500 : 14000,
    );
    try {
      const mergedPayload =
        appendBack && rawText
          ? {
              ...payload,
              text: [rawText, payload.text].filter(Boolean).join(" "),
            }
          : payload;
      const r = await fetch("/api/scan-product", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neki": "merchant",
        },
        signal: ac.signal,
        body: JSON.stringify(mergedPayload),
      });
      if (seq !== scanSeqRef.current) return false;
      const d = await r.json();
      if (!r.ok) {
        if (!autoMode) notice(d.message || "Could not scan packet", true);
        return false;
      }
      const detected = Boolean(
        d.name &&
          d.name !== "Scanned Item" &&
          (d.confident || String(d.name).trim().length >= 3),
      );
      if (autoMode && !detected) {
        const vinsaKind =
          d.sceneKind && d.sceneKind !== "blank"
            ? d.sceneKind
            : clientFaces > 0
              ? "person"
              : "blank";
        if (vinsaKind !== "blank") {
          const summaryText =
            vinsaKind === "person" && !d.sceneSummary?.toLowerCase().includes("person")
              ? `Person in view (${clientFaces} face) — hold a grocery item to scan`
              : String(d.sceneSummary || `${vinsaKind} detected`);
          setLiveHit({
            name: "",
            productType: d.productType || (vinsaKind === "person" ? "Person" : "Object"),
            unit: d.unit || "1 pack",
            price: 0,
            engine: String(d.engine || "Vinsa AI").split(" (")[0],
            sceneKind: vinsaKind,
            sceneSummary: summaryText,
            visualTags:
              Array.isArray(d.visualTags) && d.visualTags.length
                ? d.visualTags
                : vinsaKind === "person"
                  ? ["Person"]
                  : [],
            suggestedAction: d.suggestedAction || "show_product",
          });
          setAutoNote(summaryText);
          onSpeak?.(summaryText);
        } else {
          setAutoNote("Vinsa AI scanning — present packet, bottle, receipt, or person");
        }
        return false;
      }
      if (autoMode && detected) {
        const engShort = String(d.engine || "Vinsa AI").split(" (")[0];
        setLiveHit({
          name: d.name,
          nameTe: d.nameTe || "",
          productType: d.productType || "",
          unit: d.unit || "1 pack",
          price: Number(d.price || 0),
          engine: engShort,
          sceneKind: d.sceneKind || "product",
          sceneSummary: d.sceneSummary || `${d.name} · ${d.productType || "Product"}`,
          visualTags: Array.isArray(d.visualTags) ? d.visualTags : undefined,
          suggestedAction: d.suggestedAction || "add_product",
        });
        setAutoNote("Detected! Tap Use & Lock or aim at another item");
        onSpeak?.(
          `Detected ${d.name}, ${d.productType || ""}, ${d.unit || ""}${d.price ? `, ${Math.round(d.price / 100)} rupees` : ""}`,
        );
      }
      if (!autoMode && !detected) {
        notice(
          d.sceneSummary ||
            "Low clarity frame — check/type Product name below or retake photo closer",
          true,
        );
      }
      setAppendBack(false);
      setEngine(d.engine || "");
      setRawText(d.rawText || "");
      setExpiryHint(String(d.expiryDate || ""));
      if (dirtyRef.current) {
        return false;
      }
      setMatchedId(d.matchedProductId);
      setAddNew(d.matchedProductId === undefined);
      setName(d.name || "");
      setNameTe(d.nameTe || "");
      setProductType(d.productType || "");
      setUnit(d.unit || "1 pack");
      const rawMrpVal = d.mrpPrice
        ? Math.max(Number(d.mrpPrice), Number(d.price || 0))
        : Number(d.price || 0);
      const rawSellVal = d.price
        ? Math.min(Number(d.price), rawMrpVal || Number(d.price))
        : rawMrpVal;
      setPriceInr(rawSellVal ? String(rawSellVal / 100) : "");
      setMrpInr(rawMrpVal ? String(rawMrpVal / 100) : "");
      setCat(typeof d.cat === "number" ? d.cat : 0);
      setBarcode(d.barcode || "");
      setAliases(d.aliases || "");
      setQty(String(d.qty || 1));
      if (!autoMode && d.sceneKind === "hand_with_product" && (rawMainPhoto || payload.image || payload.images?.[0])) {
        void processMainPhoto(
          rawMainPhoto || payload.image || payload.images![0],
          true,
          "ai_pro",
        );
      }
      if (d.promoText) {
        const pt = String(d.promoText).toLowerCase();
        const bundleM = pt.match(/buy\s*(\d+)\s*(?:at|for)\s*(?:rs\.?|inr|₹)?\s*(\d+)/);
        if (bundleM) {
          setPromoKind("bundle_price");
          setPromoBuyQty(bundleM[1]);
          setPromoBundlePriceInr(bundleM[2]);
        } else if (/bogo|buy\s*1\s*get\s*1/.test(pt)) {
          setPromoKind("bogo");
          setPromoBuyQty("1");
          setPromoGetQty("1");
        } else if (/free/.test(pt)) {
          setPromoKind("free_gift");
          setPromoBuyQty("1");
          setPromoGiftText(String(d.promoText));
        }
      }
      return detected;
    } catch {
      if (!autoMode && seq === scanSeqRef.current) {
        notice("Failed to analyze packet", true);
      }
      return false;
    } finally {
      if (timeoutId) window.clearTimeout(timeoutId);
      if (liveAbortRef.current === ac) liveAbortRef.current = undefined;
      if (seq === scanSeqRef.current) {
        scanningRef.current = false;
        setScanning(false);
      }
    }
  }

  const autoSaveArmedRef = useRef(false);

  function onFile(file?: File) {
    dirtyRef.current = false;
    autoSaveArmedRef.current = prefsRef.current.autoDirectSave;
    readImageFile(file, 15000000, notice, (dataUrl) => {
      if (appendBack && preview) {
        const nextExtras = [...extraAngles, dataUrl].slice(0, 5);
        setExtraAngles(nextExtras);
        setCameraOn(false);
        void runScan({ images: [preview, ...nextExtras], fast: false });
      } else {
        setPreview(dataUrl);
        setExtraAngles([]);
        setCameraOn(false);
        void processMainPhoto(dataUrl);
        void runScan({ image: dataUrl, fast: false });
      }
    });
  }

  async function captureFrame() {
    dirtyRef.current = false;
    autoSaveArmedRef.current = prefsRef.current.autoDirectSave;
    liveAbortRef.current?.abort();
    const video = videoRef.current;
    if (!video || !(await waitForVideoFrame(video))) {
      notice("Camera frame not ready yet — hold steady and tap again", true);
      return;
    }
    const canvas = document.createElement("canvas");
    const dataUrl = encodeVideoFrame(video, canvas, 1024, 0.88);
    let detectedBarcode = "";
    try {
      const Detector = (window as any).BarcodeDetector;
      if (Detector) {
        const codes = await new Detector().detect(canvas);
        if (codes?.[0]?.rawValue) detectedBarcode = codes[0].rawValue;
      }
    } catch {
      // ignore unsupported BarcodeDetector
    }
    setPreview(dataUrl);
    setExtraAngles([]);
    setCameraOn(false);
    setAutoNote("");
    void processMainPhoto(dataUrl, true);
    await runScan({
      image: dataUrl,
      barcode: detectedBarcode || undefined,
      fast: false,
    });
  }

  async function capture360Sweep() {
    const video = videoRef.current;
    if (!video || !(await waitForVideoFrame(video))) {
      notice("Start camera first before 360° Multi-Side scan", true);
      return;
    }
    dirtyRef.current = false;
    autoSaveArmedRef.current = prefsRef.current.autoDirectSave;
    sweepAbortRef.current = false;
    sweepFinishEarlyRef.current = false;
    setSweepActive(true);
    const canvas = document.createElement("canvas");
    const frames: string[] = [];
    const nextSideCues = [
      "Side 1/4: Front label snapped!",
      "Side 2/4: Turn slowly to Side (ml / g)…",
      "Side 3/4: Turn slowly to Back (MRP & Barcode)…",
      "Side 4/4: Turn to Top / Last side…",
    ];
    for (let i = 0; i < 4; i++) {
      if (sweepAbortRef.current || sweepFinishEarlyRef.current || !videoRef.current) break;
      if (i > 0) {
        if (voiceSpeak && window.speechSynthesis) {
          try {
            window.speechSynthesis.cancel();
            window.speechSynthesis.speak(
              new SpeechSynthesisUtterance(nextSideCues[i]),
            );
          } catch {
            // ignore
          }
        }
        for (let secs = 2; secs >= 1; secs--) {
          if (sweepAbortRef.current || sweepFinishEarlyRef.current) break;
          setAutoNote(`${nextSideCues[i]} (${secs}s — or tap Snap Side Now)`);
          await new Promise<void>((resolve) => {
            const t = window.setTimeout(resolve, 900);
            sweepSnapNowRef.current = () => {
              window.clearTimeout(t);
              resolve();
            };
          });
          sweepSnapNowRef.current = undefined;
          if (sweepAbortRef.current || sweepFinishEarlyRef.current) break;
        }
      }
      if (sweepAbortRef.current || sweepFinishEarlyRef.current || !videoRef.current) break;
      setAutoNote(`Captured Side ${i + 1}/4 ✓`);
      const frameUrl = encodeVideoFrame(video, canvas, 1024, 0.86);
      frames.push(frameUrl);
      setPreview(frames[0]);
      setExtraAngles(frames.slice(1));
    }
    sweepSnapNowRef.current = undefined;
    setSweepActive(false);
    if (sweepAbortRef.current || !frames.length) {
      setAutoNote("");
      autoSaveArmedRef.current = false;
      return;
    }
    setCameraOn(false);
    setAutoNote("");
    // Automatically erase hands & background on crisp Front Frame (frames[0]) into an Amazon studio photo!
    setFrom360(false);
    void processMainPhoto(frames[0], true, "ai_pro");
    await runScan({
      images: frames,
      fast: false,
    });
  }

  const matched =
    matchedId !== undefined
      ? products.find((p) => p.id === matchedId)
      : undefined;

  function saveScanned(keepOpen: boolean) {
    scanSeqRef.current += 1;
    studioSeqRef.current += 1;
    scanningRef.current = false;
    setScanning(false);
    setStudioBusy(false);
    const addQty = Math.max(1, Math.round(Number(qty || 1)));
    const pricePaise = Math.max(1, Math.round(Number(priceInr) * 100));
    const afterSave = () => {
      if (!keepOpen) {
        close();
        return;
      }
      dirtyRef.current = false;
      setPreview("");
      setMainPhoto("");
      setRawMainPhoto("");
      setStudioNote("");
      setFrom360(false);
      setStudioPanelOpen(false);
      setMainCamOn(false);
      setExtraAngles([]);
      setEngine("");
      setRawText("");
      setExpiryHint("");
      setMatchedId(undefined);
      setAddNew(true);
      setName("");
      setNameTe("");
      setProductType("");
      setUnit("1 pack");
      setPriceInr("");
      setCostInr("");
      setMrpInr("");
      setCat(0);
      setBarcode("");
      setAliases("");
      setQty("1");
      setPromoKind("none");
      setPackEnabled(false);
      setCasesToAdd("");
      if (usedCameraRef.current) setCameraOn(true);
    };
    const photoPayload = mainPhoto ? { photo: mainPhoto } : {};
    const costPrice = costInr.trim()
      ? Math.max(0, Math.round(Number(costInr) * 100))
      : undefined;
    const rawMrpPaise = mrpInr.trim()
      ? Math.max(1, Math.round(Number(mrpInr) * 100))
      : undefined;
    const mrpPrice = rawMrpPaise !== undefined ? Math.max(rawMrpPaise, pricePaise) : pricePaise;
    const promo = buildPromoPayload(
      promoKind,
      promoBuyQty,
      promoGetQty,
      promoGiftText,
      promoBundlePriceInr,
    );
    const packSpec = packEnabled
      ? buildPackSpecPayload(packName, packsPerCase, itemsPerPack)
      : undefined;
    if (matched && !addNew) {
      act(
        {
          op: "product",
          previous: matched.stock,
          ...photoPayload,
          product: {
            ...matched,
            stock: matched.stock + addQty,
            price: pricePaise,
            ...(nameTe.trim() ? { nameTe: nameTe.trim() } : {}),
            ...(productType.trim() ? { productType: productType.trim() } : {}),
            ...(costPrice !== undefined ? { costPrice } : {}),
            ...(mrpPrice !== undefined ? { mrpPrice } : {}),
            ...(promo ? { promo } : {}),
            ...(packSpec ? { packSpec } : {}),
            ...(barcode ? { barcode } : {}),
          },
        },
        afterSave,
      );
    } else {
      act(
        {
          op: "product",
          previous: 0,
          ...photoPayload,
          product: {
            id: -1,
            name,
            ...(nameTe.trim() ? { nameTe: nameTe.trim() } : {}),
            ...(productType.trim() ? { productType: productType.trim() } : {}),
            unit,
            price: pricePaise,
            ...(costPrice !== undefined ? { costPrice } : {}),
            ...(mrpPrice !== undefined ? { mrpPrice } : {}),
            ...(promo ? { promo } : {}),
            ...(packSpec ? { packSpec } : {}),
            stock: addQty,
            cat,
            aliases,
            active: true,
            ...(barcode ? { barcode } : {}),
          },
        },
        afterSave,
      );
    }
  }

  useEffect(() => {
    if (!autoSaveArmedRef.current || scanning || studioBusy) return;
    if (name.trim() && Number(priceInr) > 0 && Number(mrpInr || priceInr) >= Number(priceInr)) {
      autoSaveArmedRef.current = false;
      saveScanned(true);
    }
  }, [scanning, studioBusy, name, priceInr, mrpInr, mainPhoto]);

  camVoiceActionsRef.current = {
    capture: () => void captureFrame(),
    sweep: () => void capture360Sweep(),
    save: () => saveScanned(false),
    stopCam: () => setCameraOn(false),
    setMrp: (v: string) => {
      dirtyRef.current = true;
      setMrpInr(v);
    },
    setSell: (v: string) => {
      dirtyRef.current = true;
      setPriceInr(v);
    },
    setQty: (v: string) => {
      dirtyRef.current = true;
      setQty(v);
    },
  };

  async function toggleCamVoice() {
    if (camVoiceListening && camVoiceRef.current) {
      try {
        camVoiceRef.current.stop();
      } catch {}
      setCamVoiceListening(false);
      return;
    }
    const perm = await requestMicPermissionForVoice();
    if (perm === "denied") {
      notice("Microphone blocked — enable mic access in browser settings", true);
      return;
    }
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      notice("Browser speech recognition unavailable here — use buttons below", true);
      return;
    }
    const rec = new SR();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 3;
    camVoiceRef.current = rec;
    setCamVoiceListening(true);
    setAutoNote("🎙️ Listening: say Capture, 360 scan, Save, or MRP / Qty…");
    rec.onresult = (ev: any) => {
      const spoken = Array.from(ev.results || [])
        .map((r: any) => r?.[0]?.transcript || "")
        .join(" ")
        .trim();
      if (!spoken) return;
      const low = spoken.toLowerCase();
      const mrpM = low.match(/\bmrp\s*(?:is|at|₹|rs\.?)?\s*(\d+(?:\.\d+)?)/);
      if (mrpM) camVoiceActionsRef.current.setMrp?.(mrpM[1]);
      const sellM = low.match(/\b(?:sell|selling|price)\s*(?:is|at|₹|rs\.?)?\s*(\d+(?:\.\d+)?)/);
      if (sellM) camVoiceActionsRef.current.setSell?.(sellM[1]);
      const qtyM = low.match(/\b(?:qty|quantity|stock|pcs|packs?|units?)\s*(\d+)/);
      if (qtyM) camVoiceActionsRef.current.setQty?.(qtyM[1]);
      if (/\b(?:360|sweep|rotate|multi)\b/.test(low)) {
        camVoiceActionsRef.current.sweep?.();
      } else if (/\b(?:capture|snap|click|take|photo|lock|scan now)\b/.test(low)) {
        camVoiceActionsRef.current.capture?.();
      } else if (/\b(?:save|submit|done|add to stock)\b/.test(low)) {
        camVoiceActionsRef.current.save?.();
      } else if (/\b(?:stop|close|exit)\b/.test(low)) {
        camVoiceActionsRef.current.stopCam?.();
      } else if (mrpM || sellM || qtyM) {
        notice(`Camera Voice updated from "${spoken}"`);
      }
    };
    rec.onerror = () => setCamVoiceListening(false);
    rec.onend = () => setCamVoiceListening(false);
    rec.start();
  }

  return (
    <Pop title="Scan packet to add stock" close={close}>
      <div className="stack">
        <small>
          Snap or upload a product packet (e.g. Vim soap ₹5, Aashirvaad atta 5
          kg). NeKi reads the packet text and pre-fills your stock entry.
        </small>
        <div className="row">
          <button
            type="button"
            className="outline"
            onClick={() => setCameraOn(!cameraOn)}
          >
            <Camera size={16} /> {cameraOn ? "Stop camera" : "Use live camera"}
          </button>
          <label
            className="outline"
            style={{
              cursor: "pointer",
              display: "inline-flex",
              alignItems: "center",
            }}
          >
            Upload / snap photo
            <input
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: "none" }}
              onChange={(e) => onFile(e.target.files?.[0])}
            />
          </label>
        </div>
        {cameraOn && (
          <div className="stack">
            <div className="ai-cam-frame">
              <video
                autoPlay
                muted
                playsInline
                ref={videoRef}
                title="Tap viewfinder to re-scan immediately"
                onClick={() => liveTriggerRef.current?.()}
              />
              <div className="ai-cam-hud row between">
                <span className="ai-cam-pill">
                  <Sparkles size={12} /> Vinsa AI Camera · {camRes}
                </span>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className={"ai-cam-icon" + (camVoiceListening ? " active" : "")}
                    title="Camera Voice Commands (say Capture, 360 scan, Save, or MRP / Qty)"
                    aria-label="Camera Voice Commands"
                    onClick={() => void toggleCamVoice()}
                  >
                    <Mic size={14} />
                  </button>
                  <button
                    type="button"
                    className={"ai-cam-icon" + (voiceSpeak ? " active" : "")}
                    title={voiceSpeak ? "Mute Vinsa voice" : "Enable Vinsa voice announcements"}
                    aria-label={voiceSpeak ? "Mute Vinsa voice" : "Enable Vinsa voice"}
                    onClick={() => setVoiceSpeak((v) => !v)}
                  >
                    {voiceSpeak ? <Volume2 size={14} /> : <VolumeX size={14} />}
                  </button>
                  {hasTorch && (
                    <button
                      type="button"
                      className="ai-cam-icon"
                      title={torchOn ? "Turn flash off" : "Turn flash on"}
                      aria-label={torchOn ? "Turn flash off" : "Turn flash on"}
                      onClick={async () => {
                        const next = !torchOn;
                        if (await camHandleRef.current?.setTorch(next)) {
                          setTorchOn(next);
                        }
                      }}
                    >
                      <Zap size={14} />
                    </button>
                  )}
                  {videoDevices.length > 1 && (
                    <button
                      type="button"
                      className="ai-cam-icon"
                      title="Switch camera lens"
                      aria-label="Switch camera lens"
                      onClick={() => {
                        const idx = videoDevices.findIndex(
                          (d) => d.deviceId === selectedDeviceId,
                        );
                        const next =
                          videoDevices[(idx + 1) % videoDevices.length];
                        if (next?.deviceId) setSelectedDeviceId(next.deviceId);
                      }}
                    >
                      <SwitchCamera size={14} />
                    </button>
                  )}
                </div>
              </div>
              <div className="ai-cam-reticle" aria-hidden="true">
                {autoAiScan && <div className="vinsa-scanline" />}
              </div>
              {liveHit && (
                <div
                  className={
                    "ai-cam-live-card row between wrap kind-" +
                    (liveHit.sceneKind || "product")
                  }
                >
                  <div className="stack-tight grow" style={{ minWidth: 0 }}>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <span
                        className={
                          "vinsa-badge kind-" + (liveHit.sceneKind || "product")
                        }
                      >
                        {liveHit.sceneKind === "person"
                          ? "PERSON"
                          : liveHit.sceneKind === "receipt"
                            ? "RECEIPT"
                            : liveHit.sceneKind === "hand_with_product"
                              ? "HOLDING PRODUCT"
                              : liveHit.sceneKind === "loose_grocery"
                                ? "LOOSE GROCERY"
                                : liveHit.sceneKind === "object" || liveHit.sceneKind === "shelf"
                                  ? "OBJECT"
                                  : "PRODUCT"}
                      </span>
                      <b style={{ fontSize: 13 }}>
                        {liveHit.name || liveHit.sceneSummary || liveHit.productType}
                      </b>
                    </div>
                    <small style={{ color: "#e2e8f0" }}>
                      {liveHit.name
                        ? `${liveHit.nameTe ? `${liveHit.nameTe} · ` : ""}${liveHit.productType} · ${liveHit.unit}${liveHit.price > 0 ? ` · ${money(liveHit.price)}` : ""} · ${liveHit.engine}`
                        : liveHit.engine}
                    </small>
                    {liveHit.visualTags && liveHit.visualTags.length > 0 && (
                      <div className="row wrap" style={{ gap: 4, marginTop: 2 }}>
                        {liveHit.visualTags.slice(0, 4).map((t) => (
                          <span key={t} className="vinsa-tag">
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                  {liveHit.name ? (
                    <button
                      type="button"
                      className="primary"
                      style={{ minHeight: 32, padding: "4px 10px", fontSize: 12 }}
                      onClick={captureFrame}
                    >
                      Use &amp; Lock ✓
                    </button>
                  ) : liveHit.suggestedAction === "scan_receipt" && onOpenReceipt ? (
                    <button
                      type="button"
                      className="outline"
                      style={{
                        minHeight: 32,
                        padding: "4px 10px",
                        fontSize: 12,
                        background: "#fef3c7",
                        color: "#92400e",
                      }}
                      onClick={() => {
                        setCameraOn(false);
                        close();
                        onOpenReceipt();
                      }}
                    >
                      Open Dealer Receipt →
                    </button>
                  ) : null}
                </div>
              )}
            </div>
            <div className="row between wrap ai-cam-controls">
              <div className="row wrap" style={{ gap: 10 }}>
                <label className="row" style={{ gap: 5, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={autoAiScan}
                    onChange={(e) => setAutoAiScan(e.target.checked)}
                  />
                  <span>Live AI</span>
                </label>
                <label className="row" style={{ gap: 5, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={autoLock}
                    onChange={(e) => setAutoLock(e.target.checked)}
                  />
                  <span>Auto-lock</span>
                </label>
                <label className="row" style={{ gap: 5, fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={autoDirectSave}
                    onChange={(e) => setAutoDirectSave(e.target.checked)}
                  />
                  <span>⚡ Auto-save to stock</span>
                </label>
              </div>
              {autoNote && <small className="grow">{autoNote}</small>}
            </div>
            {sweepActive ? (
              <div className="row wrap" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="primary grow"
                  onClick={() => sweepSnapNowRef.current?.()}
                >
                  Snap Side Now
                </button>
                <button
                  type="button"
                  className="outline blue-tint"
                  onClick={() => {
                    sweepFinishEarlyRef.current = true;
                    sweepSnapNowRef.current?.();
                  }}
                >
                  Done → Analyze ({1 + extraAngles.length})
                </button>
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    sweepAbortRef.current = true;
                    sweepSnapNowRef.current?.();
                  }}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <div className="row" style={{ gap: 8 }}>
                <button
                  type="button"
                  className="primary grow"
                  onClick={captureFrame}
                >
                  <Camera size={16} /> Capture manually now
                </button>
                <button
                  type="button"
                  className="outline blue-tint"
                  title="Guided 360° slow rotation scan (2.2s per side)"
                  onClick={() => void capture360Sweep()}
                >
                  <Sparkles size={15} /> 360° Multi-Side
                </button>
              </div>
            )}
          </div>
        )}
        {preview && (
          <div className="stack" style={{ gap: 6 }}>
            <div className="row between wrap" style={{ gap: 6 }}>
              <small>
                <b>Scanned AI Reference</b> ({1 + extraAngles.length} frame{extraAngles.length ? "s" : ""})
              </small>
              <label
                className="outline blue-tint"
                style={{
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  minHeight: 30,
                  padding: "0 10px",
                  fontSize: 12,
                }}
              >
                + Add Side / Back Photo ({1 + extraAngles.length}/6)
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  onChange={(e) => {
                    setAppendBack(true);
                    onFile(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            <div className="row wrap" style={{ gap: 8 }}>
              {[preview, ...extraAngles].map((angUrl, idx) => (
                <button
                  key={idx}
                  type="button"
                  className={
                    "scan-angle-thumb" + (rawMainPhoto === angUrl ? " active" : "")
                  }
                  title="Tap to erase background & set as Amazon Main Photo"
                  onClick={() => void processMainPhoto(angUrl, true, "ai_pro")}
                >
                  <img
                    src={angUrl}
                    alt={idx === 0 ? "Scanned packet" : `Side ${idx + 1}`}
                  />
                  <span>{idx === 0 ? "Front · Use Main" : `Side ${idx + 1} · Use Main`}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {!preview && !from360 && !mainPhoto && !studioPanelOpen ? (
          <button
            type="button"
            className="outline blue-tint"
            onClick={() => setStudioPanelOpen(true)}
          >
            <Sparkles size={14} /> Main Product Photo (Upload / Erase BG)
          </button>
        ) : (
        <div className="stack studio-photo-box">
          <div className="row between wrap" style={{ gap: 6 }}>
            <small>
              <b>Main Storefront Product Photo</b> (Amazon white background)
            </small>
            <label className="row" style={{ gap: 5, fontSize: 12, fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={studioAuto}
                onChange={(e) => setStudioAuto(e.target.checked)}
              />
              Auto Erase BG &amp; Enhance
            </label>
          </div>
          {from360 && !mainPhoto && (
            <small className="auth-warn-note">
              360° frames used for AI label reading only. Upload or snap 1 clean Main Photo below (background will be erased like Amazon).
            </small>
          )}
          <div className="row wrap" style={{ alignItems: "center", gap: 10 }}>
            <div className="studio-preview-frame">
              {mainPhoto ? (
                <img
                  src={mainPhoto}
                  alt="Main product studio preview"
                  className="photo studio-preview-img"
                />
              ) : (
                <small className="studio-empty-label">No photo</small>
              )}
            </div>
            <div className="stack grow" style={{ gap: 6, minWidth: 0 }}>
              <div className="row wrap studio-actions-row">
                <label
                  className="outline blue-tint"
                  style={{
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    minHeight: 34,
                    padding: "0 10px",
                    fontSize: 12.5,
                  }}
                >
                  Upload Main Photo
                  <input
                    type="file"
                    accept="image/*"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      readImageFile(file, 15000000, notice, (url) => {
                        setMainCamOn(false);
                        void processMainPhoto(url);
                      });
                      e.target.value = "";
                    }}
                  />
                </label>
                <button
                  type="button"
                  className="outline"
                  onClick={() => {
                    setCameraOn(false);
                    setMainCamOn((v) => !v);
                  }}
                >
                  <Camera size={14} /> {mainCamOn ? "Stop photo cam" : "Snap Main Photo"}
                </button>
                {preview && !mainPhoto && (
                  <button
                    type="button"
                    className="outline blue-tint"
                    disabled={studioBusy}
                    onClick={() => void processMainPhoto(preview, true)}
                  >
                    <Sparkles size={14} /> Use Scan + Erase BG
                  </button>
                )}
                {mainPhoto && (
                  <>
                    <button
                      type="button"
                      className="outline blue-tint"
                      disabled={studioBusy}
                      onClick={() =>
                        void processMainPhoto(rawMainPhoto || mainPhoto, true, "standard")
                      }
                    >
                      <Sparkles size={14} /> {studioBusy ? "Enhancing..." : "Re-Enhance"}
                    </button>
                    <button
                      type="button"
                      className="outline blue-tint"
                      disabled={studioBusy}
                      title="AI removes hands & relights product straight like Amazon"
                      onClick={() =>
                        void processMainPhoto(rawMainPhoto || mainPhoto, true, "ai_pro")
                      }
                    >
                      <Sparkles size={14} /> AI Studio Pro
                    </button>
                    <button
                      type="button"
                      className="cancel-link"
                      onClick={() => {
                        studioSeqRef.current += 1;
                        setStudioBusy(false);
                        setMainPhoto("");
                        setRawMainPhoto("");
                        setStudioNote("");
                      }}
                    >
                      Remove photo
                    </button>
                  </>
                )}
              </div>
              {studioNote && (
                <small className="studio-status-note">
                  <Sparkles size={12} /> {studioNote}
                </small>
              )}
            </div>
          </div>
          {mainCamOn && (
            <div className="stack" style={{ gap: 6 }}>
              <video autoPlay muted playsInline ref={mainVideoRef} />
              <button type="button" className="primary" onClick={() => void snapMainPhoto()}>
                <Sparkles size={15} /> Snap Clean Main Photo &amp; Erase BG
              </button>
            </div>
          )}
        </div>
        )}
        {scanning && <aside>Vinsa AI is analyzing product shape, label &amp; net weight…</aside>}
        {engine && (
          <aside className="stack" style={{ gap: 8 }}>
            <div className="row between wrap" style={{ gap: 8 }}>
              <b>{engine}</b>
              {name.trim() && Number(priceInr) > 0 && (
                <button
                  type="button"
                  className="primary"
                  disabled={scanning || studioBusy}
                  style={{ minHeight: 34, padding: "4px 12px", fontSize: 12.5 }}
                  onClick={() => saveScanned(false)}
                >
                  ⚡ Save Directly to Stock (+{qty || 1})
                </button>
              )}
            </div>
            {name.trim() && (
              <div className="row wrap" style={{ gap: 6 }}>
                <span className="inv-badge blue-tint">{name}</span>
                {nameTe && <span className="inv-badge">{nameTe}</span>}
                {unit && <span className="inv-badge">{unit}</span>}
                {(mrpInr || priceInr) && (
                  <span className="inv-badge">
                    MRP ₹{Math.max(Number(mrpInr || 0), Number(priceInr || 0))} · Sell ₹{priceInr || mrpInr}
                  </span>
                )}
                {expiryHint && (
                  <span className="inv-badge">Exp {expiryHint}</span>
                )}
              </div>
            )}
            {rawText && <small>Detected / Visual note: {rawText}</small>}
          </aside>
        )}
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            saveScanned(false);
          }}
        >
          {matched && (
            <div
              className="order-filters"
              role="group"
              aria-label="Stock action"
            >
              <button
                type="button"
                aria-pressed={!addNew}
                onClick={() => {
                  setAddNew(false);
                  setName(matched.name);
                  setUnit(matched.unit);
                }}
              >
                Restock {matched.name}
              </button>
              <button
                type="button"
                aria-pressed={addNew}
                onClick={() => setAddNew(true)}
              >
                Add as new product
              </button>
            </div>
          )}
          <label>
            Product name
            <input
              required
              value={name}
              readOnly={Boolean(matched && !addNew)}
              placeholder="e.g. Vim soap"
              onChange={(e) => {
                dirtyRef.current = true;
                setName(e.target.value);
              }}
            />
          </label>
          <label>
            Telugu name (తెలుగు - auto AI)
            <input
              value={nameTe}
              readOnly={Boolean(matched && !addNew)}
              placeholder="Auto-filled by AI or type Telugu"
              onChange={(e) => {
                dirtyRef.current = true;
                setNameTe(e.target.value);
              }}
            />
          </label>
          <div className="row">
            <label className="grow">
              Unit (use kg for loose)
              <input
                required
                value={unit}
                readOnly={Boolean(matched && !addNew)}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setUnit(e.target.value);
                }}
              />
            </label>
            <label className="grow">
              Price in ₹
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                placeholder="Enter Sell / MRP ₹"
                value={priceInr}
                onChange={(e) => {
                  dirtyRef.current = true;
                  setPriceInr(e.target.value);
                }}
              />
            </label>
          </div>
          <div className="row">
            <label className="grow">
              Buy cost ₹ (optional)
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="e.g. 6.20"
                value={costInr}
                onChange={(e) => setCostInr(e.target.value)}
              />
            </label>
            <label className="grow">
              Packet MRP ₹ (optional)
              <input
                type="number"
                min="0.01"
                step="0.01"
                placeholder="e.g. 10"
                value={mrpInr}
                onChange={(e) => setMrpInr(e.target.value)}
              />
            </label>
            <label className="grow">
              Product type (AI detected)
              <input
                placeholder="e.g. Bath Soap, Dishwash Liquid"
                value={productType}
                onChange={(e) => setProductType(e.target.value)}
              />
            </label>
          </div>
          <div className="row">
            <label className="grow">
              Category
              <select
                value={cat}
                disabled={Boolean(matched && !addNew)}
                onChange={(e) => setCat(Number(e.target.value))}
              >
                {cats.map((c, i) => (
                  <option key={c} value={i}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              {matched && !addNew ? "Add stock qty" : "Opening stock qty"}
              <input
                required
                type="number"
                min="1"
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
          </div>
          <details className="pack-calc-box">
            <summary>
              Wholesale Cases / Sheets &amp; Offers (optional)
              {promoKind !== "none" && " · Offer active"}
              {packEnabled && " · Case pack"}
            </summary>
            <div className="stack" style={{ marginTop: 8 }}>
              <label className="row">
                <input
                  type="checkbox"
                  checked={packEnabled}
                  onChange={(e) => setPackEnabled(e.target.checked)}
                />
                <span>Configure wholesale Case / Sheet (e.g. 1 Case = 20 pcs, 4 sheets × 10)</span>
              </label>
              {packEnabled && (
                <div className="rate-inputs-grid">
                  <label>
                    Pack label
                    <input
                      value={packName}
                      placeholder="Case / Carton / Box"
                      onChange={(e) => setPackName(e.target.value)}
                    />
                  </label>
                  <label>
                    Sheets or pcs/case
                    <input
                      type="number"
                      min="1"
                      value={packsPerCase}
                      onChange={(e) => setPacksPerCase(e.target.value)}
                    />
                  </label>
                  <label>
                    Pcs per sheet (optional)
                    <input
                      type="number"
                      min="2"
                      placeholder="e.g. 10"
                      value={itemsPerPack}
                      onChange={(e) => setItemsPerPack(e.target.value)}
                    />
                  </label>
                  <label>
                    Add cases now
                    <input
                      type="number"
                      min="1"
                      placeholder="e.g. 2"
                      value={casesToAdd}
                      onChange={(e) => {
                        const v = e.target.value;
                        setCasesToAdd(v);
                        const perCase =
                          Math.max(1, Number(packsPerCase) || 1) *
                          Math.max(1, Number(itemsPerPack) || 1);
                        const n = Math.max(0, Number(v) || 0);
                        if (n > 0) setQty(String(Math.round(n * perCase)));
                      }}
                    />
                  </label>
                </div>
              )}
              <label>
                Offer / Combo preset
                <select
                  value={promoKind}
                  onChange={(e) => setPromoKind(e.target.value as PromoKind)}
                >
                  <option value="none">No offer (regular unit price)</option>
                  <option value="bogo">Buy N Get M Free (e.g. Buy 1 Get 1)</option>
                  <option value="free_gift">Free Gift on Purchase (e.g. + Free small pack)</option>
                  <option value="bundle_price">Bundle Deal (e.g. Buy 2 at ₹150 only)</option>
                </select>
              </label>
              {promoKind === "bogo" && (
                <div className="row">
                  <label className="grow">
                    Buy qty
                    <input type="number" min="1" value={promoBuyQty} onChange={(e) => setPromoBuyQty(e.target.value)} />
                  </label>
                  <label className="grow">
                    Free qty
                    <input type="number" min="1" value={promoGetQty} onChange={(e) => setPromoGetQty(e.target.value)} />
                  </label>
                </div>
              )}
              {promoKind === "free_gift" && (
                <div className="row">
                  <label style={{ width: 90 }}>
                    Buy qty
                    <input type="number" min="1" value={promoBuyQty} onChange={(e) => setPromoBuyQty(e.target.value)} />
                  </label>
                  <label className="grow">
                    Free gift item
                    <input value={promoGiftText} placeholder="Free small pack" onChange={(e) => setPromoGiftText(e.target.value)} />
                  </label>
                </div>
              )}
              {promoKind === "bundle_price" && (
                <div className="row">
                  <label className="grow">
                    Buy qty (min 2)
                    <input type="number" min="2" value={promoBuyQty} onChange={(e) => setPromoBuyQty(Math.max(2, Number(e.target.value) || 2).toString())} />
                  </label>
                  <label className="grow">
                    Bundle total ₹
                    <input type="number" min="1" step="0.01" placeholder="150" value={promoBundlePriceInr} onChange={(e) => setPromoBundlePriceInr(e.target.value)} />
                  </label>
                </div>
              )}
            </div>
          </details>
          <div className="row">
            <label className="grow">
              Barcode (optional)
              <input
                value={barcode}
                onChange={(e) => setBarcode(e.target.value)}
              />
            </label>
            <label className="grow">
              Aliases
              <input
                value={aliases}
                onChange={(e) => setAliases(e.target.value)}
              />
            </label>
          </div>
          <div className="row">
            <button
              className="primary grow"
              disabled={!name || !priceInr}
            >
              {matched && !addNew ? "Add to existing stock" : "Add to stock"}
            </button>
            <button
              type="button"
              className="outline"
              disabled={!name || !priceInr}
              onClick={() => saveScanned(true)}
            >
              Add &amp; scan next
            </button>
          </div>
        </form>
      </div>
    </Pop>
  );
}

function BatchModal({
  products,
  batches,
  initialDraft,
  close,
}: {
  products: Product[];
  batches: InventoryBatch[];
  initialDraft?: { productId: number; qty: number; costPrice?: number };
  close: () => void;
}) {
  const { act, notice } = useApp();
  const [productId, setProductId] = useState(
    String(initialDraft?.productId ?? products[0]?.id ?? 0),
  );
  const [batchCostInr, setBatchCostInr] = useState(
    initialDraft?.costPrice !== undefined
      ? String(initialDraft.costPrice / 100)
      : "",
  );
  const [batchQty, setBatchQty] = useState(
    initialDraft?.qty ? String(initialDraft.qty) : "",
  );
  const [newBatchMrpInr, setNewBatchMrpInr] = useState("");
  const [packCases, setPackCases] = useState("");
  const [packPerCase, setPackPerCase] = useState("20");
  const [packSheetSize, setPackSheetSize] = useState("");
  const [packTotalCostInr, setPackTotalCostInr] = useState("");
  const activeProducts = products.filter((p) => p.active);
  const selectableProducts = activeProducts.length ? activeProducts : products;
  const selected = products.find((p) => String(p.id) === productId);
  const hasRule = Boolean(
    selected?.pricingRule && selected.pricingRule.mode !== "manual",
  );
  const [autoReprice, setAutoReprice] = useState(true);
  const nextMrpPaise = newBatchMrpInr.trim()
    ? Math.round(Number(newBatchMrpInr) * 100)
    : undefined;
  const mrpChanged = Boolean(
    selected &&
      nextMrpPaise &&
      Number.isFinite(nextMrpPaise) &&
      nextMrpPaise > 0 &&
      nextMrpPaise !== selected.mrpPrice,
  );
  const effectiveMrpForCalc = mrpChanged ? nextMrpPaise : selected?.mrpPrice;
  const currentWac = selected
    ? computeBatchWac(selected.id, batches)
    : { batchQty: 0 };
  const costNum = Number(batchCostInr) || 0;
  const qtyNum = Number(batchQty) || 0;
  const projectedWac =
    costNum > 0 && qtyNum > 0 && currentWac.batchQty > 0 && currentWac.wacCost
      ? Math.round(
          (currentWac.batchQty * currentWac.wacCost + qtyNum * costNum * 100) /
            (currentWac.batchQty + qtyNum),
        )
      : costNum > 0
        ? Math.round(costNum * 100)
        : undefined;
  const previewPrice =
    selected && hasRule && autoReprice && costNum > 0
      ? computeDynamicPrice({
          costPrice:
            selected.pricingRule?.costBasis === "wac" && projectedWac && !mrpChanged
              ? projectedWac
              : Math.round(costNum * 100),
          currentPrice: selected.price,
          mrpPrice: effectiveMrpForCalc,
          looseKg: loose(selected),
          rule: selected.pricingRule!,
        })
      : undefined;

  return (
    <Pop title="Record supplier batch" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const costPaise = Math.round(Number(f.get("costPrice")) * 100);
          const qtyVal = Number(f.get("qty"));
          const batchCode = String(f.get("batchCode") || "").trim();
          const supplier = String(f.get("supplier") || "").trim();
          const expiryDate = String(f.get("expiryDate") || "").trim();

          if (mrpChanged && selected && nextMrpPaise) {
            const candidateSell =
              previewPrice?.finalPrice ?? Math.min(selected.price, nextMrpPaise);
            act(
              {
                op: "launch_mrp_variant",
                oldProductId: selected.id,
                mrpPrice: nextMrpPaise,
                price: Math.min(candidateSell, nextMrpPaise),
                costPrice: costPaise,
                stock: qtyVal,
                batchQty: qtyVal,
                batchCode,
                supplier,
                expiryDate,
                deactivateOld: true,
              },
              () => {
                notice(
                  `Retired ${selected.name} (old MRP) & launched active ${money(nextMrpPaise)} MRP batch (+${qtyVal})`,
                );
                close();
              },
            );
            return;
          }

          act(
            {
              op: "add_batch",
              productId: Number(productId),
              batchCode,
              supplier,
              costPrice: costPaise,
              qty: qtyVal,
              expiryDate,
              autoReprice: Boolean(hasRule && autoReprice),
            },
            () => close(),
          );
        }}
      >
        <label>
          Product
          <select
            value={productId}
            onChange={(e) => {
              const pid = e.target.value;
              setProductId(pid);
              setNewBatchMrpInr("");
              const nextProd = products.find((p) => String(p.id) === pid);
              if (nextProd?.packSpec) {
                setPackPerCase(String(nextProd.packSpec.packsPerCase));
                setPackSheetSize(
                  nextProd.packSpec.itemsPerPack
                    ? String(nextProd.packSpec.itemsPerPack)
                    : "",
                );
              }
            }}
          >
            {selectableProducts.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.unit}){p.mrpPrice ? ` · MRP ${money(p.mrpPrice)}` : ""}
              </option>
            ))}
          </select>
        </label>
        <details className="pack-calc-box">
          <summary>
            Wholesale Case / Sheet Calculator
            {selected?.packSpec ? ` · ${formatPackSpecLabel(selected.packSpec)}` : ""}
          </summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <small>
              Convert bulk cartons or sheets (e.g. 1 Case × 20 pcs = 20, or 4 sheets × 10 pouches = 40) into retail stock &amp; per-piece cost.
            </small>
            <div className="rate-inputs-grid">
              <label>
                Cases / Sheets arrived
                <input
                  type="number"
                  min="1"
                  placeholder="e.g. 1 or 4"
                  value={packCases}
                  onChange={(e) => {
                    const c = e.target.value;
                    setPackCases(c);
                    const total =
                      (Number(c) || 0) *
                      Math.max(1, Number(packPerCase) || 1) *
                      Math.max(1, Number(packSheetSize) || 1);
                    if (total > 0) {
                      setBatchQty(String(Math.round(total)));
                      if (Number(packTotalCostInr) > 0) {
                        setBatchCostInr((Number(packTotalCostInr) / total).toFixed(2));
                      }
                    }
                  }}
                />
              </label>
              <label>
                Packs per case / sheet
                <input
                  type="number"
                  min="1"
                  value={packPerCase}
                  onChange={(e) => {
                    const ppc = e.target.value;
                    setPackPerCase(ppc);
                    const total =
                      (Number(packCases) || 0) *
                      Math.max(1, Number(ppc) || 1) *
                      Math.max(1, Number(packSheetSize) || 1);
                    if (total > 0) {
                      setBatchQty(String(Math.round(total)));
                      if (Number(packTotalCostInr) > 0) {
                        setBatchCostInr((Number(packTotalCostInr) / total).toFixed(2));
                      }
                    }
                  }}
                />
              </label>
              <label>
                Pouches per sheet (opt)
                <input
                  type="number"
                  min="2"
                  placeholder="e.g. 10"
                  value={packSheetSize}
                  onChange={(e) => {
                    const ss = e.target.value;
                    setPackSheetSize(ss);
                    const total =
                      (Number(packCases) || 0) *
                      Math.max(1, Number(packPerCase) || 1) *
                      Math.max(1, Number(ss) || 1);
                    if (total > 0) {
                      setBatchQty(String(Math.round(total)));
                      if (Number(packTotalCostInr) > 0) {
                        setBatchCostInr((Number(packTotalCostInr) / total).toFixed(2));
                      }
                    }
                  }}
                />
              </label>
              <label>
                Total bill cost ₹ (opt)
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Auto splits / unit"
                  value={packTotalCostInr}
                  onChange={(e) => {
                    const tc = e.target.value;
                    setPackTotalCostInr(tc);
                    const qv = Number(batchQty) || 0;
                    if (qv > 0 && Number(tc) > 0) {
                      setBatchCostInr((Number(tc) / qv).toFixed(2));
                    }
                  }}
                />
              </label>
            </div>
          </div>
        </details>
        <label>
          Batch code
          <input name="batchCode" required placeholder="B-2026-12" />
        </label>
        <label>
          Supplier
          <input name="supplier" required placeholder="Sri Lakshmi Traders" />
        </label>
        <div className="row">
          <label className="grow">
            Cost price (₹ / unit)
            <input
              name="costPrice"
              type="number"
              min="0.01"
              step="0.01"
              required
              value={batchCostInr}
              onChange={(e) => setBatchCostInr(e.target.value)}
            />
          </label>
          <label className="grow">
            Quantity (g for kg)
            <input
              name="qty"
              type="number"
              min="1"
              required
              value={batchQty}
              onChange={(e) => setBatchQty(e.target.value)}
            />
          </label>
        </div>
        <div className="row wrap" style={{ alignItems: "flex-end" }}>
          <label className="grow">
            Expiry date
            <input name="expiryDate" type="date" required />
          </label>
          <label className="grow">
            New MRP (₹, optional)
            <input
              type="number"
              min="0.01"
              step="0.01"
              placeholder={
                selected?.mrpPrice
                  ? `Fixed ₹${selected.mrpPrice / 100}`
                  : "Optional"
              }
              value={newBatchMrpInr}
              onChange={(e) => setNewBatchMrpInr(e.target.value)}
            />
          </label>
        </div>
        {mrpChanged && selected && nextMrpPaise && (
          <div className="mrp-copilot-box">
            <small>
              <b>MRP Changed ({selected.mrpPrice ? `${money(selected.mrpPrice)} → ` : ""}{money(nextMrpPaise)}):</b>{" "}
              Old {selected.mrpPrice ? money(selected.mrpPrice) : ""} SKU will move to{" "}
              <b>Inactive</b> (hidden from customers, visible in Merchant Inventory) and a new active{" "}
              <b>{money(nextMrpPaise)}</b> MRP SKU + batch will launch automatically.
            </small>
          </div>
        )}
        {selected && (
          <aside className="stack rate-sim-box">
            <small>
              Current sell: <b>{money(selected.price)}</b>
              {currentWac.wacCost !== undefined
                ? ` · Open batch WAC: ${money(currentWac.wacCost)}`
                : ""}
              {projectedWac !== undefined && currentWac.batchQty > 0
                ? ` → New WAC: ${money(projectedWac)}`
                : ""}
            </small>
            {hasRule ? (
              <>
                <label className="row">
                  <input
                    type="checkbox"
                    checked={autoReprice}
                    onChange={(e) => setAutoReprice(e.target.checked)}
                  />
                  <span>
                    Auto-update selling price ({formatPricingRule(selected.pricingRule)})
                  </span>
                </label>
                {previewPrice && (
                  <small>
                    Projected sell: <b>{money(previewPrice.finalPrice)}</b>
                    {previewPrice.heldByFloor
                      ? ` (Sticky hold — extra ${money(previewPrice.profitPaise)} profit)`
                      : ` · Profit ${money(previewPrice.profitPaise)} (${previewPrice.markupPct?.toFixed(1)}% markup)`}
                    {previewPrice.clampedByMrp ? " · Capped at MRP" : ""}
                  </small>
                )}
              </>
            ) : (
              <small>
                Tip: Set a % Markup or Margin rule in Edit Product to auto-price new batches.
              </small>
            )}
          </aside>
        )}
        <button className="primary">Save batch &amp; add stock</button>
      </form>
    </Pop>
  );
}

type DeskRowDraft = {
  costInr: string;
  priceInr: string;
  mrpInr: string;
  rule?: PricingRule;
  reason?: string;
};

type CopilotProposal = {
  productId: number;
  productName: string;
  unit: string;
  currentStock?: number;
  currentCost?: number;
  proposedCost: number;
  wacCost?: number;
  currentPrice: number;
  proposedPrice: number;
  competitivePrice: number;
  currentMrp?: number;
  mrpPrice?: number;
  mrpChanged?: boolean;
  mrpChangeDirection?: "increase" | "decrease";
  parsedQty?: number;
  profitPaise: number;
  markupPct?: number;
  marginPct?: number;
  heldByFloor: boolean;
  mrpSqueezed: boolean;
  belowCost: boolean;
  strategyLabel: string;
  reason: string;
};

function DailyRateDeskModal({
  products,
  batches,
  initialTab = "sheet",
  close,
}: {
  products: Product[];
  batches: InventoryBatch[];
  initialTab?: "sheet" | "copilot";
  close: () => void;
}) {
  const { state: s, act, notice } = useApp();
  const [deskTab, setDeskTab] = useState<"sheet" | "copilot">(initialTab);
  const [catFilter, setCatFilter] = useState<number>(-1);
  const [search, setSearch] = useState("");
  const [bulkMode, setBulkMode] = useState<PricingMode>("markup_pct");
  const [bulkTarget, setBulkTarget] = useState("5");
  const [bulkHold, setBulkHold] = useState(true);
  const [bulkRounding, setBulkRounding] = useState<PricingRounding>("nearest_1");
  const [drafts, setDrafts] = useState<Record<number, DeskRowDraft>>(() =>
    Object.fromEntries(
      products.map((p) => [
        p.id,
        {
          costInr: p.costPrice !== undefined ? String(p.costPrice / 100) : "",
          priceInr: String(p.price / 100),
          mrpInr: p.mrpPrice !== undefined ? String(p.mrpPrice / 100) : "",
          rule: p.pricingRule,
        },
      ]),
    ),
  );

  // AI Rate Copilot state
  const [dealerMsg, setDealerMsg] = useState("");
  const [billScanBusy, setBillScanBusy] = useState(false);
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [copilotData, setCopilotData] = useState<{
    engine: string;
    summary: string;
    proposals: CopilotProposal[];
    alerts: {
      productId: number;
      productName: string;
      severity: string;
      message: string;
    }[];
    unmatched: string[];
  }>();
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [copilotOverrides, setCopilotOverrides] = useState<
    Record<number, { pricePaise: number; costPaise: number }>
  >({});
  const [mrpLaunchOpts, setMrpLaunchOpts] = useState<
    Record<
      number,
      { enabled: boolean; batchQty: string; batchCode: string; supplier: string }
    >
  >({});
  const [copilotStockOpts, setCopilotStockOpts] = useState<
    Record<number, { addExtra: boolean; extraQty: string; supplier: string }>
  >({});
  const [launchedProductIds, setLaunchedProductIds] = useState<Set<number>>(new Set());

  const [rateFilterMode, setRateFilterMode] = useState<"all" | "missing_cost" | "changed">("all");
  const [unlockedMrpIds, setUnlockedMrpIds] = useState<Set<number>>(new Set());
  const visibleProducts = products.filter((p) => {
    if (!p.active || (catFilter >= 0 && p.cat !== catFilter)) return false;
    if (search.trim() && scoreProductSearch(search, p) < 32) return false;
    const d = drafts[p.id];
    const costP = Math.round((Number(d?.costInr) || 0) * 100);
    const sellP = Math.round((Number(d?.priceInr) || 0) * 100);
    if (rateFilterMode === "missing_cost") return costP <= 0;
    if (rateFilterMode === "changed") return sellP !== p.price || costP !== (p.costPrice || 0);
    return true;
  });
  const missingCostCount = products.filter(
    (p) => p.active && !(Number(drafts[p.id]?.costInr) > 0),
  ).length;

  function updateRow(p: Product, patch: Partial<DeskRowDraft>, autoCalc = false) {
    setDrafts((prev) => {
      const cur = prev[p.id] || {
        costInr: p.costPrice !== undefined ? String(p.costPrice / 100) : "",
        priceInr: String(p.price / 100),
        mrpInr: p.mrpPrice !== undefined ? String(p.mrpPrice / 100) : "",
        rule: p.pricingRule,
      };
      const next: DeskRowDraft = { ...cur, ...patch };
      if (autoCalc) {
        const rule: PricingRule =
          next.rule && next.rule.mode !== "manual"
            ? next.rule
            : {
                mode: "markup_pct",
                targetValue:
                  p.costPrice && p.costPrice > 0
                    ? Math.round(
                        ((priceMarkupPercent(p.costPrice, p.price) ?? 5) * 100),
                      ) / 100
                    : 5,
                holdOnDrop: true,
                rounding: loose(p) ? "exact" : "nearest_1",
              };
        const costP = Math.round((Number(next.costInr) || 0) * 100);
        const mrpP = next.mrpInr ? Math.round(Number(next.mrpInr) * 100) : undefined;
        if (costP > 0) {
          const calc = computeDynamicPrice({
            costPrice: costP,
            currentPrice: p.price,
            mrpPrice: mrpP,
            looseKg: loose(p),
            rule,
          });
          next.priceInr = String(calc.finalPrice / 100);
          next.reason = calc.heldByFloor
            ? "Held price on cost drop"
            : `Auto-calculated (${formatPricingRule(rule)})`;
        }
      }
      return { ...prev, [p.id]: next };
    });
  }

  function applyBulkRuleToVisible() {
    const val = Number(bulkTarget);
    if (!Number.isFinite(val) || val < 0) {
      notice("Enter a valid percentage or rupee target", true);
      return;
    }
    const rule: PricingRule = {
      mode: bulkMode,
      targetValue: bulkMode === "min_profit" ? Math.round(val * 100) : val,
      holdOnDrop: bulkHold,
      rounding: bulkRounding,
      minMarginPct: 3,
    };
    const costCount = visibleProducts.filter(
      (p) => Math.round((Number(drafts[p.id]?.costInr) || 0) * 100) > 0,
    ).length;
    let applied = 0;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const p of visibleProducts) {
        const cur = next[p.id];
        if (!cur) continue;
        const costP = Math.round((Number(cur.costInr) || 0) * 100);
        const mrpP = cur.mrpInr ? Math.round(Number(cur.mrpInr) * 100) : undefined;
        if (costCount > 0 && costP <= 0) continue;
        if (costP > 0 && bulkMode !== "manual") {
          const calc = computeDynamicPrice({
            costPrice: costP,
            currentPrice: p.price,
            mrpPrice: mrpP,
            looseKg: loose(p),
            rule,
          });
          next[p.id] = {
            ...cur,
            rule,
            priceInr: String(calc.finalPrice / 100),
            reason: calc.heldByFloor
              ? "Bulk rule: held price on drop"
              : `Bulk rule: ${formatPricingRule(rule)}`,
          };
          applied++;
        } else {
          next[p.id] = { ...cur, rule };
        }
      }
      return next;
    });
    notice(
      applied > 0
        ? `Updated sell prices for ${applied} item(s) with dealer cost`
        : "Rule saved on visible items. Enter Today's Cost (₹) to auto-calculate prices.",
    );
  }

  const changedUpdates = products
    .map((p) => {
      const d = drafts[p.id];
      if (!d) return undefined;
      const nextPrice = Math.round((Number(d.priceInr) || 0) * 100);
      const nextCost =
        d.costInr.trim() !== "" ? Math.round(Number(d.costInr) * 100) : undefined;
      const nextMrp =
        d.mrpInr.trim() !== "" ? Math.round(Number(d.mrpInr) * 100) : undefined;
      const ruleChanged =
        JSON.stringify(d.rule || null) !== JSON.stringify(p.pricingRule || null);
      if (
        nextPrice === p.price &&
        nextCost === p.costPrice &&
        nextMrp === p.mrpPrice &&
        !ruleChanged
      ) {
        return undefined;
      }
      return {
        id: p.id,
        price: nextPrice,
        ...(nextCost !== undefined ? { costPrice: nextCost } : {}),
        ...(nextMrp !== undefined
          ? { mrpPrice: nextMrp }
          : p.mrpPrice !== undefined
            ? { mrpPrice: null }
            : {}),
        ...(d.rule ? { pricingRule: d.rule } : {}),
        reason: d.reason || "Daily Rate Desk update",
      };
    })
    .filter((x): x is NonNullable<typeof x> => Boolean(x));

  async function runCopilot(message: string) {
    setCopilotBusy(true);
    try {
      const res = await fetch("/api/ai/pricing-copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "merchant" },
        body: JSON.stringify({
          store: s.store?.id,
          dealerMessage: message,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Pricing copilot failed");
      setCopilotData(data);
      const ids = new Set<number>(
        (data.proposals || []).map((x: CopilotProposal) => x.productId),
      );
      setSelectedIds(ids);
      setLaunchedProductIds(new Set());
      setCopilotOverrides(
        Object.fromEntries(
          (data.proposals || []).map((x: CopilotProposal) => [
            x.productId,
            { pricePaise: x.proposedPrice, costPaise: x.proposedCost },
          ]),
        ),
      );
      setMrpLaunchOpts(
        Object.fromEntries(
          (data.proposals || [])
            .filter((x: CopilotProposal) => x.mrpChanged && x.mrpPrice)
            .map((x: CopilotProposal) => [
              x.productId,
              {
                enabled: true,
                batchQty: x.parsedQty ? String(x.parsedQty) : "1",
                batchCode: `MRP-${Math.round((x.mrpPrice || 0) / 100)}`,
                supplier: "Wholesale Bill",
              },
            ]),
        ),
      );
      setCopilotStockOpts(
        Object.fromEntries(
          (data.proposals || []).map((x: CopilotProposal) => [
            x.productId,
            {
              addExtra: Boolean(x.parsedQty && x.parsedQty > 0),
              extraQty: x.parsedQty ? String(x.parsedQty) : "0",
              supplier: "Dealer Receipt",
            },
          ]),
        ),
      );
    } catch (err: any) {
      notice(err?.message || "Could not analyze dealer rates", true);
    } finally {
      setCopilotBusy(false);
    }
  }

  async function scanDealerBill(file?: File) {
    if (!file) return;
    setBillScanBusy(true);
    try {
      const text = await readDealerBillPhoto(file, () => {});
      if (!text.trim()) {
        notice("No readable rates found in that photo. Type or paste rates below.", true);
        return;
      }
      setDealerMsg(text);
      await runCopilot(text);
    } catch {
      notice("Could not scan dealer bill photo", true);
    } finally {
      setBillScanBusy(false);
    }
  }

  return (
    <Pop title="Daily Rate & Margin Desk" close={close}>
      <div className="stack rate-desk-modal">
        <div className="auth-segmented" role="tablist" aria-label="Rate desk modes">
          <button
            type="button"
            role="tab"
            aria-selected={deskTab === "sheet"}
            className={"auth-seg-btn " + (deskTab === "sheet" ? "active" : "")}
            onClick={() => setDeskTab("sheet")}
          >
            <Calculator size={15} />
            <span>Update Today&apos;s Rates</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={deskTab === "copilot"}
            className={"auth-seg-btn " + (deskTab === "copilot" ? "active" : "")}
            onClick={() => setDeskTab("copilot")}
          >
            <Sparkles size={15} />
            <span>Dealer Bill (AI)</span>
          </button>
        </div>

        {deskTab === "sheet" ? (
          <div className="stack" style={{ gap: 8 }}>
            <small className="workflow-help" style={{ margin: 0 }}>
              Enter your <b>Buy ₹</b> — selling price &amp; profit % calculate automatically (never above MRP).
            </small>
            <div className="rate-filter-bar">
              <input
                type="search"
                placeholder="Search item (English / తెలుగు)..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                aria-label="Category filter"
                value={catFilter}
                onChange={(e) => setCatFilter(Number(e.target.value))}
              >
                <option value={-1}>All categories</option>
                {cats.map((c, i) => (
                  <option key={c} value={i}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="row between wrap" style={{ gap: 6 }}>
              <div className="inv-filter-pills">
                <button
                  type="button"
                  className={"pill-btn" + (rateFilterMode === "all" ? " active" : "")}
                  onClick={() => setRateFilterMode("all")}
                >
                  All ({products.filter((p) => p.active).length})
                </button>
                <button
                  type="button"
                  className={"pill-btn" + (rateFilterMode === "missing_cost" ? " active" : "")}
                  onClick={() => setRateFilterMode("missing_cost")}
                >
                  No Cost ({missingCostCount})
                </button>
                <button
                  type="button"
                  className={"pill-btn" + (rateFilterMode === "changed" ? " active" : "")}
                  onClick={() => setRateFilterMode("changed")}
                >
                  Edited ({changedUpdates.length})
                </button>
              </div>
            </div>

            <details className="rate-preset-bar">
              <summary className="row between wrap">
                <span>
                  <b>Bulk Profit Rule</b> · Apply % to all items
                </span>
                <span className="inv-badge blue-tint">
                  {bulkMode === "markup_pct"
                    ? `Markup +${bulkTarget}%`
                    : bulkMode === "margin_pct"
                      ? `Margin ${bulkTarget}%`
                      : bulkMode === "min_profit"
                        ? `Min ₹${bulkTarget} profit`
                        : "Manual"}
                </span>
              </summary>
              <div className="stack" style={{ marginTop: 10 }}>
                <small>
                  Example: Choose <b>Markup % on Cost</b> with <b>8</b> to add 8% on dealer cost. Check{" "}
                  <b>Keep price if cost drops</b> so falling rates increase your margin automatically.
                </small>
                <div className="rate-bulk-controls">
                  <select
                    aria-label="Bulk pricing mode"
                    value={bulkMode}
                    onChange={(e) => setBulkMode(e.target.value as PricingMode)}
                  >
                    <option value="markup_pct">Markup % on Cost</option>
                    <option value="margin_pct">Gross Margin %</option>
                    <option value="min_profit">Min ₹ Profit / unit</option>
                  </select>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    style={{ width: 88 }}
                    aria-label="Target value"
                    value={bulkTarget}
                    onChange={(e) => setBulkTarget(e.target.value)}
                  />
                  <select
                    aria-label="Bulk rounding"
                    value={bulkRounding}
                    onChange={(e) =>
                      setBulkRounding(e.target.value as PricingRounding)
                    }
                  >
                    <option value="nearest_1">Nearest ₹1</option>
                    <option value="ceil_1">Round up ₹1</option>
                    <option value="nearest_5">Nearest ₹5</option>
                    <option value="exact">Exact paise</option>
                  </select>
                  <label
                    className="row"
                    style={{ fontSize: 13 }}
                    title="Keep shelf price when dealer rate falls instead of cutting selling price"
                  >
                    <input
                      type="checkbox"
                      checked={bulkHold}
                      onChange={(e) => setBulkHold(e.target.checked)}
                    />
                    <span>Keep price if cost drops</span>
                  </label>
                  <button
                    type="button"
                    className="outline blue-tint"
                    onClick={applyBulkRuleToVisible}
                  >
                    Apply to {visibleProducts.length} items
                  </button>
                </div>
              </div>
            </details>

            <div className="rate-sheet-list">
              {visibleProducts.map((p) => {
                const d = drafts[p.id] || {
                  costInr: "",
                  priceInr: String(p.price / 100),
                  mrpInr: "",
                };
                const costP = Math.round((Number(d.costInr) || 0) * 100);
                const sellP = Math.round((Number(d.priceInr) || 0) * 100);
                const mrpP = d.mrpInr ? Math.round(Number(d.mrpInr) * 100) : undefined;
                const wac = computeBatchWac(p.id, batches);
                const teLabel = productTeluguLabel(p);
                const markup = priceMarkupPercent(costP, sellP);
                const margin = grossMarginPercent(costP, sellP);
                const profit = costP > 0 ? sellP - costP : 0;
                const overMrp = mrpP !== undefined && sellP > mrpP;
                const belowCost = costP > 0 && sellP < costP;
                const changed = sellP !== p.price;
                const previewComp =
                  costP > 0 && d.rule && d.rule.mode !== "manual"
                    ? computeDynamicPrice({
                        costPrice: costP,
                        currentPrice: p.price,
                        mrpPrice: mrpP,
                        looseKg: loose(p),
                        rule: d.rule,
                      })
                    : undefined;
                return (
                  <div
                    key={p.id}
                    className={
                      "rate-sheet-row stack " +
                      (overMrp || belowCost
                        ? "rate-warn"
                        : changed
                          ? "rate-changed"
                          : "")
                    }
                  >
                    <div className="row between wrap">
                      <div className="row wrap" style={{ gap: 6 }}>
                        <b>{p.name}</b>
                        {teLabel && <span className="te-pill">{teLabel}</span>}
                        <small>{p.unit}</small>
                        {wac.wacCost !== undefined && (
                          <small>· WAC {money(wac.wacCost)}</small>
                        )}
                      </div>
                      <div className="row wrap" style={{ gap: 5 }}>
                        {d.rule && d.rule.mode !== "manual" && (
                          <span className="inv-badge blue-tint">
                            {formatPricingRule(d.rule)}
                          </span>
                        )}
                        {belowCost && (
                          <span className="inv-badge out">Loss!</span>
                        )}
                        {overMrp && (
                          <span className="inv-badge out">&gt; MRP!</span>
                        )}
                        {previewComp?.heldByFloor && (
                          <button
                            type="button"
                            className="inv-badge low"
                            style={{ border: 0, cursor: "pointer" }}
                            title="Cost dropped — click to switch to competitive price"
                            onClick={() =>
                              updateRow(p, {
                                priceInr: String(previewComp.competitivePrice / 100),
                                reason: "Competitive price on cost drop",
                              })
                            }
                          >
                            Held · Drop to {money(previewComp.competitivePrice)}?
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="rate-inputs-grid">
                      <label>
                        Buy ₹
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Cost"
                          value={d.costInr}
                          onChange={(e) =>
                            updateRow(p, { costInr: e.target.value }, true)
                          }
                        />
                      </label>
                      <label>
                        Sell ₹
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          value={d.priceInr}
                          onChange={(e) =>
                            updateRow(p, {
                              priceInr: e.target.value,
                              reason: "Manual rate adjustment",
                            })
                          }
                        />
                      </label>
                      <label>
                        <span className="row between" style={{ gap: 4 }}>
                          <span>MRP ₹</span>
                          {p.mrpPrice !== undefined && (
                            <button
                              type="button"
                              className="mrp-unlock-link"
                              title={
                                unlockedMrpIds.has(p.id)
                                  ? "Lock MRP again"
                                  : "MRP is fixed on packet; click only to fix a typo. For a new printed MRP, launch a new MRP product in Product details."
                              }
                              onClick={() =>
                                setUnlockedMrpIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(p.id)) next.delete(p.id);
                                  else next.add(p.id);
                                  return next;
                                })
                              }
                            >
                              {unlockedMrpIds.has(p.id) ? "Lock" : "Fix"}
                            </button>
                          )}
                        </span>
                        <input
                          type="number"
                          min="0.01"
                          step="0.01"
                          placeholder="Opt."
                          readOnly={p.mrpPrice !== undefined && !unlockedMrpIds.has(p.id)}
                          className={
                            p.mrpPrice !== undefined && !unlockedMrpIds.has(p.id)
                              ? "input-locked"
                              : ""
                          }
                          value={d.mrpInr}
                          onChange={(e) =>
                            updateRow(p, { mrpInr: e.target.value })
                          }
                        />
                      </label>
                    </div>
                    <div className="rate-row-summary stack">
                      {costP > 0 ? (
                        <div className="row between wrap">
                          <small>
                            Profit: <b className={profit >= 0 ? "rate-profit-pos" : "rate-profit-neg"}>{money(profit)}</b> (<b>{markup?.toFixed(1)}%</b>)
                            {changed && (
                              <>
                                {" "}
                                · {money(p.price)} → <b>{money(sellP)}</b>
                              </>
                            )}
                          </small>
                          <div className="rate-quick-pcts">
                            {[5, 8, 10].map((pct) => (
                              <button
                                key={pct}
                                type="button"
                                className="rate-pct-chip"
                                title={`Set Sell ₹ to Cost + ${pct}% markup`}
                                onClick={() => {
                                  const rule: PricingRule = {
                                    mode: "markup_pct",
                                    targetValue: pct,
                                    holdOnDrop: false,
                                    rounding: loose(p) ? "exact" : "nearest_1",
                                  };
                                  const calc = computeDynamicPrice({
                                    costPrice: costP,
                                    currentPrice: p.price,
                                    mrpPrice: mrpP,
                                    looseKg: loose(p),
                                    rule,
                                  });
                                  updateRow(p, {
                                    rule,
                                    priceInr: String(calc.finalPrice / 100),
                                    reason: `Quick +${pct}% markup`,
                                  });
                                }}
                              >
                                +{pct}%
                              </button>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <small>
                          Current shelf price: <b>{money(p.price)}</b>
                        </small>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="modal-sticky-cta">
              <button
                type="button"
                className="primary"
                disabled={!changedUpdates.length}
                onClick={() =>
                  act({ op: "bulk_reprice", updates: changedUpdates }, () => {
                    notice(`Updated ${changedUpdates.length} product rate(s)`);
                    close();
                  })
                }
              >
                {changedUpdates.length
                  ? `Save ${changedUpdates.length} changed rate${changedUpdates.length === 1 ? "" : "s"}`
                  : "Enter Today's Cost or Sell ₹ above to save"}
              </button>
            </div>
          </div>
        ) : (
          <div className="stack">
            <small>
              Paste your wholesaler&apos;s daily WhatsApp rate list or upload a
              dealer bill photo. The AI Pricing Copilot matches SKUs, applies
              your % rules &amp; MRP caps, and explains every move.
            </small>
            <textarea
              rows={4}
              placeholder={
                "Example dealer rates:\nSunflower oil 156\nWhite sugar 45\nToor dal 173 mrp 190"
              }
              value={dealerMsg}
              onChange={(e) => setDealerMsg(e.target.value)}
            />
            <div className="row wrap">
              <button
                type="button"
                className="primary"
                disabled={!dealerMsg.trim() || copilotBusy}
                onClick={() => runCopilot(dealerMsg)}
              >
                <Sparkles size={15} />
                <span>
                  {copilotBusy ? "Analyzing rates..." : "Calculate Prices from Rates"}
                </span>
              </button>
              <button
                type="button"
                className="outline blue-tint"
                disabled={copilotBusy}
                onClick={() => runCopilot("")}
              >
                <TrendingUp size={15} />
                <span>Audit Store Margins &amp; Expiry</span>
              </button>
              <label
                className="outline"
                style={{
                  cursor: "pointer",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 6,
                }}
              >
                <Camera size={15} />
                <span>{billScanBusy ? "Scanning bill..." : "Scan Dealer Bill"}</span>
                <input
                  type="file"
                  accept="image/*"
                  capture="environment"
                  style={{ display: "none" }}
                  disabled={billScanBusy}
                  onChange={(e) => {
                    void scanDealerBill(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>

            {copilotData && (
              <div className="stack">
                <aside className="stack rate-sim-box">
                  <b>{copilotData.engine}</b>
                  <small>{copilotData.summary}</small>
                </aside>

                {copilotData.alerts.length > 0 && (
                  <div className="stack">
                    <b>Margin &amp; Expiry Alerts ({copilotData.alerts.length})</b>
                    {copilotData.alerts.map((al, i) => (
                      <div
                        key={al.productId + "-" + i}
                        className="availability-row needs-check"
                      >
                        <span>
                          <b>{al.productName}</b>: {al.message}
                        </span>
                        <span
                          className={
                            "inv-badge " +
                            (al.severity === "High" ? "out" : "low")
                          }
                        >
                          {al.severity}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {copilotData.proposals.length > 0 && (
                  <div className="stack">
                    <b>Proposed Rate Updates ({copilotData.proposals.length})</b>
                    {copilotData.proposals.map((pr) => {
                      const ov = copilotOverrides[pr.productId] || {
                        pricePaise: pr.proposedPrice,
                        costPaise: pr.proposedCost,
                      };
                      const checked = selectedIds.has(pr.productId);
                      const mrpOpt = mrpLaunchOpts[pr.productId];
                      const alreadyLaunched = launchedProductIds.has(pr.productId);
                      return (
                        <div key={pr.productId} className="card stack">
                          <div className="row between wrap">
                            <label className="row">
                              <input
                                type="checkbox"
                                disabled={alreadyLaunched}
                                checked={checked}
                                onChange={(e) => {
                                  const next = new Set(selectedIds);
                                  if (e.target.checked) next.add(pr.productId);
                                  else next.delete(pr.productId);
                                  setSelectedIds(next);
                                }}
                              />
                              <b>
                                {pr.productName} ({pr.unit})
                              </b>
                            </label>
                            <div className="row wrap">
                              <span className="pill">{pr.strategyLabel}</span>
                              {pr.mrpChanged && pr.mrpPrice && (
                                <span className="inv-badge out">
                                  MRP {pr.mrpChangeDirection === "decrease" ? "Dropped" : "Changed"}{" "}
                                  {money(pr.currentMrp || 0)} → {money(pr.mrpPrice)}
                                </span>
                              )}
                              {pr.mrpSqueezed && (
                                <span className="inv-badge low">MRP Squeeze</span>
                              )}
                            </div>
                          </div>
                          <small>{pr.reason}</small>
                          {pr.mrpChanged && pr.mrpPrice && (
                            <div className="mrp-copilot-box stack">
                              <div className="row between wrap" style={{ gap: 6 }}>
                                <label className="row" style={{ gap: 6, fontSize: 12.5 }}>
                                  <input
                                    type="checkbox"
                                    disabled={alreadyLaunched}
                                    checked={Boolean(mrpOpt?.enabled)}
                                    onChange={(e) =>
                                      setMrpLaunchOpts((prev) => ({
                                        ...prev,
                                        [pr.productId]: {
                                          enabled: e.target.checked,
                                          batchQty: mrpOpt?.batchQty || "1",
                                          batchCode:
                                            mrpOpt?.batchCode ||
                                            `MRP-${Math.round(pr.mrpPrice! / 100)}`,
                                          supplier: mrpOpt?.supplier || "Wholesale Bill",
                                        },
                                      }))
                                    }
                                  />
                                  <span>
                                    Retire {money(pr.currentMrp || 0)} SKU (Inactive, merchant-only) &amp; Launch active{" "}
                                    <b>{money(pr.mrpPrice)}</b> SKU
                                  </span>
                                </label>
                                {alreadyLaunched && (
                                  <span className="inv-badge ok">Launched ✓</span>
                                )}
                              </div>
                              {!alreadyLaunched && mrpOpt?.enabled && (
                                <>
                                  <div className="rate-inputs-grid">
                                    <label>
                                      Batch Qty ({pr.unit.trim() === "kg" ? "g" : "units"})
                                      <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        value={mrpOpt.batchQty}
                                        onChange={(e) =>
                                          setMrpLaunchOpts((prev) => ({
                                            ...prev,
                                            [pr.productId]: {
                                              ...mrpOpt,
                                              batchQty: e.target.value,
                                            },
                                          }))
                                        }
                                      />
                                    </label>
                                    <label>
                                      Batch Code
                                      <input
                                        maxLength={40}
                                        value={mrpOpt.batchCode}
                                        onChange={(e) =>
                                          setMrpLaunchOpts((prev) => ({
                                            ...prev,
                                            [pr.productId]: {
                                              ...mrpOpt,
                                              batchCode: e.target.value,
                                            },
                                          }))
                                        }
                                      />
                                    </label>
                                    <label>
                                      Supplier
                                      <input
                                        maxLength={80}
                                        value={mrpOpt.supplier}
                                        onChange={(e) =>
                                          setMrpLaunchOpts((prev) => ({
                                            ...prev,
                                            [pr.productId]: {
                                              ...mrpOpt,
                                              supplier: e.target.value,
                                            },
                                          }))
                                        }
                                      />
                                    </label>
                                  </div>
                                  <button
                                    type="button"
                                    className="outline blue-tint"
                                    onClick={() => {
                                      const qtyNum = Math.max(
                                        0,
                                        Math.round(Number(mrpOpt.batchQty) || 0),
                                      );
                                      act(
                                        {
                                          op: "launch_mrp_variant",
                                          oldProductId: pr.productId,
                                          mrpPrice: pr.mrpPrice,
                                          price: ov.pricePaise,
                                          costPrice: ov.costPaise,
                                          stock: qtyNum,
                                          batchQty: qtyNum,
                                          batchCode: mrpOpt.batchCode.trim() || undefined,
                                          supplier: mrpOpt.supplier.trim() || undefined,
                                          deactivateOld: true,
                                          reason: `Bill Copilot MRP ${money(pr.currentMrp || 0)} -> ${money(pr.mrpPrice!)}`,
                                        },
                                        () => {
                                          setLaunchedProductIds((prev) => {
                                            const next = new Set(prev);
                                            next.add(pr.productId);
                                            return next;
                                          });
                                          setSelectedIds((prev) => {
                                            const next = new Set(prev);
                                            next.delete(pr.productId);
                                            return next;
                                          });
                                          notice(
                                            `Retired ${pr.productName} @ ${money(pr.currentMrp || 0)} & launched ${money(pr.mrpPrice!)} batch (+${qtyNum})`,
                                          );
                                        },
                                      );
                                    }}
                                  >
                                    Retire Old MRP &amp; Add New MRP Batch
                                  </button>
                                </>
                              )}
                            </div>
                          )}
                          <div className="row between wrap">
                            <small>
                              Cost:{" "}
                              {pr.currentCost !== undefined
                                ? `${money(pr.currentCost)} → `
                                : ""}
                              <b>{money(ov.costPaise)}</b>
                              {pr.wacCost !== undefined
                                ? ` (WAC ${money(pr.wacCost)})`
                                : ""}
                              {" · "}Sell: {money(pr.currentPrice)} →{" "}
                              <b>{money(ov.pricePaise)}</b>
                              {pr.mrpPrice ? ` (MRP ${money(pr.mrpPrice)})` : ""}
                            </small>
                            {pr.heldByFloor &&
                              pr.competitivePrice < pr.proposedPrice && (
                                <div className="row">
                                  <button
                                    type="button"
                                    className="outline enter-btn"
                                    onClick={() =>
                                      setCopilotOverrides((prev) => ({
                                        ...prev,
                                        [pr.productId]: {
                                          ...ov,
                                          pricePaise:
                                            ov.pricePaise === pr.proposedPrice
                                              ? pr.competitivePrice
                                              : pr.proposedPrice,
                                        },
                                      }))
                                    }
                                  >
                                    {ov.pricePaise === pr.proposedPrice
                                      ? `Use Competitive ${money(pr.competitivePrice)}`
                                      : `Hold ${money(pr.proposedPrice)}`}
                                  </button>
                                </div>
                              )}
                          </div>
                          {!pr.mrpChanged && (() => {
                            const stOpt = copilotStockOpts[pr.productId] || {
                              addExtra: false,
                              extraQty: "0",
                              supplier: "Dealer Receipt",
                            };
                            const prodObj = products.find((x) => x.id === pr.productId);
                            const baseStock = pr.currentStock ?? prodObj?.stock ?? 0;
                            const addN = stOpt.addExtra
                              ? Math.max(0, Math.round(Number(stOpt.extraQty) || 0))
                              : 0;
                            const isKg = prodObj ? loose(prodObj) : false;
                            return (
                              <div className="pack-calc-box stack" style={{ gap: 6 }}>
                                <div className="row between wrap" style={{ gap: 8 }}>
                                  <label className="row" style={{ gap: 6, fontSize: 12.5 }}>
                                    <input
                                      type="checkbox"
                                      checked={stOpt.addExtra}
                                      onChange={(e) =>
                                        setCopilotStockOpts((prev) => ({
                                          ...prev,
                                          [pr.productId]: {
                                            ...stOpt,
                                            addExtra: e.target.checked,
                                          },
                                        }))
                                      }
                                    />
                                    <span>
                                      <b>Add extra stock to inventory</b> (In hand: {baseStock}
                                      {isKg ? "g" : ""}{addN > 0 ? ` + ${addN} = ${baseStock + addN}${isKg ? "g" : ""}` : ""})
                                    </span>
                                  </label>
                                  {stOpt.addExtra && (
                                    <div className="row" style={{ gap: 6 }}>
                                      <input
                                        type="number"
                                        min="0"
                                        step="1"
                                        aria-label={`Extra stock for ${pr.productName}`}
                                        style={{ width: 88 }}
                                        value={stOpt.extraQty}
                                        onChange={(e) =>
                                          setCopilotStockOpts((prev) => ({
                                            ...prev,
                                            [pr.productId]: {
                                              ...stOpt,
                                              extraQty: e.target.value,
                                            },
                                          }))
                                        }
                                      />
                                      <small>{isKg ? "g" : "pcs"}</small>
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                    <button
                      type="button"
                      className="primary"
                      disabled={!selectedIds.size}
                      onClick={() => {
                        const updates = copilotData.proposals
                          .filter(
                            (pr) =>
                              selectedIds.has(pr.productId) &&
                              !launchedProductIds.has(pr.productId),
                          )
                          .map((pr) => {
                            const ov = copilotOverrides[pr.productId];
                            const mrpOpt = mrpLaunchOpts[pr.productId];
                            const stOpt = copilotStockOpts[pr.productId];
                            const shouldLaunch = Boolean(
                              pr.mrpChanged && pr.mrpPrice && mrpOpt?.enabled,
                            );
                            const qtyNum = shouldLaunch
                              ? Math.max(0, Math.round(Number(mrpOpt?.batchQty) || 0))
                              : 0;
                            const addStockQty =
                              !shouldLaunch && stOpt?.addExtra
                                ? Math.max(0, Math.round(Number(stOpt.extraQty) || 0))
                                : 0;
                            return {
                              id: pr.productId,
                              costPrice: ov?.costPaise ?? pr.proposedCost,
                              price: ov?.pricePaise ?? pr.proposedPrice,
                              ...(pr.mrpPrice !== undefined
                                ? { mrpPrice: pr.mrpPrice }
                                : {}),
                              ...(addStockQty > 0
                                ? {
                                    addStockQty,
                                    supplier: stOpt?.supplier || "Dealer Receipt",
                                  }
                                : {}),
                              ...(shouldLaunch
                                ? {
                                    launchNewMrp: true,
                                    deactivateOld: true,
                                    batchQty: qtyNum,
                                    batchCode: mrpOpt?.batchCode?.trim() || undefined,
                                    supplier: mrpOpt?.supplier?.trim() || undefined,
                                  }
                                : {}),
                              reason: pr.reason.slice(0, 120),
                            };
                          });
                        if (!updates.length) return;
                        act({ op: "bulk_reprice", updates }, (res: any) => {
                          const launchedN = Number(res?.launchedCount || 0);
                          const stockN = Number(res?.stockAddedCount || 0);
                          notice(
                            `Applied ${updates.length} update(s)${stockN ? ` · added extra stock to ${stockN} item(s)` : ""}${launchedN ? ` · launched ${launchedN} new MRP SKU(s)` : ""}`,
                          );
                          close();
                        });
                      }}
                    >
                      Apply {selectedIds.size} Selected Update
                      {selectedIds.size === 1 ? "" : "s"}
                    </button>
                  </div>
                )}

                {copilotData.unmatched.length > 0 && (
                  <small>
                    Unmatched lines: {copilotData.unmatched.join(" · ")}
                  </small>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Pop>
  );
}

function MerchantTickets({
  canManage,
  te,
  initialFilter = "All",
}: {
  canManage: boolean;
  te: boolean;
  initialFilter?: string;
}) {
  const { state: s, act, notice } = useApp();
  const [filter, setFilter] = useState(initialFilter);
  useEffect(() => {
    if (initialFilter) setFilter(initialFilter);
  }, [initialFilter]);
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [draftBusy, setDraftBusy] = useState("");
  const tickets = (s.tickets || []).filter(
    (t) =>
      t.status !== "Disputed" && !t.disputeReason && !t.merchantHidden,
  );
  const fromAdminCount = tickets.filter(
    (t) => t.createdByRole === "Admin" && t.status !== "Resolved",
  ).length;
  const visible = tickets.filter((t) =>
    filter === "Open"
      ? t.status !== "Resolved" && t.createdByRole !== "Admin"
      : filter === "From Admin"
        ? t.createdByRole === "Admin"
        : filter === "Sent to Admin"
          ? t.createdByRole === "Merchant" ||
            t.target === "Admin" ||
            t.target === "Developers"
          : filter === "Resolved"
            ? t.status === "Resolved"
            : true,
  );

  return (
    <div className="stack">
      <div className="row tabs order-status-pills">
        {["All", "Open", "From Admin", "Sent to Admin", "Resolved"].map((f) => (
          <button
            key={f}
            type="button"
            className={filter === f ? "outline" : ""}
            onClick={() => setFilter(f)}
          >
            {f === "From Admin" && fromAdminCount
              ? `From Admin (${fromAdminCount})`
              : f}
          </button>
        ))}
      </div>
      <div className="board">
        {visible.map((t) => {
          const isFromAdmin = t.createdByRole === "Admin";
          const thread =
            t.messages && t.messages.length > 0
              ? t.messages
              : [
                  {
                    id: "m0",
                    senderRole: (t.createdByRole || "Customer") as
                      | "Customer"
                      | "Merchant"
                      | "Admin",
                    senderName: isFromAdmin
                      ? "Platform Admin"
                      : t.createdByRole === "Merchant"
                        ? "Shop"
                        : "Customer",
                    text: t.message,
                    at: t.createdAt,
                  },
                  ...(t.reply
                    ? [
                        {
                          id: "mr",
                          senderRole: (t.target === "Admin" ||
                          t.target === "Developers"
                            ? "Admin"
                            : "Merchant") as "Admin" | "Merchant",
                          senderName:
                            t.target === "Admin" || t.target === "Developers"
                              ? "Platform Admin"
                              : "Shop",
                          text: t.reply,
                          at: t.updatedAt,
                        },
                      ]
                    : []),
                ];
          return (
            <div
              key={t.id}
              className={
                "card stack ticket-card " +
                (isFromAdmin
                  ? "route-from-admin"
                  : t.target === "Developers" || t.target === "Admin"
                    ? "route-admin"
                    : "")
              }
            >
              <div className="row between wrap">
                <b>
                  {t.id} · {t.subject}
                </b>
                <div className="row wrap">
                  <span
                    className={
                      "inv-badge " +
                      (isFromAdmin
                        ? "tile-indigo-pill"
                        : t.target === "Developers" || t.target === "Admin"
                          ? "blue-tint"
                          : "ok")
                    }
                  >
                    {isFromAdmin
                      ? "From Admin"
                      : t.target === "Developers" || t.target === "Admin"
                        ? "Sent to Admin"
                        : "Customer"}
                  </span>
                  <span
                    className={
                      "inv-badge " +
                      (t.status === "Resolved"
                        ? "ok"
                        : t.status === "In review"
                          ? "blue-tint"
                          : "low")
                    }
                  >
                    {t.status}
                  </span>
                </div>
              </div>
              <small>
                {isFromAdmin
                  ? "Platform Admin -> Shop"
                  : t.createdByRole === "Merchant"
                    ? "Reported by shop"
                    : "Customer"}{" "}
                · {t.customerPhone}
                {t.orderId ? " · Order #" + t.orderId : ""} ·{" "}
                {time(t.updatedAt)}
              </small>
              <div className="ticket-thread">
                {thread.map((m) => (
                  <div
                    key={m.id}
                    className={
                      "ticket-msg " +
                      (m.senderRole === "Admin"
                        ? "role-admin"
                        : m.senderRole === "Merchant"
                          ? "role-merchant"
                          : "role-customer")
                    }
                  >
                    <b>
                      {m.senderRole === "Admin"
                        ? "Admin"
                        : m.senderRole === "Merchant"
                          ? "Shop"
                          : "Customer"}
                      :
                    </b>{" "}
                    <span>{m.text}</span>
                  </div>
                ))}
              </div>
              {canManage && t.status !== "Resolved" && (
                <>
                  <input
                    placeholder={
                      isFromAdmin
                        ? "Write reply back to Admin..."
                        : "Write reply to customer or note for Admin..."
                    }
                    maxLength={250}
                    value={replies[t.id] || ""}
                    onChange={(e) =>
                      setReplies((prev) => ({
                        ...prev,
                        [t.id]: e.target.value,
                      }))
                    }
                  />
                  <div className="ticket-actions-grid">
                    <button
                      type="button"
                      className="outline"
                      onClick={() => {
                        const text = (replies[t.id] || "").trim();
                        if (!text) return;
                        act(
                          { op: "reply_ticket", id: t.id, message: text },
                          () => {
                            setReplies((prev) => ({ ...prev, [t.id]: "" }));
                            notice(
                              isFromAdmin
                                ? "Reply sent to Admin"
                                : "Reply sent to customer",
                            );
                          },
                        );
                      }}
                    >
                      {isFromAdmin ? "Reply to Admin" : "Send reply"}
                    </button>
                    <button
                      type="button"
                      className="outline blue-tint"
                      disabled={draftBusy === t.id}
                      onClick={async () => {
                        setDraftBusy(t.id);
                        try {
                          const res = await fetch("/api/ai/ticket-triage", {
                            method: "POST",
                            headers: {
                              "Content-Type": "application/json",
                              "x-neki": "merchant",
                            },
                            body: JSON.stringify({ ticketId: t.id }),
                          });
                          const data = await res.json();
                          if (res.ok && data.draftReply) {
                            setReplies((prev) => ({
                              ...prev,
                              [t.id]: data.draftReply,
                            }));
                            notice(`Drafted by ${data.engine}`);
                          }
                        } finally {
                          setDraftBusy("");
                        }
                      }}
                    >
                      {draftBusy === t.id ? "Drafting..." : "AI Draft"}
                    </button>
                    {t.status === "Open" && (
                      <button
                        type="button"
                        className="outline blue-tint"
                        onClick={() =>
                          act(
                            {
                              op: "update_ticket",
                              id: t.id,
                              status: "In review",
                              ...(replies[t.id]?.trim()
                                ? { reply: replies[t.id].trim() }
                                : {}),
                            },
                            () =>
                              setReplies((prev) => ({
                                ...prev,
                                [t.id]: "",
                              })),
                          )
                        }
                      >
                        In review
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        act(
                          {
                            op: "update_ticket",
                            id: t.id,
                            status: "Resolved",
                            ...(replies[t.id]?.trim()
                              ? { reply: replies[t.id].trim() }
                              : {}),
                          },
                          () =>
                            setReplies((prev) => ({ ...prev, [t.id]: "" })),
                        )
                      }
                    >
                      Resolve
                    </button>
                    {!isFromAdmin &&
                      t.target !== "Admin" &&
                      t.target !== "Developers" && (
                        <button
                          type="button"
                          className="outline amber-tint"
                          onClick={() =>
                            act(
                              {
                                op: "update_ticket",
                                id: t.id,
                                status: "In review",
                                target: "Admin",
                                ...(replies[t.id]?.trim()
                                  ? { reply: replies[t.id].trim() }
                                  : {}),
                              },
                              () => {
                                setReplies((prev) => ({
                                  ...prev,
                                  [t.id]: "",
                                }));
                                notice("Forwarded to Admin");
                              },
                            )
                          }
                        >
                          Forward to Admin
                        </button>
                      )}
                  </div>
                </>
              )}
            </div>
          );
        })}
        {!visible.length && (
          <aside>
            {te
              ? "ఈ విభాగంలో టికెట్లు లేవు."
              : "No support tickets right now."}
          </aside>
        )}
      </div>

      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          act(
            { op: "create_ticket", subject, message, target: "Admin" },
            () => {
              setSubject("");
              setMessage("");
              notice("Issue forwarded live to Admin");
            },
          );
        }}
      >
        <b>
          {te
            ? "సమస్యను అడ్మిన్‌కు పంపండి"
            : "Report issue to Admin"}
        </b>
        <small>
          Anything beyond the shop (payments, app bugs, technical or account
          issues) is sent live to Admin.
        </small>
        <label>
          Subject
          <input
            required
            maxLength={90}
            placeholder="e.g. Scanner issue, payment mismatch, stock sync problem"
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
            placeholder="Describe what happened so Admin can check immediately..."
            value={message}
            onChange={(e) => setMessage(e.target.value)}
          />
        </label>
        <button className="primary">Send to Admin</button>
      </form>
    </div>
  );
}

function MerchantSecurityCard() {
  const { state: s, act, notice } = useApp();
  const [totpSetup, setTotpSetup] = useState<{ secret: string; uri: string }>();
  const [code, setCode] = useState("");
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  return (
    <div className="stack">
      <PhonePushControl roleLabel="merchant" />
      <div className="card stack mfa-card">
      <div className="row between wrap">
        <b>Store Corporate Security (Password, 2FA &amp; Sessions)</b>
        <span className={"inv-badge " + (s.merchantTotpEnabled ? "ok" : "low")}>
          {s.merchantTotpEnabled ? "2FA Active ✓" : "2FA Off"}
        </span>
      </div>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          act(
            {
              op: "change_password",
              currentPassword: curPw,
              newPassword: newPw,
            },
            () => {
              setCurPw("");
              setNewPw("");
              notice("Merchant password updated & older sessions signed out!");
            },
          );
        }}
      >
        <small>Change your Owner / Staff login password:</small>
        <div className="row wrap">
          <input
            type="password"
            required
            placeholder="Current password"
            value={curPw}
            onChange={(e) => setCurPw(e.target.value)}
          />
          <input
            type="password"
            required
            minLength={8}
            maxLength={64}
            placeholder="New strong password"
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
          />
          <button type="submit" className="primary">
            Update Password
          </button>
        </div>
        <PasswordStrength password={newPw} />
      </form>
      {s.merchantTotpEnabled ? (
        <div className="stack">
          <small>
            2FA is active for your account. You can sign in directly using the{" "}
            <b>2FA Code</b> tab or use it as a 2nd check after your password.
          </small>
          <div className="row wrap merchant-security-actions">
            <button
              type="button"
              className="outline"
              onClick={() =>
                act({ op: "disable_totp" }, () => notice("Store 2FA disabled"))
              }
            >
              Disable 2FA
            </button>
            <button
              type="button"
              className="outline"
              onClick={() => act({ op: "logout_all" })}
            >
              Sign out all store devices
            </button>
          </div>
        </div>
      ) : totpSetup ? (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            act({ op: "confirm_totp", code }, () => {
              setTotpSetup(undefined);
              setCode("");
              notice("Store 2FA activated!");
            });
          }}
        >
          <div className="row wrap">
            <QR value={totpSetup.uri} size={140} label="Store 2FA QR" />
            <div className="stack grow">
              <small>Scan with Authenticator app or enter secret:</small>
              <code className="mfa-secret">{totpSetup.secret}</code>
              <input
                required
                inputMode="numeric"
                maxLength={6}
                placeholder="6-digit code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              />
              <div className="row wrap">
                <button type="submit" className="primary">
                  Confirm 2FA
                </button>
                <button type="button" onClick={() => setTotpSetup(undefined)}>
                  Cancel
                </button>
              </div>
            </div>
          </div>
        </form>
      ) : (
        <div className="row wrap merchant-security-actions">
          <button
            type="button"
            className="outline blue-tint"
            onClick={() =>
              act({ op: "setup_totp" }, (res) => setTotpSetup(res))
            }
          >
            Enable 2FA Authenticator
          </button>
          <button
            type="button"
            className="outline"
            onClick={() => act({ op: "logout_all" })}
          >
            Sign out all store devices
          </button>
        </div>
      )}
      </div>
    </div>
  );
}

function MerchantClearanceAgent() {
  const { state: s, act, notice } = useApp();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{
    engine: string;
    summary: string;
    deals: {
      productId: number;
      productName: string;
      nameTe?: string;
      unit: string;
      batchCode?: string;
      expiryDate?: string;
      daysLeft?: number;
      remainingQty?: number;
      currentPrice: number;
      costPrice?: number;
      mrpPrice?: number;
      proposedPrice: number;
      discountPct: number;
      projectedProfitPaise?: number;
      urgency: "Critical" | "Soon" | "Slow";
      reason: string;
    }[];
  }>();

  async function scan() {
    setBusy(true);
    try {
      const res = await fetch("/api/ai/expiry-clearance", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-neki": "merchant" },
        body: JSON.stringify({ store: s.store?.id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Clearance scan failed");
      setReport(data);
    } catch (err: any) {
      notice(err?.message || "Could not scan expiring stock", true);
    } finally {
      setBusy(false);
    }
  }

  function applyDeals(
    deals: NonNullable<typeof report>["deals"],
    label: string,
  ) {
    if (!deals.length) return;
    act(
      {
        op: "bulk_reprice",
        updates: deals.map((d) => ({
          id: d.productId,
          price: d.proposedPrice,
          reason: d.reason,
        })),
      },
      () => {
        notice(label);
        void scan();
      },
    );
  }

  return (
    <div className="card stack restock-card">
      <div className="row between wrap">
        <div>
          <b>Expiring &amp; Slow-Item Discounts</b>
          <small>
            {" "}
            · Mark down items expiring soon while protecting your cost
          </small>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          {report && report.deals.length > 0 && (
            <button
              type="button"
              className="primary"
              onClick={() =>
                applyDeals(
                  report.deals,
                  `Applied ${report.deals.length} clearance price(s)`,
                )
              }
            >
              Apply All ({report.deals.length})
            </button>
          )}
          <button
            type="button"
            className="outline blue-tint"
            disabled={busy}
            onClick={scan}
          >
            <Sparkles size={14} />
            <span>
              {busy
                ? "Scanning..."
                : report
                  ? "Re-scan"
                  : "Scan Expiry & Slow Stock"}
            </span>
          </button>
        </div>
      </div>
      {report && (
        <div className="stack">
          <small>
            <b>{report.engine}:</b> {report.summary}
          </small>
          {report.deals.length > 0 && (
            <div className="restock-scroll-list">
              {report.deals.map((d) => (
                <div key={d.productId} className="row between wrap restock-row">
                  <div className="grow">
                    <div className="row wrap">
                      <b>{d.productName}</b>
                      {d.nameTe && <span className="te-pill">{d.nameTe}</span>}
                      <span
                        className={
                          "inv-badge " +
                          (d.urgency === "Critical"
                            ? "out"
                            : d.urgency === "Soon"
                              ? "low"
                              : "blue-tint")
                        }
                      >
                        {d.urgency === "Slow"
                          ? "Slow Stock"
                          : `Exp ${d.daysLeft ?? 0}d`}
                      </span>
                    </div>
                    <small>
                      {money(d.currentPrice)} → <b>{money(d.proposedPrice)}</b> (-
                      {d.discountPct}%)
                      {d.projectedProfitPaise !== undefined &&
                        ` · Profit ${money(d.projectedProfitPaise)}`}
                    </small>
                    <small>{d.reason}</small>
                  </div>
                  <button
                    type="button"
                    className="outline"
                    onClick={() =>
                      applyDeals(
                        [d],
                        `Applied -${d.discountPct}% clearance on ${d.productName}`,
                      )
                    }
                  >
                    Apply {money(d.proposedPrice)}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MerchantRestockPlanner({
  onOpenBatch,
}: {
  onOpenBatch: (draft: { productId: number; qty: number; costPrice?: number }) => void;
}) {
  const { state: s, act, notice } = useApp();
  const [busy, setBusy] = useState(false);
  const [prioFilter, setPrioFilter] = useState<"All" | "High" | "Medium" | "Low">("All");
  const [plan, setPlan] = useState<{
    engine: string;
    summary: string;
    restock: {
      productId: number;
      productName: string;
      nameTe?: string;
      unit?: string;
      currentStock: string;
      rawStock?: number;
      recommendedAdd: string;
      suggestedQtyNum?: number;
      costPrice?: number;
      priority: "High" | "Medium" | "Low";
      reason: string;
    }[];
  }>();

  const counts = plan
    ? {
        High: plan.restock.filter((r) => r.priority === "High").length,
        Medium: plan.restock.filter((r) => r.priority === "Medium").length,
        Low: plan.restock.filter((r) => r.priority === "Low").length,
      }
    : undefined;

  const estimatedBudget = plan
    ? plan.restock.reduce((sum, r) => {
        const prod = s.products.find((x) => x.id === r.productId);
        const unitCost = r.costPrice ?? prod?.costPrice;
        const qtyNum = r.suggestedQtyNum ?? 0;
        if (!unitCost || !qtyNum || !prod) return sum;
        return sum + Math.round((unitCost * qtyNum) / (loose(prod) ? 1000 : 1));
      }, 0)
    : 0;

  const visibleRestock = plan
    ? plan.restock.filter((r) => prioFilter === "All" || r.priority === prioFilter)
    : [];

  return (
    <div className="card stack restock-card">
      <div className="row between wrap">
        <div>
          <b>Low-Stock Buy List</b>
          <small>
            {" "}
            · Suggested supplier quantities based on recent orders for{" "}
            {s.store?.name || "your shop"}
          </small>
        </div>
        <button
          type="button"
          className="outline blue-tint"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              const res = await fetch("/api/ai/merchant-restock", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "x-neki": "merchant",
                },
                body: JSON.stringify({ store: s.store?.id }),
              });
              const data = await res.json();
              if (!res.ok) throw new Error(data.message || "Could not analyze");
              setPlan(data);
              setPrioFilter("All");
            } catch (e: any) {
              notice(e?.message || "AI restock check failed", true);
            } finally {
              setBusy(false);
            }
          }}
        >
          <Sparkles size={14} />
          <span>{busy ? "Analyzing stock..." : plan ? "Refresh AI Plan" : "Get AI Restock Plan"}</span>
        </button>
      </div>
      {plan && (
        <div className="stack">
          <div className="row between wrap">
            <small>
              <b>{plan.engine}:</b> {plan.summary}
            </small>
            {estimatedBudget > 0 && (
              <span className="inv-badge blue-tint">
                Est. supplier budget: {money(estimatedBudget)}
              </span>
            )}
          </div>
          {plan.restock.length > 0 && counts && (
            <div className="row wrap">
              {(["All", "High", "Medium", "Low"] as const).map((tier) => (
                <button
                  key={tier}
                  type="button"
                  className={"pill-btn" + (prioFilter === tier ? " active" : "")}
                  onClick={() => setPrioFilter(tier)}
                >
                  {tier === "All"
                    ? `All (${plan.restock.length})`
                    : `${tier} (${counts[tier]})`}
                </button>
              ))}
            </div>
          )}
          <div className="restock-scroll-list">
            {visibleRestock.map((r) => {
              const prod = s.products.find((x) => x.id === r.productId);
              const teLabel = r.nameTe || (prod ? productTeluguLabel(prod) : undefined);
              const qtyNum =
                r.suggestedQtyNum ??
                (prod ? (loose(prod) ? 5000 : 12) : 10);
              const unitCost = r.costPrice ?? prod?.costPrice;
              const estLineCost =
                unitCost && prod
                  ? Math.round((unitCost * qtyNum) / (loose(prod) ? 1000 : 1))
                  : undefined;
              return (
                <div key={r.productId} className="restock-row row between wrap">
                  <div className="row" style={{ minWidth: 0, flex: "1 1 240px" }}>
                    {prod && <Photo p={prod} />}
                    <div className="stack-tight" style={{ minWidth: 0 }}>
                      <div className="row wrap">
                        <span
                          className={
                            "inv-badge " +
                            (r.priority === "High"
                              ? "out"
                              : r.priority === "Medium"
                                ? "low"
                                : "blue-tint")
                          }
                        >
                          {r.priority}
                        </span>
                        <b>{r.productName}</b>
                        {teLabel && (
                          <small style={{ color: "#0e6b4a", fontWeight: 600 }}>
                            {teLabel}
                          </small>
                        )}
                      </div>
                      <small>
                        Now: <b>{r.currentStock}</b> · {r.reason}
                        {estLineCost ? ` · Est. cost ${money(estLineCost)}` : ""}
                      </small>
                    </div>
                  </div>
                  <div className="row wrap">
                    <button
                      type="button"
                      className="outline enter-btn"
                      onClick={() =>
                        onOpenBatch({
                          productId: r.productId,
                          qty: qtyNum,
                          costPrice: unitCost,
                        })
                      }
                    >
                      + Batch ({r.recommendedAdd})
                    </button>
                    {prod && (
                      <button
                        type="button"
                        className="primary enter-btn"
                        onClick={() =>
                          act(
                            {
                              op: "product",
                              previous: prod.stock,
                              product: { ...prod, stock: prod.stock + qtyNum },
                            },
                            () => notice(`Added +${r.recommendedAdd} to ${prod.name}`),
                          )
                        }
                      >
                        Quick +{r.recommendedAdd}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {!visibleRestock.length && (
              <small>No items in this priority tier.</small>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type VoiceChatTurn = {
  id: string;
  role: "user" | "assistant";
  text: string;
  imageUrl?: string;
  actions?: { tool: string; summary: string; ok: boolean; tabHint?: string }[];
  quickReplies?: string[];
  suggestedTab?: string;
  engine?: string;
};

function MerchantVoiceCopilotModal({
  storeName,
  storeCode,
  staffRole,
  onNavigateTab,
  close,
}: {
  storeName: string;
  storeCode: string;
  staffRole: StaffRole;
  onNavigateTab: (tab: string) => void;
  close: () => void;
}) {
  const { notice } = useApp();
  const [voiceLang, setVoiceLang] = useState<"en-IN" | "te-IN">("en-IN");
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speakingNow, setSpeakingNow] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [recordingAudio, setRecordingAudio] = useState(false);
  const [interimText, setInterimText] = useState("");
  const [interactionId, setInteractionId] = useState<string | undefined>();
  const [pendingDraft, setPendingDraft] = useState<any>();
  const [sessionFocus, setSessionFocus] = useState<any>();
  const [queuedImage, setQueuedImage] = useState("");
  const queuedImageRef = useRef("");
  queuedImageRef.current = queuedImage;
  const [turns, setTurns] = useState<VoiceChatTurn[]>([
    {
      id: "welcome",
      role: "assistant",
      text: `Namaste! I'm Vinsa, your ${storeName} store assistant. Speak or type in English or Telugu to create products (with Telugu names & wholesale cases/sheets), update daily rates & MRPs, accept orders, quote lists, handle tickets, or get today's report (in ₹ & lakhs).`,
    },
  ]);
  const feedRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<any>(null);
  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    feedRef.current?.scrollTo({
      top: feedRef.current.scrollHeight,
      behavior: "smooth",
    });
  }, [turns, busy]);

  useEffect(() => {
    const loadVoices = () => {
      try {
        window.speechSynthesis?.getVoices?.();
      } catch {}
    };
    loadVoices();
    window.speechSynthesis?.addEventListener?.("voiceschanged", loadVoices);
    return () => {
      try {
        window.speechSynthesis?.removeEventListener?.("voiceschanged", loadVoices);
        recRef.current?.stop?.();
        mediaRecRef.current?.stop?.();
        window.speechSynthesis?.cancel();
      } catch {
        // ignore cleanup errors
      }
    };
  }, []);

  function pickNaturalVoice(targetLang: string, voices: SpeechSynthesisVoice[]) {
    const wantPrefix = targetLang.slice(0, 2).toLowerCase();
    const scoreVoice = (v: SpeechSynthesisVoice) => {
      const lang = v.lang.toLowerCase();
      const name = v.name.toLowerCase();
      let s = 0;
      if (lang === targetLang.toLowerCase()) s += 50;
      else if (lang.startsWith(wantPrefix)) s += 28;
      else if (lang.includes("-in")) s += 14;
      if (/natural|neural|google|microsoft\s+(?:neerja|ravi|shruti|heera)/i.test(name)) s += 30;
      if (!v.localService) s += 6;
      return s;
    };
    return [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a))[0];
  }

  function speakOut(text: string) {
    if (!autoSpeak || !text.trim() || !window.speechSynthesis) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text
        .replace(/[*_`#]/g, "")
        .replace(/₹\s*([\d,]+(?:\.\d+)?)/g, "$1 rupees")
        .replace(/\s*·\s*/g, ", ")
        .replace(/\bpcs\b/gi, "pieces")
        .replace(/%/g, " percent")
        .trim();
      const u = new SpeechSynthesisUtterance(clean);
      const voices = window.speechSynthesis.getVoices?.() || [];
      const hasTelugu = /[\u0C00-\u0C7F]/.test(clean);
      const targetLang = hasTelugu || voiceLang === "te-IN" ? "te-IN" : "en-IN";
      u.lang = targetLang;
      const bestVoice = pickNaturalVoice(targetLang, voices);
      if (bestVoice) u.voice = bestVoice;
      u.rate = hasTelugu ? 0.94 : 0.98;
      u.pitch = 1.03;
      u.volume = 1.0;
      u.onstart = () => setSpeakingNow(true);
      u.onend = () => setSpeakingNow(false);
      u.onerror = () => setSpeakingNow(false);
      window.speechSynthesis.speak(u);
    } catch {
      setSpeakingNow(false);
    }
  }

  async function sendTurn(opts: {
    text?: string;
    alternatives?: string[];
    audioBase64?: string;
    audioMime?: string;
    imageDataUrl?: string;
  }) {
    const clean = (opts.text || "").trim();
    const imgToSend = opts.imageDataUrl ?? queuedImageRef.current;
    if (!clean && !opts.audioBase64 && !imgToSend) return;
    setBusy(true);
    setInterimText("");
    if (imgToSend) setQueuedImage("");
    const userTurnId = "u-" + Date.now();
    const userLabel =
      clean || (imgToSend ? "📷 Photo sent to Vinsa Vision + Voice…" : "🎙️ Voice message sent…");
    setTurns((prev) => [
      ...prev,
      { id: userTurnId, role: "user", text: userLabel, ...(imgToSend ? { imageUrl: imgToSend } : {}) },
    ]);
    if (opts.text) setInput("");

    try {
      const r = await fetch("/api/ai/voice-copilot", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neki": "merchant",
        },
        body: JSON.stringify({
          ...(clean ? { message: clean } : {}),
          ...(opts.alternatives?.length ? { alternatives: opts.alternatives } : {}),
          ...(opts.audioBase64
            ? { audioBase64: opts.audioBase64, audioMime: opts.audioMime }
            : {}),
          ...(imgToSend ? { imageDataUrl: imgToSend } : {}),
          previousInteractionId: interactionId,
          pendingDraft,
          sessionFocus,
        }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d?.message || "Voice assistant failed");
      if (d.interactionId) setInteractionId(d.interactionId);
      setPendingDraft(d.pendingDraft);
      if (d.sessionFocus) setSessionFocus(d.sessionFocus);
      const botText = String(d.reply || "Done!");
      setTurns((prev) => [
        ...prev.map((t) =>
          t.id === userTurnId && d.transcript && d.transcript !== clean
            ? { ...t, text: d.transcript }
            : t,
        ),
        {
          id: "a-" + Date.now(),
          role: "assistant",
          text: botText,
          actions: Array.isArray(d.executedActions) ? d.executedActions : undefined,
          quickReplies: Array.isArray(d.quickReplies) ? d.quickReplies : undefined,
          suggestedTab: d.suggestedTab,
          engine: d.engine,
        },
      ]);
      speakOut(String(d.spokenReply || botText));
    } catch (err: any) {
      const msg = err?.message || "Could not reach Vinsa Voice Copilot";
      notice(msg, true);
      setTurns((prev) => [
        ...prev,
        { id: "err-" + Date.now(), role: "assistant", text: `⚠️ ${msg}` },
      ]);
    } finally {
      setBusy(false);
    }
  }

  async function toggleSpeechMic() {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      // ignore
    }
    if (listening && recRef.current) {
      try {
        recRef.current.stop();
      } catch {}
      setListening(false);
      return;
    }
    const perm = await requestMicPermissionForVoice();
    if (perm === "denied") {
      notice("Microphone blocked. Allow mic permission in browser address bar.", true);
      return;
    }
    const SR =
      (window as any).SpeechRecognition ||
      (window as any).webkitSpeechRecognition;
    if (!SR) {
      void toggleAudioClipRecord();
      return;
    }
    const rec = new SR();
    rec.lang = voiceLang;
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    recRef.current = rec;
    let finalSpoken = "";
    const altSegments: string[][] = [];
    setListening(true);
    setInterimText("Listening…");
    rec.onresult = (ev: any) => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const resObj = ev.results[i];
        const txt = resObj[0]?.transcript || "";
        if (resObj.isFinal) {
          finalSpoken += " " + txt;
          const alts: string[] = [];
          for (let j = 0; j < Math.min(5, resObj.length || 1); j++) {
            const altTxt = String(resObj[j]?.transcript || "").trim();
            if (altTxt) alts.push(altTxt);
          }
          if (alts.length) altSegments.push(alts);
        } else {
          interim += txt;
        }
      }
      setInterimText((finalSpoken + " " + interim).trim());
    };
    rec.onerror = () => {
      setListening(false);
      setInterimText("");
    };
    rec.onend = () => {
      setListening(false);
      const spoken = finalSpoken.trim();
      setInterimText("");
      if (spoken) {
        const mergedAlts = Array.from(
          new Set(
            [1, 2, 3, 4]
              .map((idx) => altSegments.map((seg) => seg[idx] || seg[0] || "").join(" ").trim())
              .filter((a) => a && a !== spoken),
          ),
        );
        void sendTurn({ text: spoken, alternatives: mergedAlts });
      }
    };
    rec.start();
  }

  async function toggleAudioClipRecord() {
    if (recordingAudio && mediaRecRef.current) {
      mediaRecRef.current.stop();
      setRecordingAudio(false);
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      notice("Voice recording unsupported — type your command below", true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      audioChunksRef.current = [];
      mediaRecRef.current = mr;
      mr.ondataavailable = (e) => {
        if (e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      mr.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: mr.mimeType || "audio/webm",
        });
        if (blob.size < 200) return;
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = String(reader.result || "");
          const b64 = dataUrl.split(",")[1];
          if (b64) {
            void sendTurn({
              audioBase64: b64,
              audioMime: mr.mimeType || "audio/webm",
            });
          }
        };
        reader.readAsDataURL(blob);
      };
      mr.start();
      setRecordingAudio(true);
    } catch {
      notice("Microphone unavailable", true);
    }
  }

  const starters = [
    "Morning brief",
    "Give today's sales & stock report",
    "What's out of stock?",
    "AI restock plan",
    "Expiring batches",
    "Accept all submitted orders",
    "Add new product",
    "Index Telugu catalog",
  ];

  return (
    <Pop title={`Vinsa Voice AI · ${storeName}`} close={close}>
      <div className="stack voice-copilot-shell">
        <div className="voice-scope-bar row between wrap">
          <span className="voice-lock-pill">
            <Lock size={12} /> Scoped strictly to {storeName} ({storeCode}) · {staffRole}
          </span>
          <div className="row" style={{ gap: 6 }}>
            <button
              type="button"
              className={"pill-btn" + (voiceLang === "en-IN" ? " active" : "")}
              onClick={() => setVoiceLang("en-IN")}
            >
              EN-IN
            </button>
            <button
              type="button"
              className={"pill-btn" + (voiceLang === "te-IN" ? " active" : "")}
              onClick={() => setVoiceLang("te-IN")}
            >
              తెలుగు
            </button>
            <button
              type="button"
              className="outline voice-icon-btn"
              title={
                speakingNow
                  ? "Stop speaking now"
                  : autoSpeak
                    ? "Mute auto-speak"
                    : "Speak replies aloud"
              }
              aria-label={autoSpeak ? "Mute auto-speak" : "Speak replies aloud"}
              onClick={() => {
                if (speakingNow) {
                  window.speechSynthesis?.cancel();
                  setSpeakingNow(false);
                  return;
                }
                if (autoSpeak) window.speechSynthesis?.cancel();
                setAutoSpeak((v) => !v);
              }}
            >
              {autoSpeak ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button
              type="button"
              className="outline voice-icon-btn"
              title="Start new conversation"
              aria-label="Reset voice chat"
              onClick={() => {
                setInteractionId(undefined);
                setPendingDraft(undefined);
                window.speechSynthesis?.cancel();
                setTurns([
                  {
                    id: "reset-" + Date.now(),
                    role: "assistant",
                    text: `Fresh session ready for ${storeName}. Tell me what you'd like to do!`,
                  },
                ]);
              }}
            >
              <RotateCcw size={14} />
            </button>
          </div>
        </div>

        <div className="voice-starters">
          {starters.map((sPrompt) => (
            <button
              key={sPrompt}
              type="button"
              className="pill-btn"
              disabled={busy}
              onClick={() => void sendTurn({ text: sPrompt })}
            >
              {sPrompt}
            </button>
          ))}
        </div>

        <div className="voice-chat-feed" ref={feedRef}>
          {turns.map((t) => (
            <div key={t.id} className={"voice-msg " + t.role}>
              <div className="voice-bubble">
                {t.imageUrl && (
                  <img
                    src={t.imageUrl}
                    alt="Attached product or bill"
                    className="voice-turn-img"
                  />
                )}
                {t.text}
              </div>
              {t.actions && t.actions.length > 0 && (
                <div className="voice-action-chips">
                  {t.actions.map((a, idx) => (
                    <button
                      key={idx}
                      type="button"
                      className="inv-badge blue-tint voice-act-chip"
                      onClick={() => {
                        if (a.tabHint) {
                          onNavigateTab(a.tabHint);
                          close();
                        }
                      }}
                    >
                      ✓ {a.summary}
                      {a.tabHint ? ` · Open ${a.tabHint} ↗` : ""}
                    </button>
                  ))}
                </div>
              )}
              {t.quickReplies && t.quickReplies.length > 0 && (
                <div className="voice-quick-replies">
                  {t.quickReplies.map((qr) => (
                    <button
                      key={qr}
                      type="button"
                      className="pill-btn"
                      onClick={() => void sendTurn({ text: qr })}
                    >
                      {qr}
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
          {busy && (
            <div className="voice-msg assistant">
              <div className="voice-bubble voice-thinking">
                <Sparkles size={14} /> Vinsa is running store actions…
              </div>
            </div>
          )}
        </div>

        {interimText && (
          <small className="voice-interim-bar">🎙️ {interimText}</small>
        )}

        {queuedImage && (
          <div className="voice-queued-photo row between">
            <div className="row" style={{ gap: 8, minWidth: 0 }}>
              <img src={queuedImage} alt="Queued product or bill" />
              <small>
                Photo attached — speak/type command (e.g. "Add 10", "What is this?", "Read bill") or tap Send
              </small>
            </div>
            <button
              type="button"
              className="outline"
              aria-label="Remove attached photo"
              style={{ minHeight: 28, padding: "2px 8px", flexShrink: 0 }}
              onClick={() => setQueuedImage("")}
            >
              <X size={14} />
            </button>
          </div>
        )}

        <form
          className="voice-input-dock"
          onSubmit={(e) => {
            e.preventDefault();
            void sendTurn({ text: input });
          }}
        >
          <button
            type="button"
            className={"voice-mic-cta " + (listening || recordingAudio ? "active" : "")}
            aria-label={listening || recordingAudio ? "Stop listening" : "Speak to Vinsa"}
            title="Tap to speak (English / Telugu)"
            onClick={() => void toggleSpeechMic()}
          >
            <Mic size={18} />
          </button>
          <label
            className="outline voice-photo-btn"
            title="Attach or snap product / dealer bill photo for Vinsa Vision + Voice"
            aria-label="Attach or snap product or dealer bill photo"
          >
            <ImagePlus size={17} />
            <input
              type="file"
              accept="image/*"
              capture="environment"
              style={{ display: "none" }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                readImageFile(f, 8000000, notice, (url) => setQueuedImage(url));
                e.target.value = "";
              }}
            />
          </label>
          <input
            type="text"
            placeholder={
              pendingDraft
                ? "Answer by voice or type details (e.g. 2 cases, MRP 65, buy 50, sell 60)…"
                : queuedImage
                  ? "Say or type what to do with this photo (or tap Send)…"
                  : `Speak or ask ${storeName} AI (e.g. add Lux soap, stock report, accept PK1001)…`
            }
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
          <button
            type="submit"
            className="primary voice-send-btn"
            disabled={busy || (!input.trim() && !queuedImage)}
            aria-label="Send message"
          >
            <Send size={15} />
          </button>
        </form>
      </div>
    </Pop>
  );
}

export default function Merchant() {
  const { state: s, act, notice } = useApp();
  const [alertsOpen, setAlertsOpen] = useState(false);
  const { feed, notification, unread, dismiss } = useOrderUpdates(alertsOpen);
  const role: StaffRole = s.staffRole || "Owner";
  const canManageCatalog = role === "Owner" || role === "Manager";
  const canQuote = role !== "Cashier";
  const [lang, setLang] = cache<"en" | "te">("neki:lang", "en");
  const te = lang === "te";
  const [page, V] = useState("Queue"),
    [q, Q] = useState(""),
    [product, B] = useState<Product & { reserved?: number }>(),
    [modalName, setModalName] = useState(""),
    [modalNameTe, setModalNameTe] = useState(""),
    [modalProductType, setModalProductType] = useState(""),
    [modalAliases, setModalAliases] = useState(""),
    [modalUnit, setModalUnit] = useState("1 pack"),
    [modalStock, setModalStock] = useState(0),
    [priceDraft, setPriceDraft] = useState(0),
    [costDraft, setCostDraft] = useState(0),
    [mrpDraft, setMrpDraft] = useState(""),
    [modalPromoKind, setModalPromoKind] = useState<PromoKind>("none"),
    [modalPromoBuyQty, setModalPromoBuyQty] = useState("1"),
    [modalPromoGetQty, setModalPromoGetQty] = useState("1"),
    [modalPromoGiftText, setModalPromoGiftText] = useState("Free small pack"),
    [modalPromoBundlePriceInr, setModalPromoBundlePriceInr] = useState(""),
    [modalPromoLabel, setModalPromoLabel] = useState(""),
    [modalPackName, setModalPackName] = useState("Case"),
    [modalPacksPerCase, setModalPacksPerCase] = useState(""),
    [modalItemsPerPack, setModalItemsPerPack] = useState(""),
    [modalAddCases, setModalAddCases] = useState("1"),
    [mrpUnlocked, setMrpUnlocked] = useState(false),
    [newMrpOpen, setNewMrpOpen] = useState(false),
    [newMrpVal, setNewMrpVal] = useState(""),
    [newMrpSell, setNewMrpSell] = useState(""),
    [newMrpCost, setNewMrpCost] = useState(""),
    [newMrpStock, setNewMrpStock] = useState("0"),
    [newMrpRetire, setNewMrpRetire] = useState(true),
    [ruleMode, setRuleMode] = useState<PricingMode>("manual"),
    [ruleTarget, setRuleTarget] = useState("5"),
    [ruleHold, setRuleHold] = useState(true),
    [ruleRounding, setRuleRounding] = useState<PricingRounding>("nearest_1"),
    [ruleBasis, setRuleBasis] = useState<CostBasis>("latest"),
    [simCostDraft, setSimCostDraft] = useState(""),
    [editPhoto, setEditPhoto] = useState(""),
    [removePhoto, setRemovePhoto] = useState(false),
    [qrPhoto, setQrPhoto] = useState(""),
    [removeQr, setRemoveQr] = useState(false),
    [showImport, setShowImport] = useState(false),
    [showBatch, setShowBatch] = useState(false),
    [batchDraft, setBatchDraft] = useState<
      { productId: number; qty: number; costPrice?: number } | undefined
    >(),
    [showScan, setShowScan] = useState(false),
    [showVoice, setShowVoice] = useState(false),
    [showRateDesk, setShowRateDesk] = useState(false),
    [rateDeskTab, setRateDeskTab] = useState<"sheet" | "copilot">("sheet"),
    [filter, F] = useState("Active"),
    [invFilter, setInvFilter] = useState<"All" | "InStock" | "OutStock" | "LowStock" | "Inactive">("All"),
    [invCat, setInvCat] = useState<number>(-1),
    [indexBusy, setIndexBusy] = useState(false),
    [batchPhotoBusy, setBatchPhotoBusy] = useState(false),
    [invAiIds, setInvAiIds] = useState<number[] | undefined>(),
    [invToolTab, setInvToolTab] = useState<"none" | "quick" | "assistants">("none"),
    [invAiSubTab, setInvAiSubTab] = useState<"restock" | "expiry" | "telugu" | "photos">("restock"),
    [deepTicketFilter, setDeepTicketFilter] = useState("All");

  useNotificationDeepLink((url) => {
    const nextTab = url.searchParams.get("tab");
    const nextQ = url.searchParams.get("q");
    const tf = url.searchParams.get("ticketFilter");
    if (nextTab && tabs.includes(nextTab)) {
      V(nextTab);
    }
    if (nextQ !== null) {
      F("All");
      Q(nextQ);
    }
    if (tf) {
      setDeepTicketFilter(tf);
    }
    setAlertsOpen(false);
    window.scrollTo(0, 0);
  });

  function openProductModal(p: Product & { reserved?: number }) {
    setEditPhoto("");
    setRemovePhoto(false);
    setModalName(p.name);
    setModalNameTe(p.nameTe || productTeluguLabel(p) || "");
    setModalProductType(p.productType || "");
    setModalAliases(p.aliases);
    setModalUnit(p.unit);
    setModalStock(p.stock);
    setPriceDraft(p.price / 100);
    setCostDraft((p.costPrice || 0) / 100);
    setMrpDraft(p.mrpPrice ? String(p.mrpPrice / 100) : "");
    if (p.promo?.kind === "bogo") {
      setModalPromoKind("bogo");
      setModalPromoBuyQty(String(p.promo.buyQty));
      setModalPromoGetQty(String(p.promo.getQty));
      setModalPromoGiftText("Free small pack");
      setModalPromoBundlePriceInr("");
      setModalPromoLabel(p.promo.label || "");
    } else if (p.promo?.kind === "free_gift") {
      setModalPromoKind("free_gift");
      setModalPromoBuyQty(String(p.promo.buyQty));
      setModalPromoGetQty("1");
      setModalPromoGiftText(p.promo.giftText);
      setModalPromoBundlePriceInr("");
      setModalPromoLabel(p.promo.label || "");
    } else if (p.promo?.kind === "bundle_price") {
      setModalPromoKind("bundle_price");
      setModalPromoBuyQty(String(p.promo.buyQty));
      setModalPromoGetQty("1");
      setModalPromoGiftText("Free small pack");
      setModalPromoBundlePriceInr(String(p.promo.bundlePrice / 100));
      setModalPromoLabel(p.promo.label || "");
    } else {
      setModalPromoKind("none");
      setModalPromoBuyQty("1");
      setModalPromoGetQty("1");
      setModalPromoGiftText("Free small pack");
      setModalPromoBundlePriceInr("");
      setModalPromoLabel("");
    }
    setModalPackName(p.packSpec?.packName || "Case");
    setModalPacksPerCase(
      p.packSpec?.packsPerCase ? String(p.packSpec.packsPerCase) : "",
    );
    setModalItemsPerPack(
      p.packSpec?.itemsPerPack ? String(p.packSpec.itemsPerPack) : "",
    );
    setModalAddCases("1");
    const pr = p.pricingRule;
    setRuleMode(pr?.mode || "manual");
    setRuleTarget(
      pr
        ? String(pr.mode === "min_profit" ? pr.targetValue / 100 : pr.targetValue)
        : "5",
    );
    setRuleHold(pr?.holdOnDrop ?? true);
    setRuleRounding(pr?.rounding || (loose(p) ? "exact" : "nearest_1"));
    setRuleBasis(pr?.costBasis || "latest");
    setSimCostDraft(p.costPrice ? String(p.costPrice / 100) : "");
    setMrpUnlocked(false);
    setNewMrpOpen(false);
    setNewMrpVal(p.mrpPrice ? String(Math.round(p.mrpPrice / 100) + 5) : "");
    setNewMrpSell(String(p.price / 100));
    setNewMrpCost(p.costPrice !== undefined ? String(p.costPrice / 100) : "");
    setNewMrpStock("0");
    setNewMrpRetire(true);
    B(p);
  }
  const orders = s.orders.filter((o) =>
    (o.id + " " + o.user.name + " " + o.user.phone)
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  const visibleOrders = orders.filter((o) =>
    filter === "Active"
      ? !terminal(o)
      : filter === "History"
        ? terminal(o)
        : filter === "Packing"
          ? ["Accepted", "Packing"].includes(o.status)
          : filter === "All" || o.status === filter,
  );
  const totals = s.orders.filter(
    (o) =>
      o.status === "Collected" &&
      time(o.created).split(",")[0] === time(Date.now()).split(",")[0],
  );
  const sum = (method = "") =>
    money(
      totals.reduce(
        (n, o) => n + (!method || o.method === method ? o.paid : 0),
        0,
      ),
    );
  const collectedWithCost = s.orders
    .filter((o) => o.status === "Collected")
    .flatMap((o) => o.lines)
    .map((l) => {
      const p = s.products.find((x) => x.id === l.id);
      if (p?.costPrice === undefined) return undefined;
      const revenue = cost(l, l.qty);
      const costTotal = cost({ ...l, price: p.costPrice }, l.qty);
      return { revenue, costTotal };
    })
    .filter((x): x is { revenue: number; costTotal: number } => Boolean(x));
  const marginRevenue = collectedWithCost.reduce((n, x) => n + x.revenue, 0);
  const marginCost = collectedWithCost.reduce((n, x) => n + x.costTotal, 0);

  const settings = s.settings;
  const storeCode = s.store?.code || "PK1001";
  const storeName = s.store?.name || "Pooja Kiranam";
  const storeUrl = location.origin + "/shop/store/" + storeCode;
  const openTicketsCount = (s.tickets || []).filter(
    (t) => t.status !== "Resolved",
  ).length;
  const tabs = [
    "Queue",
    ...(canQuote ? ["Lists"] : []),
    ...(canManageCatalog ? ["Inventory"] : []),
    "Tickets",
    ...(canManageCatalog ? ["Settings"] : []),
    "Reports",
    ...(role === "Owner" ? ["Team"] : []),
  ];
  const lowStockItems = s.products.filter(
    (p) =>
      p.active && p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3)),
  );
  const expiringBatches = (s.batches || []).filter((b) => {
    const ms = Date.parse(b.expiryDate);
    return Number.isFinite(ms) && ms - Date.now() <= 14 * 86400000;
  });

  return (
    <main className="merchant">
      {notification && (
        <LiveUpdate
          key={notification.key}
          event={notification}
          dismiss={dismiss}
          open={() => {
            dismiss();
            if (notification.ticket) {
              V("Tickets");
              Q("");
            } else {
              V(notification.list ? "Lists" : "Queue");
              F("All");
              Q(notification.list ? "" : notification.id);
            }
            window.scrollTo(0, 0);
          }}
        />
      )}
      <header className="merchant-topbar">
        <div className="merchant-topbar-main">
          <Brand />
          <div className="merchant-topbar-right">
            <div className="order-filters" role="group" aria-label="Language">
              {(["en", "te"] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  aria-pressed={lang === code}
                  onClick={() => setLang(code)}
                >
                  {code === "en" ? "EN" : "తెలుగు"}
                </button>
              ))}
            </div>
            {s.staff && (
              <>
                <button
                  type="button"
                  aria-label="Merchant Notifications"
                  className="icon bell-btn"
                  title="Recent order, list, payment & ticket notifications"
                  onClick={() => setAlertsOpen(true)}
                >
                  <Bell />
                  {(unread ||
                    orders.some((o) => !terminal(o)) ||
                    openTicketsCount > 0) && (
                    <span className="unread" title="Active notifications" />
                  )}
                </button>
                <AccountMenu
                  name={s.staffName || "Staff"}
                  subtitle={`${s.staffRole || "Owner"} · ${storeName} (${storeCode})`}
                  badge={s.staffRole || "Owner"}
                  accent="teal"
                  items={[
                    {
                      label: "Help & Support Tickets",
                      detail: "Reply to customers or escalate to Admin",
                      badge: openTicketsCount,
                      icon: <LifeBuoy size={16} />,
                      onClick: () => V("Tickets"),
                    },
                    ...(canManageCatalog
                      ? [
                          {
                            label: "Phone Alerts & 2FA Security",
                            detail: "Notifications, 2FA & store hours",
                            icon: <ShieldCheck size={16} />,
                            onClick: () => V("Settings"),
                          },
                        ]
                      : []),
                    {
                      label: "Reports & Settlements",
                      detail: "UPI ledger & payouts",
                      icon: <BarChart3 size={16} />,
                      onClick: () => V("Reports"),
                    },
                    {
                      label: te ? "షాప్ చూడండి ↗" : "Open Customer Shop ↗",
                      detail: "View storefront as a customer",
                      icon: <Package size={16} />,
                      onClick: () =>
                        window.open(
                          s.store ? "/shop/store/" + storeCode : "/shop/",
                          "_blank",
                          "noopener,noreferrer",
                        ),
                    },
                    {
                      label: "Customer Login Portal ↗",
                      detail: "Switch to shopper sign-in",
                      icon: <Users size={16} />,
                      onClick: () =>
                        window.open(
                          "/shop/login",
                          "_blank",
                          "noopener,noreferrer",
                        ),
                    },
                  ]}
                  logoutLabel={te ? "సైన్ అవుట్" : "Sign out"}
                  onLogout={() => act({ op: "logout" })}
                  onLogoutAll={() => act({ op: "logout_all" })}
                />
              </>
            )}
          </div>
        </div>
      </header>
      {!s.staff ? (
        <div className="portal-login-grid">
          <section className="login-welcome merchant-welcome">
            <div className="welcome-badge">
              <span className="dot" />
              <span>STORE PARTNER PORTAL · {storeCode}</span>
            </div>
            <h1>
              Run {storeName}
              <br />
              in <em>real time.</em>
            </h1>
            <p className="welcome-sub">
              Accept customer baskets, price handwritten photo lists, scan product barcodes &amp; verify UPI pickups.
            </p>
            <div className="welcome-points">
              <div className="welcome-point">
                <span className="point-icon">1</span>
                <div>
                  <b>Live Order &amp; Packing Queue</b>
                  <small>Instant alerts for new pickup orders &amp; arrivals</small>
                </div>
              </div>
              <div className="welcome-point">
                <span className="point-icon">2</span>
                <div>
                  <b>Smart Packet Camera Scanner</b>
                  <small>Scan soap, atta or rice packets directly into stock</small>
                </div>
              </div>
              <div className="welcome-point">
                <span className="point-icon">3</span>
                <div>
                  <b>Direct ₹0-Fee UPI Settlement</b>
                  <small>Payments go straight to your store UPI &amp; ledger</small>
                </div>
              </div>
            </div>
          </section>
          <div className="card login-portal-card">
            <Auth />
            <div className="login-portal-footer row between wrap">
              <InstallAppButton roleLabel="merchant" className="outline topbar-pill" />
              <div className="row wrap" style={{ gap: 10 }}>
                <a
                  href={s.store ? "/shop/store/" + storeCode : "/shop/"}
                  {...portalLinkProps("/shop/")}
                >
                  {te ? "షాప్ ↗" : "Shop view ↗"}
                </a>
                <a href="/shop/login" {...portalLinkProps("/shop/login")}>
                  Customer login ↗
                </a>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <section className="merchant-hero-card">
            <div className="merchant-hero-top">
              <div className="merchant-hero-id">
                <span className="store-monogram" aria-hidden="true">
                  {storeCode.slice(0, 2)}
                </span>
                <div>
                  <div className="row wrap" style={{ gap: 8 }}>
                    <h1>{storeName}</h1>
                    <span
                      className={
                        "hero-status-pill " +
                        (s.store?.status === "Suspended" || settings.paused
                          ? "paused"
                          : "live")
                      }
                    >
                      <span className="pulse-dot" />
                      {s.store?.status === "Suspended" || settings.paused
                        ? "Paused"
                        : "Live"}
                    </span>
                  </div>
                  <small>
                    Merchant workspace · {storeCode} · {s.staffName || "Staff"}
                  </small>
                </div>
              </div>
              <div className="merchant-hero-actions">
                <button
                  type="button"
                  className="hero-pill-btn hero-voice-btn"
                  onClick={() => setShowVoice(true)}
                >
                  <Mic size={14} />
                  <span>{te ? "వాయిస్ AI" : "Voice AI"}</span>
                </button>
                <a
                  className="hero-pill-btn"
                  href={s.store ? "/shop/store/" + storeCode : "/shop/"}
                  {...portalLinkProps("/shop/")}
                >
                  {te ? "షాప్ ↗" : "Shop view ↗"}
                </a>
                <InstallAppButton
                  roleLabel="merchant"
                  compact
                  className="hero-pill-btn"
                />
              </div>
            </div>
            <div className="stat-strip stat-strip-4">
              <button
                type="button"
                className={
                  "stat-tile tile-blue" +
                  (orders.filter((o) => !terminal(o)).length > 0
                    ? " urgent"
                    : "")
                }
                onClick={() => {
                  V("Queue");
                  F("Active");
                }}
              >
                <strong>{orders.filter((o) => !terminal(o)).length}</strong>
                <span>{te ? "యాక్టివ్ ఆర్డర్లు" : "Active orders"}</span>
              </button>
              {canQuote && (
                <button
                  type="button"
                  className={
                    "stat-tile tile-indigo" +
                    (s.requests.filter((r) => !r.quote).length > 0
                      ? " urgent"
                      : "")
                  }
                  onClick={() => V("Lists")}
                >
                  <strong>{s.requests.filter((r) => !r.quote).length}</strong>
                  <span>{te ? "లిస్ట్‌లు" : "Lists to price"}</span>
                </button>
              )}
              {canManageCatalog && (
                <button
                  type="button"
                  className={
                    "stat-tile" + (lowStockItems.length > 0 ? " warn" : "")
                  }
                  onClick={() => V("Inventory")}
                >
                  <strong>{lowStockItems.length}</strong>
                  <span>{te ? "తక్కువ సరుకు" : "Low / out of stock"}</span>
                </button>
              )}
              <button
                type="button"
                className={
                  "stat-tile tile-indigo" +
                  (openTicketsCount > 0 ? " urgent" : "")
                }
                onClick={() => V("Tickets")}
              >
                <strong>{openTicketsCount}</strong>
                <span className="tile-label-inline">
                  <LifeBuoy size={13} />
                  <span>{te ? "సహాయం" : "Support"}</span>
                </span>
              </button>
            </div>
          </section>
          <NotificationPromptBanner roleLabel="merchant" />
          {s.store?.status === "Suspended" && (
            <aside className="stock-warning">
              <b>Store paused from new orders</b>
              <span>
                Existing orders and customer pickups continue normally.
              </span>
            </aside>
          )}
          <nav className="row tabs merchant-tabs">
            {tabs.map((t) => (
              <button
                aria-label={t === "Lists" ? "Shopping lists" : t}
                className={
                  (t === page ? "primary " : "") +
                  (t === "Tickets" ? "tab-support-pill" : "")
                }
                key={t}
                onClick={() => {
                  V(t);
                  Q("");
                }}
              >
                {t === "Queue" ? (
                  <>
                    <ClipboardList size={14} />
                    <span>
                      {(te ? "ఆర్డర్లు" : "Orders") +
                        (orders.filter((o) => !terminal(o)).length
                          ? " (" + orders.filter((o) => !terminal(o)).length + ")"
                          : "")}
                    </span>
                  </>
                ) : t === "Lists" ? (
                  <>
                    <FileText size={14} />
                    <span>
                      {(te ? "లిస్ట్‌లు" : "Lists") +
                        (s.requests.length ? " (" + s.requests.length + ")" : "")}
                    </span>
                  </>
                ) : t === "Inventory" ? (
                  <>
                    <Package size={14} />
                    <span>{te ? "సరుకు" : "Inventory"}</span>
                  </>
                ) : t === "Tickets" ? (
                  <>
                    <LifeBuoy size={14} />
                    <span>
                      {(te ? "టికెట్లు" : "Tickets") +
                        (openTicketsCount ? " (" + openTicketsCount + ")" : "")}
                    </span>
                  </>
                ) : t === "Settings" ? (
                  <>
                    <Settings size={14} />
                    <span>{te ? "సెట్టింగ్స్" : "Settings"}</span>
                  </>
                ) : t === "Reports" ? (
                  <>
                    <BarChart3 size={14} />
                    <span>{te ? "లెక్కలు" : "Reports"}</span>
                  </>
                ) : t === "Team" ? (
                  <>
                    <Users size={14} />
                    <span>{te ? "సిబ్బంది" : "Team"}</span>
                  </>
                ) : (
                  t
                )}
              </button>
            ))}
          </nav>
          {page === "Queue" && (
            <small className="workflow-help">
              {te
                ? "ఆర్డర్ వచ్చినప్పుడు Accept నొక్కి, ప్యాక్ చేసి, సిద్ధం చేయండి."
                : "Tap Accept, pack each item, then tap Mark ready."}
            </small>
          )}
          {page === "Lists" && (
            <small className="workflow-help">
              {te
                ? "కస్టమర్ లిస్ట్ తెరిచి, సరుకులు ఎంచుకొని ధర పంపండి."
                : "Open a customer's list, pick available items, and send the price."}
            </small>
          )}
          {page === "Queue" && (
            <input
              type="search"
              placeholder="Search order, phone or name"
              value={q}
              onChange={(e) => {
                Q(e.target.value);
                setInvAiIds(undefined);
              }}
            />
          )}
          {page === "Queue" && (
            <>
              <div className="row tabs order-status-pills">
                {[
                  "Active",
                  "Submitted",
                  "Packing",
                  "Ready",
                  "All",
                  "Cancelled",
                  "History",
                ].map((t) => (
                  <button
                    key={t}
                    className={filter === t ? "outline" : ""}
                    onClick={() => F(t)}
                  >
                    {t}
                  </button>
                ))}
              </div>
              {!visibleOrders.length && (
                <aside>
                  {q
                    ? "No matching orders."
                    : filter === "Active"
                      ? "New orders will appear here."
                      : "No orders in this filter."}
                </aside>
              )}
              <div className="board">
                {visibleOrders.map((o) => (
                  <Ticket key={o.id} o={o} />
                ))}
              </div>
            </>
          )}
          {page === "Lists" && (
            <div className="board">
              <Requests manageInventory={() => V("Inventory")} />
              {!s.requests.length && <p>No open requests.</p>}
            </div>
          )}
          {page === "Tickets" && (
            <div className="stack">
              <PhonePushControl roleLabel="merchant" compact />
              <small className="workflow-help">
                {te
                  ? "కస్టమర్ టికెట్లు లైవ్‌లో వస్తాయి. పరిష్కరించలేని లేదా సాంకేతిక సమస్యలను Admin కు పంపవచ్చు."
                  : "Live customer support tickets. Escalate unresolved or technical issues to Admin."}
              </small>
              <MerchantTickets
                canManage={canManageCatalog}
                te={te}
                initialFilter={deepTicketFilter}
              />
            </div>
          )}
          {page === "Inventory" && (
            <>
              <div className="card stack inv-workspace-card">
                <div className="inv-actions-bar">
                  <button
                    type="button"
                    className="primary"
                    onClick={() => setShowScan(true)}
                  >
                    <Camera size={16} /> Scan packet / Photo
                  </button>
                  <button
                    className="outline"
                    onClick={() =>
                      openProductModal({
                        id: -1,
                        name: "",
                        price: 0,
                        unit: "1 pack",
                        stock: 0,
                        aliases: "",
                        active: true,
                        cat: 0,
                      })
                    }
                  >
                    Add product
                  </button>
                  <button
                    type="button"
                    className="outline"
                    onClick={() => {
                      setRateDeskTab("sheet");
                      setShowRateDesk(true);
                    }}
                  >
                    <TrendingUp size={16} /> Daily Rate &amp; Margin Desk
                  </button>
                  <button
                    type="button"
                    className="outline blue-tint"
                    onClick={() => {
                      setRateDeskTab("copilot");
                      setShowRateDesk(true);
                    }}
                  >
                    <FileText size={16} /> Scan Dealer Receipt (+Stock)
                  </button>
                </div>

                <button
                  type="button"
                  className={
                    "inv-smart-toggle blue-tint" +
                    (invToolTab === "assistants" ? " active" : "")
                  }
                  style={{ width: "100%" }}
                  onClick={() =>
                    setInvToolTab((cur) =>
                      cur === "assistants" ? "none" : "assistants",
                    )
                  }
                >
                  <Sparkles size={15} />
                  <span>
                    Smart Tools · Batches · CSV · AI Restock &amp; Telugu
                    {lowStockItems.length + expiringBatches.length > 0
                      ? ` (${lowStockItems.length + expiringBatches.length})`
                      : ""}
                  </span>
                </button>
              </div>

              {invToolTab === "assistants" && (() => {
                const activeProds = s.products.filter((p) => p.active);
                const costEntered = activeProds.filter((p) => (p.costPrice || 0) > 0);
                const belowOrThin = costEntered.filter((p) => {
                  const m = grossMarginPercent(p.costPrice || 0, p.price) ?? 0;
                  return p.price < (p.costPrice || 0) || m < (p.pricingRule?.minMarginPct ?? 3);
                });
                const avgMarkup = costEntered.length
                  ? costEntered.reduce(
                      (acc, p) => acc + (priceMarkupPercent(p.costPrice || 0, p.price) || 0),
                      0,
                    ) / costEntered.length
                  : undefined;
                return (
                  <div className="card stack inv-assistant-drawer">
                    <div className="inv-pulse-strip">
                      <button
                        type="button"
                        className="pulse-chip"
                        onClick={() => setShowRateDesk(true)}
                      >
                        <span>Dealer costs</span>
                        <b>{costEntered.length} / {activeProds.length}</b>
                      </button>
                      <button
                        type="button"
                        className={"pulse-chip" + (belowOrThin.length > 0 ? " warn" : "")}
                        onClick={() => setShowRateDesk(true)}
                      >
                        <span>Margin alerts</span>
                        <b>{belowOrThin.length}</b>
                      </button>
                      <div className="pulse-chip">
                        <span>Avg markup</span>
                        <b>{avgMarkup !== undefined ? `${avgMarkup.toFixed(1)}%` : "Set costs"}</b>
                      </div>
                    </div>
                    <div className="inv-batch-import-grid">
                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          setBatchDraft(undefined);
                          setShowBatch(true);
                        }}
                      >
                        Add supplier batch
                      </button>
                      <button
                        type="button"
                        className="outline"
                        onClick={() => setShowImport(true)}
                      >
                        Import CSV
                      </button>
                    </div>
                    <div className="auth-segmented inv-smart-tabs" role="tablist" aria-label="Smart inventory tools">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={invAiSubTab === "restock"}
                        className={
                          "auth-seg-btn" +
                          (invAiSubTab === "restock" ? " active" : "")
                        }
                        onClick={() => setInvAiSubTab("restock")}
                      >
                        Low-Stock Buy List
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={invAiSubTab === "expiry"}
                        className={
                          "auth-seg-btn" +
                          (invAiSubTab === "expiry" ? " active" : "")
                        }
                        onClick={() => setInvAiSubTab("expiry")}
                      >
                        Expiring Discounts
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={invAiSubTab === "telugu"}
                        className={
                          "auth-seg-btn" +
                          (invAiSubTab === "telugu" ? " active" : "")
                        }
                        onClick={() => setInvAiSubTab("telugu")}
                      >
                        Telugu Names
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={invAiSubTab === "photos"}
                        className={
                          "auth-seg-btn" +
                          (invAiSubTab === "photos" ? " active" : "")
                        }
                        onClick={() => setInvAiSubTab("photos")}
                      >
                        Amazon Photos
                      </button>
                    </div>
                    {invAiSubTab === "restock" && (
                      <MerchantRestockPlanner
                        onOpenBatch={(draft) => {
                          setBatchDraft(draft);
                          setShowBatch(true);
                        }}
                      />
                    )}
                    {invAiSubTab === "expiry" && <MerchantClearanceAgent />}
                    {invAiSubTab === "telugu" && (
                      <div className="stack" style={{ gap: 8 }}>
                        <b>Auto-Add Telugu &amp; Romanized Search Names</b>
                        <small>
                          Helps customers and staff search items in Telugu (పాలు, పిండి, బెల్లం, నూనె) or phonetic English (aavalu, mentlulu, jelakara).
                        </small>
                        <button
                          type="button"
                          className="primary"
                          disabled={indexBusy}
                          onClick={async () => {
                            setIndexBusy(true);
                            try {
                              const res = await fetch("/api/ai/index-catalog", {
                                method: "POST",
                                headers: {
                                  "Content-Type": "application/json",
                                  "x-neki": "merchant",
                                },
                                body: JSON.stringify({ store: s.store?.id }),
                              });
                              if (res.status === 404) {
                                throw new Error(
                                  "Restart the NeKi server (Ctrl+C then npm run dev) to activate new AI routes.",
                                );
                              }
                              const data = await res.json();
                              if (!res.ok) throw new Error(data.message || "Indexing failed");
                              if (Array.isArray(data.items) && data.items.length) {
                                await act(
                                  { op: "index_catalog", items: data.items },
                                  () =>
                                    notice(
                                      `Added Telugu & English search names to ${data.items.length} products (${data.engine})`,
                                    ),
                                );
                              }
                            } catch (err: any) {
                              notice(err?.message || "Could not index catalog", true);
                            } finally {
                              setIndexBusy(false);
                            }
                          }}
                        >
                          <Sparkles size={15} />
                          <span>
                            {indexBusy
                              ? "Adding Telugu names..."
                              : "Update Telugu & English Names for All Products"}
                          </span>
                        </button>
                      </div>
                    )}
                    {invAiSubTab === "photos" && (() => {
                      const customCount = s.products.filter((p) => Boolean(p.photo)).length;
                      const runBatchStudio = async (mode: "standard" | "ai_pro") => {
                        setBatchPhotoBusy(true);
                        try {
                          const res = await fetch("/api/ai/batch-studio-photos", {
                            method: "POST",
                            headers: {
                              "Content-Type": "application/json",
                              "x-neki": "merchant",
                            },
                            body: JSON.stringify({ store: s.store?.id, mode }),
                          });
                          const d = await res.json();
                          if (!res.ok) throw new Error(d?.message || "Studio cleanup failed");
                          notice(
                            d.updatedCount
                              ? `Converted ${d.updatedCount} photos to pure-white Amazon look (${d.engine})`
                              : "No custom product photos to convert yet",
                          );
                        } catch (err: any) {
                          notice(err?.message || "Could not batch convert photos", true);
                        } finally {
                          setBatchPhotoBusy(false);
                        }
                      };
                      return (
                        <div className="stack" style={{ gap: 8 }}>
                          <b>Amazon Studio White-BG Store Cleanup ({customCount} custom photos)</b>
                          <small>
                            Removes messy counters, hands &amp; shadows from your uploaded product photos and turns every catalog card into a crisp centered white-background Amazon shot.
                          </small>
                          <div className="inv-batch-import-grid">
                            <button
                              type="button"
                              className="primary"
                              disabled={batchPhotoBusy || customCount === 0}
                              onClick={() => void runBatchStudio("standard")}
                            >
                              <Sparkles size={15} />
                              <span>
                                {batchPhotoBusy
                                  ? "Converting..."
                                  : `Erase BG All (${customCount})`}
                              </span>
                            </button>
                            <button
                              type="button"
                              className="outline blue-tint"
                              disabled={batchPhotoBusy || customCount === 0}
                              onClick={() => void runBatchStudio("ai_pro")}
                            >
                              <Sparkles size={15} />
                              <span>AI Studio Pro All</span>
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}

              <div className="card stack inv-catalog-header">
                <UnifiedInventoryBar
                  query={q}
                  setQuery={Q}
                  onAiIds={setInvAiIds}
                />

                <div className="inv-toolbar">
                  <div className="inv-filter-pills">
                    <button
                      type="button"
                      className={"pill-btn" + (invFilter === "All" ? " active" : "")}
                      onClick={() => setInvFilter("All")}
                    >
                      All ({s.products.length})
                    </button>
                    <button
                      type="button"
                      className={"pill-btn" + (invFilter === "InStock" ? " active" : "")}
                      onClick={() => setInvFilter("InStock")}
                    >
                      In Stock ({s.products.filter((p) => p.stock > 0).length})
                    </button>
                    <button
                      type="button"
                      className={"pill-btn" + (invFilter === "LowStock" ? " active" : "")}
                      onClick={() => setInvFilter("LowStock")}
                    >
                      Low ({lowStockItems.length})
                    </button>
                    <button
                      type="button"
                      className={"pill-btn" + (invFilter === "OutStock" ? " active" : "")}
                      onClick={() => setInvFilter("OutStock")}
                    >
                      Out ({s.products.filter((p) => p.stock === 0).length})
                    </button>
                    <button
                      type="button"
                      className={"pill-btn" + (invFilter === "Inactive" ? " active" : "")}
                      onClick={() => setInvFilter("Inactive")}
                    >
                      Old MRP ({s.products.filter((p) => !p.active).length})
                    </button>
                  </div>
                  <select
                    aria-label="Filter inventory category"
                    className="inv-cat-select"
                    value={invCat}
                    onChange={(e) => setInvCat(Number(e.target.value))}
                  >
                    <option value={-1}>All categories</option>
                    {cats.map((c, i) => (
                      <option key={c} value={i}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                {lowStockItems.length > 0 && invFilter === "LowStock" && (
                  <small className="workflow-help">
                    Out / low stock: {lowStockItems.map((p) => p.name).join(", ")}
                  </small>
                )}
              </div>
              {showScan && (
                <ScanStockModal
                  products={s.products}
                  onOpenReceipt={() => {
                    setRateDeskTab("copilot");
                    setShowRateDesk(true);
                  }}
                  close={() => setShowScan(false)}
                />
              )}
              {showImport && (
                <CsvImportModal close={() => setShowImport(false)} />
              )}
              {showBatch && (
                <BatchModal
                  products={s.products}
                  batches={s.batches || []}
                  initialDraft={batchDraft}
                  close={() => {
                    setShowBatch(false);
                    setBatchDraft(undefined);
                  }}
                />
              )}
              {showRateDesk && (
                <DailyRateDeskModal
                  products={s.products}
                  batches={s.batches || []}
                  initialTab={rateDeskTab}
                  close={() => setShowRateDesk(false)}
                />
              )}
              <div className="inv-scroll-list">
                {s.products
                  .filter((p) => {
                    const low =
                      p.stock > 0 &&
                      p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3));
                    const statusOk =
                      invFilter === "All" ||
                      (invFilter === "InStock"
                        ? p.stock > 0
                        : invFilter === "LowStock"
                          ? low
                          : invFilter === "Inactive"
                            ? !p.active
                            : p.stock === 0);
                    const catOk = invCat < 0 || p.cat === invCat;
                    const qClean = q.trim();
                    const parsedTerm = qClean
                      ? evaluateEntry(qClean, s.products).searchTerm.trim()
                      : "";
                    const effQuery = parsedTerm || qClean;
                    const searchOk =
                      !effQuery ||
                      scoreProductSearch(effQuery, p) >= 32 ||
                      Boolean(invAiIds?.includes(p.id));
                    return statusOk && catOk && searchOk;
                  })
                  .sort((a, b) => {
                    const qClean = q.trim();
                    const effQuery = qClean
                      ? evaluateEntry(qClean, s.products).searchTerm.trim() || qClean
                      : "";
                    return effQuery
                      ? scoreProductSearch(effQuery, b) -
                          scoreProductSearch(effQuery, a)
                      : a.id - b.id;
                  })
                  .map((p) => {
                    const low =
                      p.stock > 0 &&
                      p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3));
                    const wac = computeBatchWac(p.id, s.batches || []);
                    const teLabel = productTeluguLabel(p);
                    const margin =
                      p.costPrice && p.costPrice > 0
                        ? grossMarginPercent(p.costPrice, p.price)
                        : undefined;
                    const squeezed =
                      margin !== undefined &&
                      margin < (p.pricingRule?.minMarginPct ?? 3);
                    return (
                      <div
                        key={p.id}
                        className={
                          "row item inv-card" +
                          (!p.active ? " item-inactive" : "") +
                          (p.stock === 0 ? " item-out" : low ? " item-low" : "")
                        }
                      >
                        <Photo p={p} />
                        <div className="grow">
                          <div className="row wrap inv-title-row">
                            <b>{p.name}</b>
                            {teLabel && (
                              <span className="te-pill">{teLabel}</span>
                            )}
                          </div>
                          {(p.productType ||
                            p.promo ||
                            !p.active ||
                            p.supersedesProductId !== undefined ||
                            (p.pricingRule && p.pricingRule.mode !== "manual") ||
                            (p.costPrice !== undefined && p.price < p.costPrice) ||
                            (squeezed && p.price >= (p.costPrice || 0))) && (
                            <div className="inv-meta-chips">
                              {p.productType && (
                                <span className="type-pill">{p.productType}</span>
                              )}
                              {p.promo && (
                                <span className="promo-pill">
                                  {formatPromoBadge(p.promo)}
                                </span>
                              )}
                              {!p.active && (
                                <span className="inv-badge out">
                                  {p.supersededById !== undefined ? "Old MRP · Inactive" : "Inactive"}
                                </span>
                              )}
                              {p.active && p.supersedesProductId !== undefined && (
                                <span className="inv-badge ok">New MRP</span>
                              )}
                              {p.pricingRule && p.pricingRule.mode !== "manual" && (
                                <span className="inv-badge blue-tint">
                                  {formatPricingRule(p.pricingRule)}
                                </span>
                              )}
                              {p.costPrice !== undefined && p.price < p.costPrice && (
                                <span className="inv-badge out">Below cost</span>
                              )}
                              {squeezed && p.price >= (p.costPrice || 0) && (
                                <span className="inv-badge low">Thin margin</span>
                              )}
                            </div>
                          )}
                          <small>
                            {money(p.price)} / {p.unit}
                            {p.mrpPrice ? " · MRP " + money(p.mrpPrice) : ""}
                            {p.packSpec ? " · " + formatPackSpecLabel(p.packSpec) : ""}
                            {!p.active
                              ? p.supersededById !== undefined
                                ? ` · Replaced by #${p.supersededById}`
                                : " · Hidden"
                              : ""}
                            {p.barcode ? " · #" + p.barcode : ""}
                          </small>
                          {p.costPrice !== undefined && (
                            <small>
                              Buy {money(p.costPrice)}
                              {wac.wacCost !== undefined && wac.wacCost !== p.costPrice
                                ? ` (WAC ${money(wac.wacCost)})`
                                : ""}{" "}
                              · Profit {money(p.price - p.costPrice)} · Markup{" "}
                              {priceMarkupPercent(p.costPrice, p.price)?.toFixed(1)}% (Margin{" "}
                              {margin?.toFixed(1)}%)
                            </small>
                          )}
                        </div>
                        <div className="inv-card-side">
                          <small className="inv-stock-meta">
                            {loose(p) ? amount(p, p.stock) + " · " : ""}
                            {p.stock}
                            {loose(p) ? " g" : ""} stock
                            <span
                              className={
                                "inv-badge " +
                                (p.stock === 0 ? "out" : low ? "low" : "ok")
                              }
                            >
                              {p.stock === 0
                                ? "Out"
                                : low
                                  ? "Low"
                                  : "In stock"}
                            </span>
                            {(p.reserved || 0) > 0 && (
                              <>
                                <br />
                                {p.reserved} in orders · {Math.max(0, p.stock - (p.reserved || 0))} free
                              </>
                            )}
                            {p.quoted ? (
                              <>
                                <br />
                                {p.quoted} quoted
                              </>
                            ) : null}
                          </small>
                          <div className="inv-stepper" role="group" aria-label={`Quick stock adjust for ${p.name}`}>
                            <button
                              type="button"
                              aria-label="Decrease stock"
                              title={loose(p) ? "-250 g" : "-1"}
                              disabled={p.stock <= 0}
                              onClick={() => {
                                const step = loose(p) ? 250 : 1;
                                const nextStock = Math.max(0, p.stock - step);
                                act({
                                  op: "product",
                                  previous: p.stock,
                                  product: { ...p, stock: nextStock },
                                });
                              }}
                            >
                              −
                            </button>
                            <button
                              type="button"
                              aria-label="Increase stock"
                              title={loose(p) ? "+250 g" : "+1"}
                              onClick={() => {
                                const step = loose(p) ? 250 : 1;
                                act({
                                  op: "product",
                                  previous: p.stock,
                                  product: { ...p, stock: p.stock + step },
                                });
                              }}
                            >
                              +
                            </button>
                          </div>
                          <button
                            className="outline inv-edit-btn"
                            onClick={() => openProductModal(p)}
                          >
                            Edit
                          </button>
                        </div>
                      </div>
                    );
                  })}
              </div>
              {(s.batches || []).length > 0 && (
                <details className="original-list-text">
                  <summary>
                    Supplier batches ({(s.batches || []).length})
                  </summary>
                  <div className="card stack">
                    {(s.batches || []).slice(0, 12).map((b) => {
                      const p = s.products.find((x) => x.id === b.productId);
                      return (
                        <div key={b.id} className="row between wrap">
                          <span>
                            <b>{p?.name || "#" + b.productId}</b> · {b.batchCode}{" "}
                            · {b.supplier}
                          </span>
                          <small>
                            {b.remainingQty}/{b.qty} left · Cost {money(b.costPrice)} · Exp{" "}
                            {b.expiryDate}
                          </small>
                        </div>
                      );
                    })}
                  </div>
                </details>
              )}
            </>
          )}
          {product && (
            <Pop title="Product details" close={() => B(undefined)}>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const targetNum = Number(ruleTarget) || 0;
                  const nextRule: PricingRule = {
                    mode: ruleMode,
                    targetValue:
                      ruleMode === "min_profit"
                        ? Math.round(targetNum * 100)
                        : targetNum,
                    holdOnDrop: ruleHold,
                    rounding: ruleRounding,
                    costBasis: ruleBasis,
                  };
                  act(
                    {
                      op: "product",
                      previous: product.stock,
                      ...(editPhoto ? { photo: editPhoto } : {}),
                      ...(removePhoto ? { removePhoto: true } : {}),
                      product: {
                        ...product,
                        ...Object.fromEntries(f),
                        active: f.has("active"),
                        price: Math.round(priceDraft * 100),
                        costPrice:
                          costDraft > 0 ? Math.round(costDraft * 100) : undefined,
                        mrpPrice: mrpDraft.trim()
                          ? Math.round(Number(mrpDraft) * 100)
                          : undefined,
                        productType: modalProductType.trim(),
                        promo:
                          buildPromoPayload(
                            modalPromoKind,
                            modalPromoBuyQty,
                            modalPromoGetQty,
                            modalPromoGiftText,
                            modalPromoBundlePriceInr,
                            modalPromoLabel,
                          ) ?? null,
                        packSpec:
                          buildPackSpecPayload(
                            modalPackName,
                            modalPacksPerCase,
                            modalItemsPerPack,
                          ) ?? null,
                        pricingRule: nextRule,
                        stock: Number(f.get("stock")),
                        cat: Number(f.get("cat")),
                      },
                    },
                    () => B(undefined),
                  );
                }}
              >
                <ProductPhotoPicker
                  key={product.id}
                  product={product}
                  photo={editPhoto}
                  removed={removePhoto}
                  onSelect={(url) => {
                    setEditPhoto(url);
                    setRemovePhoto(false);
                  }}
                  onRemove={() => {
                    setEditPhoto("");
                    setRemovePhoto(true);
                  }}
                  notice={notice}
                />
                <label>
                  Name
                  <input
                    name="name"
                    required
                    value={modalName}
                    onChange={(e) => setModalName(e.target.value)}
                  />
                </label>
                <div className="stack" style={{ gap: 6 }}>
                  <label htmlFor="modal-name-te">Telugu label (తెలుగు పేరు)</label>
                  <div className="inv-te-edit-row">
                    <input
                      id="modal-name-te"
                      name="nameTe"
                      placeholder="e.g. రాగి పిండి"
                      value={modalNameTe}
                      onChange={(e) => setModalNameTe(e.target.value)}
                    />
                    <button
                      type="button"
                      className="outline blue-tint enter-btn"
                      disabled={indexBusy || !modalName.trim()}
                      onClick={async () => {
                        if (!modalName.trim()) return;
                        setIndexBusy(true);
                        try {
                          const res = await fetch("/api/ai/index-catalog", {
                            method: "POST",
                            headers: {
                              "Content-Type": "application/json",
                              "x-neki": "merchant",
                            },
                            body: JSON.stringify({
                              store: s.store?.id,
                              items: [
                                {
                                  id: product.id,
                                  name: modalName,
                                  nameTe: modalNameTe,
                                  aliases: modalAliases,
                                  unit: modalUnit,
                                  productType: modalProductType,
                                  ...(editPhoto ? { image: editPhoto } : {}),
                                },
                              ],
                            }),
                          });
                          const data = await res.json();
                          if (!res.ok) {
                            notice(data?.message || "Could not fetch AI Telugu name", true);
                            return;
                          }
                          const itemsList = Array.isArray(data?.items) ? data.items : [];
                          const first =
                            itemsList.find((x: any) => Number(x?.id) === product.id) ||
                            (itemsList.length === 1 ? itemsList[0] : undefined);
                          if (first) {
                            if (first.nameTe) setModalNameTe(first.nameTe);
                            if (first.aliases) setModalAliases(first.aliases);
                            notice(`Indexed Telugu & English via ${data.engine}`);
                          } else {
                            notice("Could not match product row for Telugu indexing", true);
                          }
                        } catch {
                          notice("Could not reach AI Telugu indexer", true);
                        } finally {
                          setIndexBusy(false);
                        }
                      }}
                    >
                      <Sparkles size={14} />
                      <span>{indexBusy ? "Indexing..." : "AI Telugu/English Index"}</span>
                    </button>
                  </div>
                </div>
                <label>
                  Search aliases (English + Roman Telugu + తెలుగు)
                  <input
                    name="aliases"
                    value={modalAliases}
                    onChange={(e) => setModalAliases(e.target.value)}
                  />
                </label>
                <div className="merchant-form-grid">
                  <label className="grow">
                    Category
                    <select name="cat" defaultValue={product.cat}>
                      {cats.map((c, i) => (
                        <option key={c} value={i}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="grow">
                    Product type (optional)
                    <input
                      placeholder="e.g. Bath Soap, Dishwash Liquid, Fabric Liquid"
                      value={modalProductType}
                      onChange={(e) => setModalProductType(e.target.value)}
                    />
                  </label>
                </div>
                <label>
                  Unit label (pack size, e.g. 500 ml, 1 pack, or kg for loose)
                  <input
                    name="unit"
                    required
                    maxLength={20}
                    readOnly={Boolean(product.reserved)}
                    placeholder="e.g. 500 ml, 1 pack, or kg"
                    value={modalUnit}
                    onChange={(e) => {
                      const nextUnit = e.currentTarget.value;
                      setModalUnit(nextUnit);
                      if (nextUnit !== product.unit) {
                        setModalStock(0);
                      }
                    }}
                  />
                </label>
                <small>
                  Pack size for display &amp; pricing (use <b>kg</b> for loose
                  goods counted in grams). Put how many packets you have in{" "}
                  <b>On hand</b> below. Changing the unit resets stock so you
                  can enter a count in the new unit.
                </small>
                <label>
                  Price in ₹
                  <input
                    required
                    name="price"
                    type="number"
                    min=".01"
                    step=".01"
                    value={priceDraft || ""}
                    onChange={(e) => setPriceDraft(Number(e.target.value) || 0)}
                  />
                </label>
                {modalUnit.trim() === "kg" && (
                  <div className="stack">
                    <small>Weight stock (kg &amp; g)</small>
                    <WeightInput
                      value={modalStock}
                      onChange={setModalStock}
                      gramsAriaLabel="Modal grams"
                    />
                  </div>
                )}
                <label>
                  On hand · stock quantity (
                  {modalUnit.trim() === "kg" ? "total grams" : "packets / pcs"})
                  <input
                    required
                    name="stock"
                    type="number"
                    min="0"
                    value={modalStock}
                    onFocus={(e) => e.currentTarget.select()}
                    onChange={(e) =>
                      setModalStock(Math.max(0, Number(e.target.value) || 0))
                    }
                  />
                </label>
                <label>
                  Barcode (optional)
                  <input name="barcode" defaultValue={product.barcode || ""} />
                </label>
                <label>
                  Cost price in ₹ (optional, for margins)
                  <input
                    name="costPrice"
                    type="number"
                    min="0"
                    step=".01"
                    value={costDraft || ""}
                    onChange={(e) => setCostDraft(Number(e.target.value) || 0)}
                  />
                </label>
                {costDraft > 0 && (
                  <div className="card stack" aria-live="polite">
                    <div className="row between wrap">
                      <b>Price and profit guide</b>
                      {priceDraft > costDraft && (
                        <button
                          type="button"
                          className="outline enter-btn"
                          onClick={() => {
                            const m = priceMarkupPercent(
                              costDraft * 100,
                              priceDraft * 100,
                            );
                            if (m !== undefined) {
                              setRuleMode("markup_pct");
                              setRuleTarget(m.toFixed(2));
                            }
                          }}
                        >
                          Lock {priceMarkupPercent(costDraft * 100, priceDraft * 100)?.toFixed(1)}% markup rule
                        </button>
                      )}
                    </div>
                    <small>
                      Markup: {priceMarkupPercent(costDraft * 100, priceDraft * 100)?.toFixed(1)}% · Gross margin:{" "}
                      {grossMarginPercent(costDraft * 100, priceDraft * 100)?.toFixed(1)}%
                    </small>
                    <small>
                      Estimated profit: {money(Math.round((priceDraft - costDraft) * 100))} per {product.unit}.
                    </small>
                    {product.costPrice && product.price && (
                      <small>
                        Keeping the saved {priceMarkupPercent(product.costPrice, product.price)?.toFixed(1)}% markup, a buying cost of{" "}
                        {money(Math.round(costDraft * 100))} suggests selling at{" "}
                        {money(suggestedSellingPrice(product.costPrice, product.price, Math.round(costDraft * 100)) || 0)}.
                      </small>
                    )}
                  </div>
                )}
                <label>
                  MRP in INR (optional)
                  <input
                    name="mrpPrice"
                    type="number"
                    min=".01"
                    step=".01"
                    readOnly={product.id >= 0 && Boolean(product.mrpPrice) && !mrpUnlocked}
                    className={
                      product.id >= 0 && Boolean(product.mrpPrice) && !mrpUnlocked
                        ? "input-locked"
                        : ""
                    }
                    value={mrpDraft}
                    onChange={(e) => setMrpDraft(e.target.value)}
                  />
                </label>
                {product.id >= 0 && (
                  <div className="mrp-lock-row stack">
                    <div className="row between wrap" style={{ gap: 8 }}>
                      <small className="mrp-lock-status">
                        {product.mrpPrice
                          ? mrpUnlocked
                            ? "MRP unlocked for typo fix — if packet MRP changed permanently, launch a new MRP SKU instead."
                            : `MRP fixed at ${money(product.mrpPrice)}. Old MRP stays archived when launching a new MRP.`
                          : "Set the packet MRP once, or launch a separate MRP SKU."}
                      </small>
                      <div className="row wrap" style={{ gap: 6 }}>
                        {product.mrpPrice && (
                          <button
                            type="button"
                            className="outline"
                            style={{ minHeight: 34, padding: "4px 10px", fontSize: 12 }}
                            onClick={() => setMrpUnlocked((v) => !v)}
                          >
                            {mrpUnlocked ? "Lock MRP" : "Fix typo"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="outline blue-tint"
                          style={{ minHeight: 34, padding: "4px 10px", fontSize: 12 }}
                          onClick={() => {
                            if (!newMrpOpen) {
                              setNewMrpVal(
                                product.mrpPrice
                                  ? String(Math.round(product.mrpPrice / 100) + 5)
                                  : "",
                              );
                              setNewMrpSell(String(priceDraft));
                              setNewMrpCost(costDraft > 0 ? String(costDraft) : "");
                              setNewMrpStock("0");
                              setNewMrpRetire(true);
                            }
                            setNewMrpOpen((v) => !v);
                          }}
                        >
                          {newMrpOpen ? "Close New MRP" : "Launch New MRP SKU"}
                        </button>
                      </div>
                    </div>
                    {product.supersededById !== undefined && (
                      <small className="mrp-lineage-note">
                        Superseded by newer MRP SKU #{product.supersededById}.
                      </small>
                    )}
                    {product.supersedesProductId !== undefined && (
                      <small className="mrp-lineage-note">
                        New MRP product launched from previous SKU #{product.supersedesProductId}.
                      </small>
                    )}
                    {newMrpOpen && (
                      <div className="card stack rate-sim-box mrp-launch-box">
                        <b>Launch New Printed MRP Product</b>
                        <small>
                          Creates a new active SKU at the updated MRP and moves{" "}
                          {product.mrpPrice ? money(product.mrpPrice) : "this"} SKU to Old MRP /
                          Inactive so old and new stock never mix.
                        </small>
                        <div className="rate-inputs-grid">
                          <label>
                            New Printed MRP (₹)
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={newMrpVal}
                              onChange={(e) => setNewMrpVal(e.target.value)}
                            />
                          </label>
                          <label>
                            New Sell Price (₹)
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={newMrpSell}
                              onChange={(e) => setNewMrpSell(e.target.value)}
                            />
                          </label>
                          <label>
                            New Dealer Cost (₹)
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="Optional"
                              value={newMrpCost}
                              onChange={(e) => setNewMrpCost(e.target.value)}
                            />
                          </label>
                          <label>
                            Opening Stock ({loose(product) ? "grams" : "units"})
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={newMrpStock}
                              onChange={(e) => setNewMrpStock(e.target.value)}
                            />
                          </label>
                        </div>
                        <label className="row" style={{ gap: 8 }}>
                          <input
                            type="checkbox"
                            checked={newMrpRetire}
                            onChange={(e) => setNewMrpRetire(e.target.checked)}
                          />
                          <span>
                            Make old {product.mrpPrice ? `${money(product.mrpPrice)} ` : ""}MRP
                            product inactive
                          </span>
                        </label>
                        <button
                          type="button"
                          className="primary"
                          onClick={() => {
                            const newMrpPaise = Math.round(Number(newMrpVal) * 100);
                            const newSellPaise = Math.round(Number(newMrpSell) * 100);
                            const newCostPaise = newMrpCost.trim()
                              ? Math.round(Number(newMrpCost) * 100)
                              : undefined;
                            const openStock = Math.round(Number(newMrpStock) || 0);
                            if (!Number.isFinite(newMrpPaise) || newMrpPaise <= 0) {
                              notice("Enter a valid new MRP above ₹0.");
                              return;
                            }
                            if (!Number.isFinite(newSellPaise) || newSellPaise <= 0) {
                              notice("Enter a valid selling price above ₹0.");
                              return;
                            }
                            if (newSellPaise > newMrpPaise) {
                              notice("New selling price cannot exceed the new MRP.");
                              return;
                            }
                            if (newCostPaise !== undefined && newCostPaise < 0) {
                              notice("Dealer cost cannot be negative.");
                              return;
                            }
                            if (openStock < 0) {
                              notice("Opening stock cannot be negative.");
                              return;
                            }
                            act(
                              {
                                op: "launch_mrp_variant",
                                oldProductId: product.id,
                                mrpPrice: newMrpPaise,
                                price: newSellPaise,
                                ...(newCostPaise !== undefined ? { costPrice: newCostPaise } : {}),
                                stock: openStock,
                                deactivateOld: newMrpRetire,
                              },
                              () => {
                                B(undefined);
                                notice(
                                  `Launched ₹${(newMrpPaise / 100).toFixed(2).replace(/\.00$/, "")} MRP SKU${newMrpRetire ? " · old MRP moved to Inactive" : ""}`,
                                );
                              },
                            );
                          }}
                        >
                          Retire Old MRP &amp; Launch New Product
                        </button>
                      </div>
                    )}
                  </div>
                )}
                <div className="card stack rate-sim-box">
                  <b>Auto-Pricing Rule &amp; Daily Rate Simulator</b>
                  <div className="rate-inputs-grid">
                    <label>
                      Strategy
                      <select
                        value={ruleMode}
                        onChange={(e) => {
                          const nextMode = e.target.value as PricingMode;
                          setRuleMode(nextMode);
                          if (costDraft > 0 && priceDraft > costDraft) {
                            if (nextMode === "markup_pct") {
                              setRuleTarget(
                                (priceMarkupPercent(costDraft * 100, priceDraft * 100) ?? 5).toFixed(2),
                              );
                            } else if (nextMode === "margin_pct") {
                              setRuleTarget(
                                (grossMarginPercent(costDraft * 100, priceDraft * 100) ?? 5).toFixed(2),
                              );
                            } else if (nextMode === "min_profit") {
                              setRuleTarget((priceDraft - costDraft).toFixed(2));
                            }
                          }
                        }}
                      >
                        <option value="manual">Manual fixed price</option>
                        <option value="markup_pct">Markup % on cost</option>
                        <option value="margin_pct">Gross margin %</option>
                        <option value="min_profit">Fixed ₹ profit</option>
                      </select>
                    </label>
                    {ruleMode !== "manual" && (
                      <label>
                        {ruleMode === "min_profit" ? "Min Profit (₹)" : "Target (%)"}
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={ruleTarget}
                          onChange={(e) => setRuleTarget(e.target.value)}
                        />
                      </label>
                    )}
                    <label>
                      Rounding
                      <select
                        value={ruleRounding}
                        onChange={(e) =>
                          setRuleRounding(e.target.value as PricingRounding)
                        }
                      >
                        <option value="nearest_1">Nearest ₹1</option>
                        <option value="ceil_1">Round up ₹1</option>
                        <option value="nearest_5">Nearest ₹5</option>
                        <option value="exact">Exact paise</option>
                      </select>
                    </label>
                  </div>
                  {ruleMode !== "manual" && (
                    <>
                      <div className="row between wrap">
                        <label className="row">
                          <input
                            type="checkbox"
                            checked={ruleHold}
                            onChange={(e) => setRuleHold(e.target.checked)}
                          />
                          <span>Hold selling price when dealer cost drops (extra margin)</span>
                        </label>
                        <select
                          aria-label="Cost basis"
                          value={ruleBasis}
                          onChange={(e) => setRuleBasis(e.target.value as CostBasis)}
                        >
                          <option value="latest">Use latest dealer cost</option>
                          <option value="wac">Use batch avg (WAC)</option>
                        </select>
                      </div>
                      <div className="row wrap">
                        <label className="grow">
                          Test tomorrow&apos;s dealer cost (₹)
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="e.g. 156 or 173"
                            value={simCostDraft}
                            onChange={(e) => setSimCostDraft(e.target.value)}
                          />
                        </label>
                        {costDraft > 0 && (
                          <button
                            type="button"
                            className="outline enter-btn"
                            onClick={() => {
                              const nextPrice = computeDynamicPrice({
                                costPrice: Math.round(costDraft * 100),
                                currentPrice: Math.round(priceDraft * 100),
                                mrpPrice: mrpDraft ? Math.round(Number(mrpDraft) * 100) : undefined,
                                looseKg: modalUnit.trim() === "kg",
                                rule: {
                                  mode: ruleMode,
                                  targetValue:
                                    ruleMode === "min_profit"
                                      ? Math.round((Number(ruleTarget) || 0) * 100)
                                      : Number(ruleTarget) || 0,
                                  holdOnDrop: ruleHold,
                                  rounding: ruleRounding,
                                },
                              });
                              setPriceDraft(nextPrice.finalPrice / 100);
                            }}
                          >
                            Apply rule to selling price
                          </button>
                        )}
                      </div>
                      {Number(simCostDraft) > 0 && (() => {
                        const simRule: PricingRule = {
                          mode: ruleMode,
                          targetValue:
                            ruleMode === "min_profit"
                              ? Math.round((Number(ruleTarget) || 0) * 100)
                              : Number(ruleTarget) || 0,
                          holdOnDrop: ruleHold,
                          rounding: ruleRounding,
                          minMarginPct: 3,
                        };
                        const sim = computeDynamicPrice({
                          costPrice: Math.round(Number(simCostDraft) * 100),
                          currentPrice: Math.round(priceDraft * 100),
                          mrpPrice: mrpDraft ? Math.round(Number(mrpDraft) * 100) : undefined,
                          looseKg: modalUnit.trim() === "kg",
                          rule: simRule,
                        });
                        return (
                          <small>
                            At dealer cost {money(Math.round(Number(simCostDraft) * 100))}:{" "}
                            <b>Sell {money(sim.finalPrice)}</b> · Profit{" "}
                            <b>{money(sim.profitPaise)}</b> ({sim.markupPct?.toFixed(1)}% markup)
                            {sim.heldByFloor
                              ? ` · Held steady (competitive price ${money(sim.competitivePrice)})`
                              : ""}
                            {sim.clampedByMrp ? " · Clamped by MRP!" : ""}
                          </small>
                        );
                      })()}
                    </>
                  )}
                </div>
                <small>Selling price cannot be higher than MRP. Previous MRP values remain in the merchant history.</small>
                {(product.mrpHistory || []).length > 0 && (
                  <details className="original-list-text">
                    <summary>Previous MRP values (inactive)</summary>
                    {(product.mrpHistory || []).map((entry, index) => <small key={entry.changedAt + "-" + index}>{money(entry.price)} · inactive since {new Date(entry.changedAt).toLocaleDateString("en-IN")}</small>)}
                  </details>
                )}
                {(product.priceHistory || []).length > 0 && (
                  <details className="original-list-text">
                    <summary>Cost &amp; selling price history ({product.priceHistory!.length})</summary>
                    {product.priceHistory!.slice(0, 8).map((h, i) => (
                      <small key={h.at + "-" + i}>
                        {time(h.at)} · Sell {money(h.price)}
                        {h.costPrice !== undefined ? ` · Cost ${money(h.costPrice)}` : ""} — {h.reason}
                      </small>
                    ))}
                  </details>
                )}
                <div className="pack-calc-box stack">
                  <b>Customer offer / Combo deal (optional)</b>
                  <label>
                    Offer type
                    <select
                      value={modalPromoKind}
                      onChange={(e) => setModalPromoKind(e.target.value as PromoKind)}
                    >
                      <option value="none">No offer (regular unit price)</option>
                      <option value="bogo">Buy N Get M Free (e.g. Buy 1 Get 1)</option>
                      <option value="free_gift">Free Gift on Purchase (e.g. Almond oil + free small pack)</option>
                      <option value="bundle_price">Bundle Price (e.g. Soft Touch: Buy 2 at ₹150 only)</option>
                    </select>
                  </label>
                  {modalPromoKind === "bogo" && (
                    <div className="row wrap">
                      <label className="grow">
                        Buy qty
                        <input type="number" min="1" value={modalPromoBuyQty} onChange={(e) => setModalPromoBuyQty(e.target.value)} />
                      </label>
                      <label className="grow">
                        Free qty
                        <input type="number" min="1" value={modalPromoGetQty} onChange={(e) => setModalPromoGetQty(e.target.value)} />
                      </label>
                    </div>
                  )}
                  {modalPromoKind === "free_gift" && (
                    <div className="row wrap">
                      <label style={{ width: 96 }}>
                        Buy qty
                        <input type="number" min="1" value={modalPromoBuyQty} onChange={(e) => setModalPromoBuyQty(e.target.value)} />
                      </label>
                      <label className="grow">
                        Free gift item
                        <input value={modalPromoGiftText} placeholder="e.g. Free small pack" onChange={(e) => setModalPromoGiftText(e.target.value)} />
                      </label>
                    </div>
                  )}
                  {modalPromoKind === "bundle_price" && (
                    <div className="row wrap">
                      <label className="grow">
                        Buy qty (min 2)
                        <input
                          type="number"
                          min="2"
                          value={modalPromoBuyQty}
                          onChange={(e) => setModalPromoBuyQty(String(Math.max(2, Number(e.target.value) || 2)))}
                        />
                      </label>
                      <label className="grow">
                        Bundle price ₹
                        <input
                          type="number"
                          min="1"
                          step="0.01"
                          placeholder="e.g. 150"
                          value={modalPromoBundlePriceInr}
                          onChange={(e) => setModalPromoBundlePriceInr(e.target.value)}
                        />
                      </label>
                    </div>
                  )}
                  {modalPromoKind !== "none" && (
                    <label>
                      Custom offer badge (optional)
                      <input
                        placeholder="e.g. Buy 2 at ₹150 only"
                        value={modalPromoLabel}
                        onChange={(e) => setModalPromoLabel(e.target.value)}
                      />
                    </label>
                  )}
                </div>
                <div className="pack-calc-box stack">
                  <b>Wholesale case / Sheet hierarchy (optional)</b>
                  <small>
                    Example: ₹7.50 item in <b>1 Case = 20 pcs</b>, or Jeera pouches in <b>4 sheets × 10 pcs = 40 packets</b>.
                  </small>
                  <div className="rate-inputs-grid">
                    <label>
                      Pack label
                      <input
                        value={modalPackName}
                        placeholder="Case / Carton / Sheet"
                        onChange={(e) => setModalPackName(e.target.value)}
                      />
                    </label>
                    <label>
                      Sheets or pcs per case
                      <input
                        type="number"
                        min="1"
                        placeholder="e.g. 20 or 4"
                        value={modalPacksPerCase}
                        onChange={(e) => setModalPacksPerCase(e.target.value)}
                      />
                    </label>
                    <label>
                      Pouches per sheet (opt)
                      <input
                        type="number"
                        min="2"
                        placeholder="e.g. 10"
                        value={modalItemsPerPack}
                        onChange={(e) => setModalItemsPerPack(e.target.value)}
                      />
                    </label>
                  </div>
                  {Number(modalPacksPerCase) > 0 && (() => {
                    const ppc = Math.max(1, Math.round(Number(modalPacksPerCase) || 1));
                    const ipp = Math.max(1, Math.round(Number(modalItemsPerPack) || 1));
                    const unitsPerCase = ppc * ipp;
                    const casesNum = Math.max(1, Math.round(Number(modalAddCases) || 1));
                    return (
                      <div className="row between wrap" style={{ gap: 8 }}>
                        <small>
                          1 {modalPackName || "Case"} = <b>{unitsPerCase} retail units</b>
                          {priceDraft > 0 && ` (retail value ₹${(unitsPerCase * priceDraft).toFixed(2)})`}
                        </small>
                        <div className="row" style={{ gap: 6 }}>
                          <input
                            type="number"
                            min="1"
                            aria-label="Cases to add"
                            style={{ width: 64 }}
                            value={modalAddCases}
                            onChange={(e) => setModalAddCases(e.target.value)}
                          />
                          <button
                            type="button"
                            className="outline enter-btn"
                            onClick={() =>
                              setModalStock((s) => s + casesNum * unitsPerCase)
                            }
                          >
                            +{casesNum} {modalPackName || "Case"} (+{casesNum * unitsPerCase} pcs)
                          </button>
                        </div>
                      </div>
                    );
                  })()}
                </div>
                <label>
                  <input
                    type="checkbox"
                    name="active"
                    defaultChecked={product.active}
                  />{" "}
                  Listed
                </label>
                <button className="primary">Save product</button>
              </form>
            </Pop>
          )}
          {page === "Settings" && (
            <div className="stack">
              <div className="card stack">
                <b>Storefront link &amp; QR poster · {storeCode}</b>
                <div className="merchant-qr-box">
                  <QR value={storeUrl} />
                  <div className="stack grow" style={{ gap: 8 }}>
                    <small>
                      Shareable link: <code>{storeUrl}</code>
                    </small>
                    <button
                      type="button"
                      className="outline"
                      onClick={async () => {
                        await navigator.clipboard?.writeText(storeUrl);
                        notice("Store link copied");
                      }}
                    >
                      Copy store link
                    </button>
                  </div>
                </div>
              </div>
              <form
                className="card stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  act(
                    {
                      op: "settings",
                      ...(qrPhoto ? { photo: qrPhoto } : {}),
                      ...(removeQr && !qrPhoto ? { removePaymentQr: true } : {}),
                      settings: {
                        ...Object.fromEntries(f),
                        open: Number(f.get("open")),
                        close: Number(f.get("close")),
                        capacity: Number(f.get("capacity")),
                        paused: f.has("paused"),
                      },
                    },
                    () => {
                      setQrPhoto("");
                      setRemoveQr(false);
                    },
                  );
                }}
              >
                <label>
                  Pickup address
                  <input
                    name="address"
                    required
                    defaultValue={settings.address}
                  />
                </label>
                <div className="merchant-hours-grid">
                  <label>
                    Locality
                    <input
                      name="locality"
                      defaultValue={settings.locality || ""}
                    />
                  </label>
                  <label>
                    Postal / PIN code
                    <input
                      name="postalCode"
                      defaultValue={settings.postalCode || ""}
                    />
                  </label>
                </div>
                <label>
                  Settlement UPI ID
                  <input
                    name="settlementUpi"
                    defaultValue={settings.settlementUpi || ""}
                  />
                </label>
                <div className="stack" style={{ gap: 8 }}>
                  <b>Shop Payment Scanner QR (PhonePe / GPay / Paytm)</b>
                  <small>
                    Upload your printed/standee store payment QR image. Customers will see your exact scanner when paying online.
                  </small>
                  {(qrPhoto || (settings.paymentQrVersion && !removeQr)) && (
                    <div className="row wrap">
                      <img
                        className="merchant-scanner-thumb"
                        src={
                          qrPhoto ||
                          `/api/payment-qr/${s.store?.id || storeCode}?v=${settings.paymentQrVersion}`
                        }
                        alt="Uploaded shop payment QR"
                      />
                      <button
                        type="button"
                        className="outline"
                        onClick={() => {
                          setQrPhoto("");
                          setRemoveQr(true);
                        }}
                      >
                        Remove scanner
                      </button>
                    </div>
                  )}
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      readImageFile(file, 3000000, notice, (dataUrl) => {
                        setQrPhoto(dataUrl);
                        setRemoveQr(false);
                      });
                    }}
                  />
                </div>
                <aside className="stack" style={{ gap: 4 }}>
                  <div className="row between wrap">
                    <b>Real-Time Payments &amp; Auto-Refund</b>
                    <span className={"inv-badge " + (s.payments?.razorpay ? "ok" : "low")}>
                      {s.payments?.razorpay ? "Razorpay Live ✓" : "Direct UPI Mode"}
                    </span>
                  </div>
                  <small>
                    {s.payments?.razorpay
                      ? "Customers can pay via instant Razorpay (auto-verified + automatic refund on cancel) or direct 0%-fee UPI."
                      : `Direct store UPI (${settings.settlementUpi || "7997238424@ibl"}) is active with ₹0 fee. Set RAZORPAY_KEY_ID & RAZORPAY_KEY_SECRET in Render for instant Razorpay checkout and automatic API refunds.`}
                  </small>
                </aside>
                <div className="merchant-hours-grid">
                  <label>
                    Opening hour (IST)
                    <input
                      type="number"
                      min={0}
                      max={23}
                      name="open"
                      defaultValue={settings.open}
                    />
                  </label>
                  <label>
                    Closing hour (IST, 24 for midnight)
                    <input
                      type="number"
                      min={1}
                      max={24}
                      name="close"
                      defaultValue={settings.close}
                    />
                  </label>
                </div>
                <label>
                  Orders per 15-minute window
                  <input
                    name="capacity"
                    type="number"
                    min="1"
                    defaultValue={settings.capacity}
                  />
                </label>
                <label className="merchant-switch-row">
                  <span>Pause new orders</span>
                  <input
                    name="paused"
                    type="checkbox"
                    defaultChecked={settings.paused}
                  />
                </label>
                <button className="primary">Save settings</button>
              </form>
              {role === "Owner" && <MerchantSecurityCard />}
              {role === "Owner" && s.subscription && (
                <details className="original-list-text">
                  <summary>
                    Plan · {s.subscription.planName} ({s.subscription.status})
                  </summary>
                  <div className="card stack">
                    <div className="row between">
                      <b>{s.subscription.planName}</b>
                      <span className="pill">{s.subscription.status}</span>
                    </div>
                    <small>{money(s.subscription.monthlyFee)}/month</small>
                    <div className="row">
                      <button
                        type="button"
                        className="primary"
                        onClick={() =>
                          act({ op: "update_subscription", action: "activate" })
                        }
                      >
                        Renew plan
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          act({ op: "update_subscription", action: "cancel" })
                        }
                      >
                        Cancel plan
                      </button>
                    </div>
                  </div>
                </details>
              )}
            </div>
          )}
          {page === "Reports" && (
            <div className="merchant-tools-grid">
              <div className="card stack">
                <div className="row between wrap">
                  <h2>Today&apos;s sales</h2>
                  <span className="inv-badge ok">{totals.length} collected</span>
                </div>
                <div className="report-kpi-grid">
                  <div className="report-kpi">
                    <small>Collected today</small>
                    <strong>{sum()}</strong>
                  </div>
                  <div className="report-kpi">
                    <small>Est. profit</small>
                    <strong>
                      {collectedWithCost.length
                        ? money(marginRevenue - marginCost)
                        : "Set costs"}
                    </strong>
                  </div>
                  <div className="report-kpi report-kpi-wide">
                    <small>Pending pickup due</small>
                    <strong>
                      {money(
                        s.orders
                          .filter((o) => !terminal(o))
                          .reduce((n, o) => n + o.total - o.paid, 0),
                      )}
                    </strong>
                  </div>
                </div>
                <div className="row wrap">
                  {["Cash", "UPI", "Demo prepaid"].map((m) => (
                    <span key={m} className="inv-badge blue-tint">
                      {m} · {sum(m)}
                    </span>
                  ))}
                </div>
                <div className="rate-row-summary stack">
                  <small>
                    {s.orders.filter((o) => o.status === "No-show").length} missed
                    pickups · {s.orders.filter((o) => o.status === "Cancelled").length}{" "}
                    cancelled orders
                  </small>
                  {collectedWithCost.length ? (
                    <small>
                      Margin tracked across {money(marginRevenue)} collected sales
                    </small>
                  ) : (
                    canManageCatalog && (
                      <button
                        type="button"
                        className="outline blue-tint"
                        onClick={() => {
                          V("Inventory");
                          setShowRateDesk(true);
                        }}
                      >
                        <TrendingUp size={15} /> Add dealer costs to see profit
                      </button>
                    )
                  )}
                </div>
              </div>
              {s.statement && (
                <div className="card stack">
                  <div className="row between wrap">
                    <h2>Payment summary</h2>
                    {canManageCatalog && (
                      <a className="outline" href="/api/export">
                        Download CSV
                      </a>
                    )}
                  </div>
                  <div className="report-kv-list stack">
                    <div className="row between wrap">
                      <span>Online payments</span>
                      <b>{money(s.statement.captures)}</b>
                    </div>
                    <div className="row between wrap">
                      <span>Cash / UPI at shop</span>
                      <b>{money(s.statement.counter)}</b>
                    </div>
                    <div className="row between wrap">
                      <span>Refunds</span>
                      <b>{money(s.statement.refunds)}</b>
                    </div>
                    <div className="row between wrap rate-row-summary">
                      <strong>Net settlement</strong>
                      <strong>{money(s.statement.netSettlement)}</strong>
                    </div>
                  </div>
                  {s.statement.exceptions.length > 0 && (
                    <div className="stack">
                      <b>Needs check ({s.statement.exceptions.length})</b>
                      {s.statement.exceptions.map((ex) => (
                        <div key={ex.id} className="row between wrap">
                          <span>
                            {ex.orderId} · {ex.kind} · {money(ex.amount)} (
                            {ex.status})
                          </span>
                          {canManageCatalog && (
                            <button
                              type="button"
                              className="outline"
                              onClick={() =>
                                act({ op: "reconcile_ledger", id: ex.id })
                              }
                            >
                              Reconcile
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {(s.ledger || []).length > 0 && (
                    <details className="original-list-text">
                      <summary>Recent transactions</summary>
                      {(s.ledger || []).slice(0, 10).map((l) => (
                        <small key={l.id}>
                          {time(l.createdAt)} · {l.orderId} · {l.kind} ·{" "}
                          {l.method} · {money(l.amount)} · {l.status}
                        </small>
                      ))}
                    </details>
                  )}
                </div>
              )}
            </div>
          )}
          {page === "Team" && role === "Owner" && (
            <div className="merchant-tools-grid">
              <form
                className="card stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const form = e.currentTarget;
                  act(
                    {
                      op: "upsert_member",
                      name: f.get("name"),
                      phone: f.get("phone"),
                      role: f.get("role"),
                      password: f.get("password"),
                      active: true,
                    },
                    () => form.reset(),
                  );
                }}
              >
                <b>Add or update staff member</b>
                <div className="merchant-form-grid">
                  <label>
                    Name
                    <input name="name" required maxLength={60} />
                  </label>
                  <label>
                    Mobile
                    <input
                      name="phone"
                      type="tel"
                      required
                      pattern="[6-9][0-9]{9}"
                      maxLength={10}
                    />
                  </label>
                  <label>
                    Role
                    <select name="role" defaultValue="Packer">
                      <option value="Owner">Owner</option>
                      <option value="Manager">Manager</option>
                      <option value="Packer">Packer</option>
                      <option value="Cashier">Cashier</option>
                    </select>
                  </label>
                  <label>
                    Password
                    <input
                      name="password"
                      type="password"
                      placeholder="Default or new password"
                    />
                  </label>
                </div>
                <button className="primary">Save staff member</button>
              </form>
              <div className="card stack">
                <b>Active team ({(s.members || []).length})</b>
                {(s.members || []).map((m) => (
                  <div key={m.id} className="row between wrap">
                    <span>
                      <b>{m.name}</b> · {m.phone} · {m.role}
                    </span>
                    <button
                      type="button"
                      className="outline"
                      onClick={() =>
                        act({
                          op: "upsert_member",
                          name: m.name,
                          phone: m.phone,
                          role: m.role,
                          active: !m.active,
                        })
                      }
                    >
                      {m.active ? "Disable" : "Enable"}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}
      <SiteFooter
        storeLabel={`${storeName} (${storeCode})`}
        showMerchantLinks={false}
      />
      {s.staff && !showVoice && (
        <button
          type="button"
          className="voice-fab"
          aria-label="Open Vinsa Voice Copilot"
          onClick={() => setShowVoice(true)}
        >
          <Mic size={18} />
          <span>Voice AI</span>
        </button>
      )}
      {showVoice && s.staff && (
        <MerchantVoiceCopilotModal
          storeName={storeName}
          storeCode={storeCode}
          staffRole={role}
          onNavigateTab={(t) => {
            if (tabs.includes(t)) V(t);
          }}
          close={() => setShowVoice(false)}
        />
      )}
      {alertsOpen && (
        <Pop title="Store Notifications" close={() => setAlertsOpen(false)}>
          <div className="stack">
            <PhonePushControl roleLabel="merchant" compact />
            <UpdateFeed
              feed={feed.slice(0, 30)}
              open={(id, kind) => {
                setAlertsOpen(false);
                if (kind === "ticket") {
                  V("Tickets");
                  Q("");
                } else if (kind === "list") {
                  V("Lists");
                  Q("");
                } else {
                  V("Queue");
                  F("All");
                  Q(id);
                }
              }}
            />
          </div>
        </Pop>
      )}
    </main>
  );
}
