import React, { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Brand, Auth, Photo, Pop, QR, useApp } from "./shared";
import { Requests, Ticket } from "./Orders";
import { LiveUpdate, useOrderUpdates } from "./Tracking";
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
      <b>Quick stock check &amp; update</b>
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
                "availability-row " + (item.available ? "in-stock" : "out-stock")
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
    .filter((line, idx) => !(idx === 0 && line.toLowerCase().startsWith("name,")))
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
            <button
              type="button"
              className="cancel-link"
              onClick={onRemove}
            >
              Remove custom photo
            </button>
          )}
        </div>
      </div>
      {cameraOn && (
        <div className="stack">
          <video muted playsInline ref={videoRef} />
          <button
            type="button"
            className="primary"
            onClick={capturePhoto}
          >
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
    const sampleCtx = sampleCanvas.getContext("2d", { willReadFrequently: true });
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
          ? { ...payload, text: [rawText, payload.text].filter(Boolean).join(" ") }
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
    const photoPayload =
      keepPhoto && preview ? { photo: preview } : {};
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
            <Camera size={16} />{" "}
            {cameraOn ? "Stop camera" : "Use live camera"}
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
            <input name="costPrice" type="number" min="0.01" step="0.01" required />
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

export default function Merchant() {
  const { state: s, act, notice } = useApp();
  const { notification, dismiss } = useOrderUpdates(false);
  const role: StaffRole = s.staffRole || "Owner";
  const canManageCatalog = role === "Owner" || role === "Manager";
  const canQuote = role !== "Cashier";
  const [page, V] = useState("Queue"),
    [q, Q] = useState(""),
    [product, B] = useState<Product & { reserved?: number }>(),
    [editPhoto, setEditPhoto] = useState(""),
    [removePhoto, setRemovePhoto] = useState(false),
    [showImport, setShowImport] = useState(false),
    [showBatch, setShowBatch] = useState(false),
    [showScan, setShowScan] = useState(false),
    [filter, F] = useState("Active");

  function openProductModal(p: Product & { reserved?: number }) {
    setEditPhoto("");
    setRemovePhoto(false);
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
  const storeUrl = location.origin + "/store/" + storeCode;
  const tabs = [
    "Queue",
    ...(canQuote ? ["Lists"] : []),
    ...(canManageCatalog ? ["Inventory", "Settings"] : []),
    "Reports",
    ...(role === "Owner" ? ["Team"] : []),
  ];
  const lowStockItems = s.products.filter(
    (p) =>
      p.active &&
      p.stock <= (p.lowStockThreshold ?? (loose(p) ? 1000 : 3)),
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
            V(notification.list ? "Lists" : "Queue");
            F("All");
            Q(notification.list ? "" : notification.id);
            window.scrollTo(0, 0);
          }}
        />
      )}
      <div className="row between">
        <Brand />
        <div className="row">
          <a href={s.store ? "/store/" + storeCode : "/"}>Shop view ↗</a>
          <a href="/admin">Admin ↗</a>
          {s.staff && (
            <button onClick={() => act({ op: "logout" })}>Sign out</button>
          )}
        </div>
      </div>
      {!s.staff ? (
        <div className="card login">
          <Auth />
        </div>
      ) : (
        <>
          <div className="row between">
            <div>
              <h1>{storeName}</h1>
              <small>
                Merchant workspace · {storeCode} · {s.staffName || "Staff"} ({role})
              </small>
            </div>
            <span className="pill">{s.store?.status || "Approved"}</span>
          </div>
          {s.store?.status === "Suspended" && (
            <aside className="stock-warning">
              <b>Store suspended from new orders</b>
              <span>
                Existing orders, packing, pickups, and customer refunds continue
                to work normally.
              </span>
            </aside>
          )}
          <nav className="row tabs">
            {tabs.map((t) => (
              <button
                className={t === page ? "primary" : ""}
                key={t}
                onClick={() => {
                  V(t);
                  Q("");
                }}
              >
                {t}
                {t === "Lists" && " (" + s.requests.length + ")"}
              </button>
            ))}
          </nav>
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
          {page === "Inventory" && (
            <>
              <InventoryEntry />
              {(lowStockItems.length > 0 || expiringBatches.length > 0) && (
                <aside className="stock-warning">
                  {lowStockItems.length > 0 && (
                    <span>
                      Low / out of stock:{" "}
                      {lowStockItems.map((p) => p.name).join(", ")}
                    </span>
                  )}
                  {expiringBatches.length > 0 && (
                    <span>
                      Batches expiring soon:{" "}
                      {expiringBatches
                        .map((b) => b.batchCode + " (" + b.expiryDate + ")")
                        .join(", ")}
                    </span>
                  )}
                </aside>
              )}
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
                .filter((p) =>
                  (p.name + " " + p.aliases + " " + (p.barcode || ""))
                    .toLowerCase()
                    .includes(q.toLowerCase()),
                )
                .map((p) => (
                  <div key={p.id} className="row item">
                    <Photo p={p} />
                    <div className="grow">
                      <b>{p.name}</b>
                      <small>
                        {money(p.price)} / {p.unit} ·{" "}
                        {p.active ? "Listed" : "Hidden"}
                        {p.barcode ? " · Barcode " + p.barcode : ""}
                        {p.costPrice !== undefined
                          ? " · Cost " + money(p.costPrice)
                          : ""}
                      </small>
                    </div>
                    <small>
                      {p.stock}
                      {loose(p) ? " g" : ""} stock
                      <br />
                      {p.reserved} held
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
                ))}
              {(s.batches || []).length > 0 && (
                <div className="card stack">
                  <b>Recorded expiry batches</b>
                  {(s.batches || []).slice(0, 12).map((b) => {
                    const p = s.products.find((x) => x.id === b.productId);
                    return (
                      <div key={b.id} className="row between">
                        <span>
                          <b>{p?.name || "#" + b.productId}</b> · {b.batchCode} ·{" "}
                          {b.supplier}
                        </span>
                        <small>
                          +{b.qty} · Cost {money(b.costPrice)} · Exp {b.expiryDate}
                        </small>
                      </div>
                    );
                  })}
                </div>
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
                    defaultValue={product.unit}
                  />
                </label>
                <small>
                  Pack size for display &amp; pricing (use <b>kg</b> for loose
                  goods counted in grams). Put how many packets you have in{" "}
                  <b>On hand</b> below.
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
                  />
                </label>
                <label>
                  On hand · stock quantity (packets/pcs, or grams for kg)
                  <input
                    required
                    name="stock"
                    type="number"
                    min="0"
                    defaultValue={product.stock}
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
                  />
                </label>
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
                  act({
                    op: "settings",
                    settings: {
                      ...Object.fromEntries(f),
                      open: Number(f.get("open")),
                      close: Number(f.get("close")),
                      capacity: Number(f.get("capacity")),
                      paused: f.has("paused"),
                    },
                  });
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
              {role === "Owner" && s.subscription && (
                <div className="card stack">
                  <div className="row between">
                    <b>Software subscription · {s.subscription.planName}</b>
                    <span className="pill">{s.subscription.status}</span>
                  </div>
                  <small>
                    {money(s.subscription.monthlyFee)}/month · Failed attempts:{" "}
                    {s.subscription.failedAttempts}. Billing is strictly
                    isolated from grocery payouts and never blocks pickup or
                    refunds.
                  </small>
                  <div className="row">
                    <button
                      type="button"
                      className="primary"
                      onClick={() =>
                        act({ op: "update_subscription", action: "activate" })
                      }
                    >
                      Activate / Renew
                    </button>
                    <button
                      type="button"
                      className="outline"
                      onClick={() =>
                        act({
                          op: "update_subscription",
                          action: "simulate_failure",
                        })
                      }
                    >
                      Simulate billing failure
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
              )}
            </div>
          )}
          {page === "Reports" && (
            <div className="stack">
              <div className="card stack">
                <h2>Today's orders · IST</h2>
                <strong>Collected sales {sum()}</strong>
                {["Cash", "UPI", "Demo prepaid"].map((m) => (
                  <div key={m}>
                    {m} · {sum(m)}
                  </div>
                ))}
                <span>{totals.length} collected today by order date</span>
                <h3>All time &amp; margins</h3>
                <span>
                  Open dues{" "}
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
                  cancellations
                </span>
                <span>
                  Cancelled or missed prepaid refunds (demo){" "}
                  {money(
                    s.orders
                      .filter(
                        (o) =>
                          terminal(o) &&
                          o.status !== "Collected" &&
                          o.method === "Demo prepaid",
                      )
                      .reduce((n, o) => n + o.total, 0),
                  )}
                </span>
                <span>
                  Cost-based margin (SKUs with cost entered):{" "}
                  {collectedWithCost.length
                    ? `${money(marginRevenue - marginCost)} on ${money(marginRevenue)} revenue`
                    : "Enter cost prices or batches to calculate margins"}
                </span>
              </div>
              {s.statement && (
                <div className="card stack">
                  <div className="row between">
                    <h2>Settlement statement</h2>
                    {canManageCatalog && (
                      <a className="outline" href="/api/export">
                        Export CSV
                      </a>
                    )}
                  </div>
                  <span>Online captures: {money(s.statement.captures)}</span>
                  <span>Counter receipts: {money(s.statement.counter)}</span>
                  <span>Refunds issued: {money(s.statement.refunds)}</span>
                  <strong>
                    Net settlement: {money(s.statement.netSettlement)}
                  </strong>
                  {s.statement.exceptions.length > 0 && (
                    <div className="stack">
                      <b>
                        Exception queue ({s.statement.exceptions.length})
                      </b>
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
                  {(s.ledger || []).slice(0, 10).map((l) => (
                    <small key={l.id}>
                      {time(l.createdAt)} · {l.orderId} · {l.kind} · {l.method} ·{" "}
                      {money(l.amount)} · {l.status} ({l.providerRef})
                    </small>
                  ))}
                </div>
              )}
              {(s.tickets || []).length > 0 && (
                <div className="card stack">
                  <b>Store support tickets</b>
                  {(s.tickets || []).map((t) => (
                    <div key={t.id} className="row between">
                      <span>
                        <b>{t.id}</b> · {t.subject} ({t.status})
                      </span>
                      {canManageCatalog && t.status !== "Resolved" && (
                        <button
                          type="button"
                          className="outline"
                          onClick={() =>
                            act({
                              op: "update_ticket",
                              id: t.id,
                              status: "Resolved",
                            })
                          }
                        >
                          Mark resolved
                        </button>
                      )}
                    </div>
                  ))}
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
    </main>
  );
}
