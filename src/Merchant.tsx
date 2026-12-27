import React, { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Bell,
  Camera,
  ClipboardList,
  FileText,
  LifeBuoy,
  Package,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";
import {
  AccountMenu,
  Auth,
  Brand,
  PasswordStrength,
  Photo,
  Pop,
  QR,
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
import {
  cats,
  cost,
  Product,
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

function InventoryEntry() {
  const { state: s, act } = useApp();
  const [entry, setEntry] = useState("");
  const [status, setStatus] = useState("");
  const availableProducts = s.products
    .filter((p) => p.active)
    .map((p) => ({ ...p, stock: Math.max(0, p.stock - (p.reserved || 0)) }));
  const { entryChecks, unknownEntries } = evaluateEntry(
    entry,
    availableProducts,
  );
  const ready = entryChecks.find((c) => c.available && c.required);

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
        setEntry("");
      },
    );
  }

  return (
    <div className="card stack">
      <b>Quick stock update</b>
      <form
        className="row item-entry"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready?.required) submit(ready.product, ready.required);
        }}
      >
        <input
          type="search"
          placeholder="Enter item &amp; qty (e.g. ghee 1kg)"
          value={entry}
          onChange={(e) => {
            setEntry(e.target.value);
            setStatus("");
          }}
        />
        {ready?.required && (
          <button type="submit" className="outline enter-btn">
            Enter {amount(ready.product, ready.required)}
          </button>
        )}
      </form>
      {(entryChecks.length > 0 || unknownEntries.length > 0) && (
        <div className="list-availability item-check" aria-live="polite">
          {entryChecks.map((item, index) => (
            <div
              className={
                "availability-row " +
                (item.available ? "in-stock" : "out-stock")
              }
              key={item.id + "-inv-" + index}
            >
              <span>
                {item.name}
                {item.required !== undefined &&
                  " · " + amount(item.product, item.required)}
              </span>
              <div className="row">
                <strong>
                  {item.available && item.required
                    ? "Available · " +
                      amount(item.product, item.stock - item.required) +
                      " left after update"
                    : item.status}
                </strong>
                {item.available && item.required && (
                  <button
                    type="button"
                    className="outline enter-btn"
                    onClick={() => submit(item.product, item.required!)}
                  >
                    Enter {amount(item.product, item.required)}
                  </button>
                )}
              </div>
            </div>
          ))}
          {unknownEntries.map((item, index) => (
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
  const { act } = useApp();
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

function readImageFile(
  file: File | undefined,
  maxBytes: number,
  notice: (s: string, failure?: boolean) => void,
  onLoad: (dataUrl: string) => void,
) {
  if (!file) return;
  if (file.size > maxBytes) {
    notice(`Choose a photo under ${Math.round(maxBytes / 1000000)} MB`, true);
    return;
  }
  const reader = new FileReader();
  reader.onload = () => onLoad(String(reader.result || ""));
  reader.readAsDataURL(file);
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
  const videoRef = useRef<HTMLVideoElement>(null);
  const [cameraOn, setCameraOn] = useState(false);

  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let stream: MediaStream | undefined;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "environment",
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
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

  function capturePhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    onSelect(encodeVideoFrame(video, canvas, 960, 0.85));
    setCameraOn(false);
  }

  return (
    <div className="stack photo-picker">
      <div className="row">
        {photo ? (
          <img
            className="photo"
            src={photo}
            alt={product.name || "New photo"}
          />
        ) : !removed ? (
          <Photo p={product} />
        ) : null}
        <div className="stack grow">
          <small>Product photo (capture or upload)</small>
          <div className="row wrap">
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
                    onSelect(url);
                    setCameraOn(false);
                  });
                  e.target.value = "";
                }}
              />
            </label>
          </div>
          {(photo || (product.photo && !removed)) && (
            <button type="button" className="cancel-link" onClick={onRemove}>
              Remove custom photo
            </button>
          )}
        </div>
      </div>
      {cameraOn && (
        <div className="stack">
          <video muted playsInline ref={videoRef} />
          <button type="button" className="primary" onClick={capturePhoto}>
            Snap photo
          </button>
        </div>
      )}
    </div>
  );
}

