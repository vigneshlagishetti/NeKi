import { createHmac, timingSafeEqual } from "node:crypto";
import { check } from "./shop";

export function isRazorpayEnabled(): boolean {
  return Boolean(
    (process.env.RAZORPAY_KEY_ID || "").trim() &&
      (process.env.RAZORPAY_KEY_SECRET || "").trim(),
  );
}

export function getRazorpayKeyId(): string {
  return (process.env.RAZORPAY_KEY_ID || "").trim();
}

export function buildUpiLink(params: {
  upiId: string;
  storeName: string;
  amountPaise: number;
  orderId: string;
}): string {
  const rupees = (params.amountPaise / 100).toFixed(2);
  const query = new URLSearchParams({
    pa: params.upiId.trim(),
    pn: params.storeName.trim().slice(0, 50),
    am: rupees,
    cu: "INR",
    tn: `NeKi Order #${params.orderId}`,
  });
  return `upi://pay?${query.toString()}`;
}

export async function createRazorpayOrder(
  amountPaise: number,
  receipt: string,
  notes?: Record<string, string>,
): Promise<{ id: string; amount: number; currency: string; keyId: string }> {
  const keyId = getRazorpayKeyId();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  check(keyId && keySecret, "Razorpay keys are not configured");
  check(Number.isSafeInteger(amountPaise) && amountPaise >= 100, "Invalid amount");

  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const res = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Basic ${auth}`,
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: "INR",
      receipt: receipt.slice(0, 40),
      ...(notes && Object.keys(notes).length ? { notes } : {}),
    }),
    signal: AbortSignal.timeout(10000),
  });
  check(res.ok, "Could not create Razorpay payment order");
  const data: any = await res.json();
  return {
    id: data.id,
    amount: data.amount,
    currency: data.currency || "INR",
    keyId,
  };
}

export function verifyRazorpaySignature(params: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}): boolean {
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  if (!keySecret) return false;
  const body = `${params.razorpayOrderId}|${params.razorpayPaymentId}`;
  const expected = createHmac("sha256", keySecret).update(body).digest("hex");
  const actual = String(params.razorpaySignature || "").trim();
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string,
  secret = (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim(),
): boolean {
  if (!secret || !signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const actual = String(signature || "").trim();
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export type RazorpayRefundResult = {
  ok: boolean;
  refundId?: string;
  status?: string;
  error?: string;
};

export async function refundRazorpayPayment(
  paymentId: string,
  amountPaise: number,
): Promise<RazorpayRefundResult> {
  const keyId = getRazorpayKeyId();
  const keySecret = (process.env.RAZORPAY_KEY_SECRET || "").trim();
  if (!keyId || !keySecret || !paymentId) {
    return { ok: false, error: "Razorpay keys or payment ID missing" };
  }
  const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  try {
    const res = await fetch(
      `https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Basic ${auth}`,
        },
        body: JSON.stringify({
          amount: amountPaise,
          speed: "optimum",
        }),
        signal: AbortSignal.timeout(12000),
      },
    );
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        error:
          data?.error?.description ||
          data?.error?.reason ||
          `Razorpay refund HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      refundId: typeof data?.id === "string" ? data.id : undefined,
      status: typeof data?.status === "string" ? data.status : "processed",
    };
  } catch (err: any) {
    return { ok: false, error: err?.message || "Razorpay refund network error" };
  }
}