function ScanStockModal({
  products,
  close,
}: {
  products: Product[];
  close: () => void;
}) {
  const { act, notice } = useApp();
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanningRef = useRef(false);
  const usedCameraRef = useRef(false);
  const [cameraOn, setCameraOn] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [autoNote, setAutoNote] = useState("");
  const [preview, setPreview] = useState("");
  const [keepPhoto, setKeepPhoto] = useState(true);
  const [engine, setEngine] = useState("");
  const [rawText, setRawText] = useState("");
  const [appendBack, setAppendBack] = useState(false);
  const [matchedId, setMatchedId] = useState<number | undefined>();
  const [addNew, setAddNew] = useState(true);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("1 pack");
  const [priceInr, setPriceInr] = useState("");
  const [cat, setCat] = useState(0);
  const [barcode, setBarcode] = useState("");
  const [aliases, setAliases] = useState("");
  const [qty, setQty] = useState("1");

  useEffect(() => {
    if (!cameraOn) {
      setAutoNote("");
      return;
    }
    usedCameraRef.current = true;
    let cancelled = false;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let prevSample: Uint8ClampedArray | undefined;
    const canvas = document.createElement("canvas");
    const sampleCanvas = document.createElement("canvas");
    sampleCanvas.width = 32;
    sampleCanvas.height = 32;
    const sampleCtx = sampleCanvas.getContext("2d", {
      willReadFrequently: true,
    });
    const Detector = (window as any).BarcodeDetector;
    const detector = Detector ? new Detector() : undefined;

    function isFrameSteady(video: HTMLVideoElement) {
      if (!sampleCtx) return true;
      sampleCtx.drawImage(video, 0, 0, 32, 32);
      const data = sampleCtx.getImageData(0, 0, 32, 32).data;
      if (!prevSample) {
        prevSample = new Uint8ClampedArray(data);
        return false;
      }
      let diff = 0;
      for (let i = 0; i < data.length; i += 4) {
        diff += Math.abs(data[i] - prevSample[i]);
      }
      prevSample = new Uint8ClampedArray(data);
      return diff / (32 * 32) < 11;
    }

    let steadyMisses = 0;

    async function grabAndScan(force = false) {
      const video = videoRef.current;
      if (
        cancelled ||
        !video ||
        video.readyState < 2 ||
        !video.videoWidth ||
        scanningRef.current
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
      if (!force && !detectedBarcode && !isFrameSteady(video)) {
        steadyMisses = 0;
        setAutoNote("Hold packet inside frame & keep steady…");
        return;
      }
      const deepRetry = steadyMisses >= 2;
      const dataUrl = encodeVideoFrame(
        video,
        canvas,
        deepRetry ? 1280 : 960,
        deepRetry ? 0.9 : 0.82,
      );
      setPreview(dataUrl);
      setAutoNote(
        deepRetry
          ? "Running deep scan / Vision AI on packet…"
          : "Packet captured — scanning…",
      );
      const ok = await runScan(
        {
          image: dataUrl,
          barcode: detectedBarcode || undefined,
          fast: !deepRetry,
        },
        true,
      );
      if (ok && !cancelled) {
        setCameraOn(false);
      } else {
        steadyMisses = deepRetry ? 0 : steadyMisses + 1;
      }
    }

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: "environment",
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setAutoNote("Auto-scanning… hold packet steady in front of camera");
        timer = window.setTimeout(async function loop() {
          if (cancelled) return;
          await grabAndScan(false);
          if (!cancelled) timer = window.setTimeout(loop, 650);
        }, 500);
      } catch {
        notice("Camera unavailable — upload a packet photo instead", true);
        setCameraOn(false);
      }
    }
    start();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [cameraOn]);

  async function runScan(
    payload: {
      image?: string;
      text?: string;
      barcode?: string;
      fast?: boolean;
    },
    autoMode = false,
  ): Promise<boolean> {
    if (scanningRef.current) return false;
    scanningRef.current = true;
    setScanning(true);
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
        body: JSON.stringify(mergedPayload),
      });
      const d = await r.json();
      if (!r.ok) {
        if (!autoMode) notice(d.message || "Could not scan packet", true);
        return false;
      }
      const detected = Boolean(
        d.confident &&
        d.name &&
        d.name !== "Scanned Item" &&
        (d.rawText || d.barcode),
      );
      if (autoMode && !detected) {
        setAutoNote(
          "Could not read packet clearly yet — center packet & reduce glare…",
        );
        return false;
      }
      setAppendBack(false);
      setEngine(d.engine || "");
      setRawText(d.rawText || "");
      setMatchedId(d.matchedProductId);
      setAddNew(d.matchedProductId === undefined);
      setName(d.name || "");
      setUnit(d.unit || "1 pack");
      setPriceInr(d.price ? String(d.price / 100) : "");
      setCat(typeof d.cat === "number" ? d.cat : 0);
      setBarcode(d.barcode || "");
      setAliases(d.aliases || "");
      setQty(String(d.qty || 1));
      return detected;
    } catch {
      if (!autoMode) notice("Failed to analyze packet", true);
      return false;
    } finally {
      scanningRef.current = false;
      setScanning(false);
    }
  }

  function onFile(file?: File) {
    readImageFile(file, 4000000, notice, (dataUrl) => {
      setPreview(dataUrl);
      runScan({ image: dataUrl });
    });
  }

  async function captureFrame() {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")?.drawImage(video, 0, 0);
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
    const dataUrl = canvas.toDataURL("image/png");
    setPreview(dataUrl);
    setCameraOn(false);
    runScan({ image: dataUrl, barcode: detectedBarcode || undefined });
  }

  const matched =
    matchedId !== undefined
      ? products.find((p) => p.id === matchedId)
      : undefined;

  function saveScanned(keepOpen: boolean) {
    const addQty = Math.max(1, Math.round(Number(qty || 1)));
    const pricePaise = Math.max(1, Math.round(Number(priceInr) * 100));
    const afterSave = () => {
      if (!keepOpen) {
        close();
        return;
      }
      setPreview("");
      setEngine("");
      setRawText("");
      setMatchedId(undefined);
      setAddNew(true);
      setName("");
      setUnit("1 pack");
      setPriceInr("");
      setCat(0);
      setBarcode("");
      setAliases("");
      setQty("1");
      if (usedCameraRef.current) setCameraOn(true);
    };
    const photoPayload = keepPhoto && preview ? { photo: preview } : {};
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
            unit,
            price: pricePaise,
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
            <div style={{ position: "relative" }}>
              <video muted playsInline ref={videoRef} />
              <div
                style={{
                  position: "absolute",
                  inset: "12% 16%",
                  border: "2px dashed rgba(255,255,255,.78)",
                  borderRadius: 12,
                  pointerEvents: "none",
                  boxShadow: "0 0 0 999px rgba(0,0,0,.18)",
                }}
              />
            </div>
            {autoNote && <aside>{autoNote}</aside>}
            <button
              type="button"
              className="outline"
              onClick={captureFrame}
              disabled={scanning}
            >
              Capture manually now
            </button>
          </div>
        )}
        {preview && (
          <div className="stack">
            <img
              src={preview}
              alt="Scanned packet"
              className="listphoto"
              style={{ maxHeight: 120 }}
            />
            <label className="row">
              <input
                type="checkbox"
                checked={keepPhoto}
                onChange={(e) => setKeepPhoto(e.target.checked)}
              />
              Keep scanned photo as product photo
            </label>
          </div>
        )}
        {scanning && <aside>Reading packet text and product details…</aside>}
        {engine && (
          <aside className="stack">
            <div className="row between">
              <b>{engine}</b>
              {rawText && (
                <label
                  className="outline"
                  style={{
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    minHeight: 34,
                    padding: "0 10px",
                    fontSize: 12,
                  }}
                >
                  Scan back / MRP
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      setAppendBack(true);
                      onFile(e.target.files?.[0]);
                    }}
                  />
                </label>
              )}
            </div>
            {rawText && <small>Detected text: {rawText}</small>}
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
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="row">
            <label className="grow">
              Unit (use kg for loose)
              <input
                required
                value={unit}
                readOnly={Boolean(matched && !addNew)}
                onChange={(e) => setUnit(e.target.value)}
              />
            </label>
            <label className="grow">
              Price in ₹
              <input
                required
                type="number"
                min="0.01"
                step="0.01"
                placeholder="Enter MRP ₹"
                value={priceInr}
                onChange={(e) => setPriceInr(e.target.value)}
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
              disabled={scanning || !name || !priceInr}
            >
              {matched && !addNew ? "Add to existing stock" : "Add to stock"}
            </button>
            <button
              type="button"
              className="outline"
              disabled={scanning || !name || !priceInr}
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
  close,
}: {
  products: Product[];
  close: () => void;
}) {
  const { act } = useApp();
  const [productId, setProductId] = useState(String(products[0]?.id ?? 0));
  return (
    <Pop title="Record supplier batch" close={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          act(
            {
              op: "add_batch",
              productId: Number(productId),
              batchCode: f.get("batchCode"),
              supplier: f.get("supplier"),
              costPrice: Math.round(Number(f.get("costPrice")) * 100),
              qty: Number(f.get("qty")),
              expiryDate: f.get("expiryDate"),
            },
            () => close(),
          );
        }}
      >
        <label>
          Product
          <select
            value={productId}
            onChange={(e) => setProductId(e.target.value)}
          >
            {products.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.unit})
              </option>
            ))}
          </select>
        </label>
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
            />
          </label>
          <label className="grow">
            Quantity (g for kg)
            <input name="qty" type="number" min="1" required />
          </label>
        </div>
        <label>
          Expiry date
          <input name="expiryDate" type="date" required />
        </label>
        <button className="primary">Save batch &amp; add stock</button>
      </form>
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
      <div className="row tabs">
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
                  <div className="row wrap">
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
          <div className="row wrap">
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
        <div className="row wrap">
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

function MerchantRestockPlanner() {
  const { state: s, notice } = useApp();
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<{
    engine: string;
    summary: string;
    restock: {
      productId: number;
      productName: string;
      currentStock: string;
      recommendedAdd: string;
      priority: string;
      reason: string;
    }[];
  }>();
  return (
    <div className="card stack">
      <div className="row between wrap">
        <div>
          <b>AI Restock Planner</b>
          <small>
            {" "}
            · Analyzes low stock and recent sales for {s.store?.name || "your shop"}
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
            } catch (e: any) {
              notice(e?.message || "AI restock check failed", true);
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? "Analyzing stock..." : "Get AI restock plan"}
        </button>
      </div>
      {plan && (
        <div className="stack">
          <small>
            <b>{plan.engine}:</b> {plan.summary}
          </small>
          {plan.restock.map((r) => (
            <div key={r.productId} className="row between wrap">
              <span>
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
                </span>{" "}
                <b>{r.productName}</b> ({r.currentStock} left) — {r.reason}
              </span>
              <b>Order +{r.recommendedAdd}</b>
            </div>
          ))}
        </div>
      )}
    </div>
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
    [modalUnit, setModalUnit] = useState("1 pack"),
    [modalStock, setModalStock] = useState(0),
    [priceDraft, setPriceDraft] = useState(0),
    [costDraft, setCostDraft] = useState(0),
    [editPhoto, setEditPhoto] = useState(""),
    [removePhoto, setRemovePhoto] = useState(false),
    [qrPhoto, setQrPhoto] = useState(""),
    [removeQr, setRemoveQr] = useState(false),
    [showImport, setShowImport] = useState(false),
    [showBatch, setShowBatch] = useState(false),
    [showScan, setShowScan] = useState(false),
    [filter, F] = useState("Active"),
    [invFilter, setInvFilter] = useState<"All" | "InStock" | "OutStock">("All"),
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
    setModalUnit(p.unit);
    setModalStock(p.stock);
    setPriceDraft(p.price / 100);
    setCostDraft((p.costPrice || 0) / 100);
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
      <div className="row between wrap">
        <Brand />
        <div className="row wrap">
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
          <InstallAppButton roleLabel="merchant" className="outline" />
          <a
            href={s.store ? "/shop/store/" + storeCode : "/shop/"}
            {...portalLinkProps("/shop/")}
          >
            {te ? "షాప్ చూడండి ↗" : "Shop view ↗"}
          </a>
          <a href="/shop/login" {...portalLinkProps("/shop/login")}>
            Customer login ↗
          </a>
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
              ]}
              logoutLabel={te ? "సైన్ అవుట్" : "Sign out"}
              onLogout={() => act({ op: "logout" })}
              onLogoutAll={() => act({ op: "logout_all" })}
            />
            </>
          )}
        </div>
      </div>
      {!s.staff ? (
        <div className="stack">
          <NotificationPromptBanner roleLabel="merchant" />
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
          </div>
          </div>
        </div>
      ) : (
        <>
          <div className="stack">
            <NotificationPromptBanner roleLabel="merchant" />
            <div>
              <h1>{storeName}</h1>
              <small>
                Merchant workspace · {storeCode} · {s.staffName || "Staff"}
              </small>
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
                <span>{te ? "కొత్త / యాక్టివ్ ఆర్డర్లు" : "Active orders"}</span>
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
                  <span>{te ? "ధర చెప్పాల్సిన లిస్ట్‌లు" : "Lists to price"}</span>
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
                  <span>{te ? "తక్కువ / ఖాళీ సరుకు" : "Low / out of stock"}</span>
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
                <span>
                  <LifeBuoy size={13} className="inline-icon" />{" "}
                  {te ? "టికెట్లు & సహాయం" : "Support & Tickets"}
                </span>
              </button>
            </div>
          </div>
          {s.store?.status === "Suspended" && (
            <aside className="stock-warning">
              <b>Store paused from new orders</b>
              <span>
                Existing orders and customer pickups continue normally.
              </span>
            </aside>
          )}
          <nav className="row tabs">
            {tabs.map((t) => (
              <button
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
                    <ClipboardList size={15} />
                    <span>
                      {(te ? "ఆర్డర్లు" : "Orders") +
                        (orders.filter((o) => !terminal(o)).length
                          ? " (" + orders.filter((o) => !terminal(o)).length + ")"
                          : "")}
                    </span>
                  </>
                ) : t === "Lists" ? (
                  <>
                    <FileText size={15} />
                    <span>
                      {(te ? "షాపింగ్ లిస్ట్‌లు" : "Shopping lists") +
                        (s.requests.length ? " (" + s.requests.length + ")" : "")}
                    </span>
                  </>
                ) : t === "Inventory" ? (
                  <>
                    <Package size={15} />
                    <span>{te ? "సరుకు" : "Inventory"}</span>
                  </>
                ) : t === "Tickets" ? (
                  <>
                    <LifeBuoy size={15} />
                    <span>
                      {(te ? "టికెట్లు" : "Tickets") +
                        (openTicketsCount ? " (" + openTicketsCount + ")" : "")}
                    </span>
                  </>
                ) : t === "Settings" ? (
                  <>
                    <Settings size={15} />
                    <span>{te ? "సెట్టింగ్స్" : "Settings"}</span>
                  </>
                ) : t === "Reports" ? (
                  <>
                    <BarChart3 size={15} />
                    <span>{te ? "లెక్కలు" : "Reports"}</span>
                  </>
                ) : t === "Team" ? (
                  <>
                    <Users size={15} />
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
          {["Inventory", "Queue"].includes(page) && (
            <input
              placeholder={
                page === "Queue"
                  ? "Search order, phone or name"
                  : "Find a product or barcode"
              }
              value={q}
              onChange={(e) => Q(e.target.value)}
            />
          )}
          {page === "Queue" && (
            <>
              <div className="row tabs">
                {[
                  "All",
                  "Active",
                  "Submitted",
                  "Packing",
                  "Ready",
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
              <div className="row" style={{ flexWrap: "wrap" }}>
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
                  onClick={() => setShowBatch(true)}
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
              <InventoryEntry />
              <MerchantRestockPlanner />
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
                    className={"pill-btn" + (invFilter === "OutStock" ? " active" : "")}
                    onClick={() => setInvFilter("OutStock")}
                  >
                    Out of Stock ({s.products.filter((p) => p.stock === 0).length})
                  </button>
                </div>
                <small className="workflow-help" style={{ margin: 0 }}>
                  Booked orders reserve stock immediately; shelf stock deducts after payment &amp; pickup.
                </small>
              </div>
              {lowStockItems.length > 0 && (
                <small className="workflow-help">
                  Out / low stock: {lowStockItems.map((p) => p.name).join(", ")}
                </small>
              )}
              {expiringBatches.length > 0 && (
                <aside className="stock-warning">
                  <span>
                    Batches expiring soon:{" "}
                    {expiringBatches
                      .map((b) => b.batchCode + " (" + b.expiryDate + ")")
                      .join(", ")}
                  </span>
                </aside>
              )}
              {showScan && (
                <ScanStockModal
                  products={s.products}
                  close={() => setShowScan(false)}
                />
              )}
              {showImport && (
                <CsvImportModal close={() => setShowImport(false)} />
              )}
              {showBatch && (
                <BatchModal
                  products={s.products}
                  close={() => setShowBatch(false)}
                />
              )}
              {s.products
                .filter(
                  (p) =>
                    (invFilter === "All" ||
                      (invFilter === "InStock" ? p.stock > 0 : p.stock === 0)) &&
                    (p.name + " " + p.aliases + " " + (p.barcode || ""))
                      .toLowerCase()
                      .includes(q.toLowerCase()),
                )
                .map((p) => {
                  const low =
                    p.stock > 0 &&
                    p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3));
                  return (
                    <div
                      key={p.id}
                      className={
                        "row item" +
                        (p.stock === 0 ? " item-out" : low ? " item-low" : "")
                      }
                    >
                      <Photo p={p} />
                      <div className="grow">
                        <b>{p.name}</b>
                        <small>
                          {money(p.price)} / {p.unit}
                          {p.mrpPrice ? " · MRP " + money(p.mrpPrice) : ""}
                          {!p.active ? " · Hidden" : ""}
                          {p.barcode ? " · #" + p.barcode : ""}
                        </small>
                        {p.costPrice !== undefined && (
                          <small>
                            Buy {money(p.costPrice)} · Profit {money(p.price - p.costPrice)} · Markup {priceMarkupPercent(p.costPrice, p.price)?.toFixed(1)}%
                          </small>
                        )}
                      </div>
                      <small>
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
                      <button
                        className="outline"
                        onClick={() => openProductModal(p)}
                      >
                        Edit
                      </button>
                    </div>
                  );
                })}
              {(s.batches || []).length > 0 && (
                <details className="original-list-text">
                  <summary>
                    Supplier batches ({(s.batches || []).length})
                  </summary>
                  <div className="card stack">
                    {(s.batches || []).slice(0, 12).map((b) => {
                      const p = s.products.find((x) => x.id === b.productId);
                      return (
                        <div key={b.id} className="row between">
                          <span>
                            <b>{p?.name || "#" + b.productId}</b> · {b.batchCode}{" "}
                            · {b.supplier}
                          </span>
                          <small>
                            +{b.qty} · Cost {money(b.costPrice)} · Exp{" "}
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
                        price: Math.round(Number(f.get("price")) * 100),
                        costPrice: f.get("costPrice")
                          ? Math.round(Number(f.get("costPrice")) * 100)
                          : undefined,
                        mrpPrice: f.get("mrpPrice")
                          ? Math.round(Number(f.get("mrpPrice")) * 100)
                          : undefined,
                        stock: Number(f.get("stock")),
                        cat: Number(f.get("cat")),
                      },
                    },
                    () => B(undefined),
                  );
                }}
              >
                <ProductPhotoPicker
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
                  <input name="name" required defaultValue={product.name} />
                </label>
                <label>
                  Search aliases
                  <input name="aliases" defaultValue={product.aliases} />
                </label>
                <label>
                  Category
                  <select name="cat" defaultValue={product.cat}>
                    {cats.map((c, i) => (
                      <option key={c} value={i}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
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
                    defaultValue={product.price / 100}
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
                    defaultValue={
                      product.costPrice !== undefined
                        ? product.costPrice / 100
                        : ""
                    }
                    onChange={(e) => setCostDraft(Number(e.target.value) || 0)}
                  />
                </label>
                {costDraft > 0 && (
                  <div className="card stack" aria-live="polite">
                    <b>Price and profit guide</b>
                    <small>Markup: {priceMarkupPercent(costDraft * 100, priceDraft * 100)?.toFixed(1)}% · Gross margin: {grossMarginPercent(costDraft * 100, priceDraft * 100)?.toFixed(1)}%</small>
                    <small>Estimated profit: {money(Math.round((priceDraft - costDraft) * 100))} per {product.unit}.</small>
                    {product.costPrice && product.price && <small>Keeping the saved {priceMarkupPercent(product.costPrice, product.price)?.toFixed(1)}% markup, a buying cost of {money(Math.round(costDraft * 100))} suggests selling at {money(suggestedSellingPrice(product.costPrice, product.price, Math.round(costDraft * 100)) || 0)}.</small>}
                  </div>
                )}
                <label>
                  MRP in INR (optional)
                  <input name="mrpPrice" type="number" min=".01" step=".01" defaultValue={product.mrpPrice ? product.mrpPrice / 100 : ""} />
                </label>
                <small>Selling price cannot be higher than MRP. Previous MRP values remain in the merchant history.</small>
                {(product.mrpHistory || []).length > 0 && (
                  <details className="original-list-text">
                    <summary>Previous MRP values (inactive)</summary>
                    {(product.mrpHistory || []).map((entry, index) => <small key={entry.changedAt + "-" + index}>{money(entry.price)} · inactive since {new Date(entry.changedAt).toLocaleDateString("en-IN")}</small>)}
                  </details>
                )}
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
                <div className="row">
                  <QR value={storeUrl} />
                  <div className="stack">
                    <span>
                      Shareable link: <code>{storeUrl}</code>
                    </span>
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
                <div className="row">
                  <label className="grow">
                    Locality
                    <input
                      name="locality"
                      defaultValue={settings.locality || ""}
                    />
                  </label>
                  <label className="grow">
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
                <label>
                  Orders per 15-minute window
                  <input
                    name="capacity"
                    type="number"
                    min="1"
                    defaultValue={settings.capacity}
                  />
                </label>
                <label>
                  <input
                    name="paused"
                    type="checkbox"
                    defaultChecked={settings.paused}
                  />{" "}
                  Pause new orders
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
            <div className="stack">
              <div className="card stack">
                <h2>Today's sales</h2>
                <strong>Collected {sum()}</strong>
                {["Cash", "UPI", "Demo prepaid"].map((m) => (
                  <div key={m}>
                    {m} · {sum(m)}
                  </div>
                ))}
                <span>{totals.length} orders picked up today</span>
                <h3>Summary</h3>
                <span>
                  Pending pickup total{" "}
                  {money(
                    s.orders
                      .filter((o) => !terminal(o))
                      .reduce((n, o) => n + o.total - o.paid, 0),
                  )}
                </span>
                <span>
                  {s.orders.filter((o) => o.status === "No-show").length} missed
                  pickups
                </span>
                <span>
                  {s.orders.filter((o) => o.status === "Cancelled").length}{" "}
                  cancelled orders
                </span>
                <span>
                  Profit (on items with cost entered):{" "}
                  {collectedWithCost.length
                    ? `${money(marginRevenue - marginCost)} on ${money(marginRevenue)} sales`
                    : "Add cost prices in Inventory to see profit"}
                </span>
              </div>
              {s.statement && (
                <div className="card stack">
                  <div className="row between">
                    <h2>Payment summary</h2>
                    {canManageCatalog && (
                      <a className="outline" href="/api/export">
                        Download CSV
                      </a>
                    )}
                  </div>
                  <span>Online payments: {money(s.statement.captures)}</span>
                  <span>Cash / UPI at shop: {money(s.statement.counter)}</span>
                  <span>Refunds: {money(s.statement.refunds)}</span>
                  <strong>
                    Net total: {money(s.statement.netSettlement)}
                  </strong>
                  {s.statement.exceptions.length > 0 && (
                    <div className="stack">
                      <b>Needs check ({s.statement.exceptions.length})</b>
                      {s.statement.exceptions.map((ex) => (
                        <div key={ex.id} className="row between">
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
            <div className="stack">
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
                <div className="row">
                  <label className="grow">
                    Name
                    <input name="name" required maxLength={60} />
                  </label>
                  <label className="grow">
                    Mobile
                    <input
                      name="phone"
                      type="tel"
                      required
                      pattern="[6-9][0-9]{9}"
                      maxLength={10}
                    />
                  </label>
                </div>
                <div className="row">
                  <label className="grow">
                    Role
                    <select name="role" defaultValue="Packer">
                      <option value="Owner">Owner</option>
                      <option value="Manager">Manager</option>
                      <option value="Packer">Packer</option>
                      <option value="Cashier">Cashier</option>
                    </select>
                  </label>
                  <label className="grow">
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
                  <div key={m.id} className="row between">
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
