export const cats = [
  "Dairy & eggs",
  "Atta & rice",
  "Oil & masala",
  "Snacks",
  "Drinks",
  "Home care",
  "Fruits & veg",
  "Bakery",
  "Dal & sugar",
];
export type Product = {
  id: number;
  name: string;
  unit: string;
  price: number;
  stock: number;
  cat: number;
  aliases: string;
  active: boolean;
  barcode?: string;
  costPrice?: number;
  lowStockThreshold?: number;
  photo?: number;
};
export type Basket = Record<number, number>;
export type Line = Product & { qty: number; packed: boolean };
export type User = { name: string; phone: string };
export type OrderUpdate = { message: string; at: number };
export type Order = {
  id: string;
  user: User;
  lines: Line[];
  proposal?: Line[];
  proposalNote?: string;
  unavailable?: number;
  unavailables?: number[];
  by?: string;
  slot: number;
  status: string;
  version: number;
  total: number;
  paid: number;
  method: string;
  bag: string;
  created: number;
  arrival?: boolean;
  atStore?: boolean;
  pin?: string;
  pass?: string;
  family?: string;
  reason?: string;
  preDeducted?: { id: number; qty: number }[];
  history: (string | OrderUpdate)[];
};
export type ListRequest = {
  id: string;
  user: User;
  note: string;
  photo: boolean;
  quote?: Line[];
  allocated?: { id: number; qty: number }[];
  version: number;
  closed: boolean;
};
export type Settings = {
  address: string;
  open: number;
  close: number;
  capacity: number;
  paused: boolean;
  locality?: string;
  postalCode?: string;
  settlementUpi?: string;
  lat?: number;
  lng?: number;
};
export type StaffRole = "Owner" | "Manager" | "Packer" | "Cashier";
export type StoreStatus = "Pending" | "Approved" | "Suspended";
export type StoreSummary = {
  id: string;
  code: string;
  name: string;
  locality: string;
  postalCode: string;
  address: string;
  status: StoreStatus;
  open: number;
  close: number;
  paused: boolean;
  earliestSlot?: number;
  lat?: number;
  lng?: number;
  distanceKm?: number;
};
export type StaffMember = {
  id: string;
  storeId: string;
  phone: string;
  name: string;
  role: StaffRole;
  active: boolean;
  createdAt: number;
};
export type PartnerApplication = {
  id: string;
  shopName: string;
  ownerName: string;
  phone: string;
  address: string;
  locality: string;
  postalCode: string;
  settlementUpi: string;
  openHour: number;
  closeHour: number;
  capacity: number;
  status: "Pending" | "Approved" | "Rejected";
  storeId?: string;
  storeCode?: string;
  createdAt: number;
  reviewedAt?: number;
};
export type CustomerProfile = {
  phone: string;
  homeStoreId?: string;
  language: "en" | "te";
  favouritesByStore: Record<string, number[]>;
};
export type SupportTicket = {
  id: string;
  storeId: string;
  storeName?: string;
  orderId?: string;
  customerPhone: string;
  subject: string;
  message: string;
  status: "Open" | "In review" | "Resolved";
  assignedTo?: string;
  createdAt: number;
  updatedAt: number;
};
export type AuditEntry = {
  id: string;
  actorRole: string;
  actorId: string;
  storeId: string;
  action: string;
  target: string;
  reason: string;
  createdAt: number;
};
export type LedgerEntry = {
  id: string;
  storeId: string;
  orderId: string;
  kind: "Capture" | "Refund" | "Counter";
  method: string;
  amount: number;
  status: "Captured" | "Pending" | "Failed" | "Refunded";
  providerRef: string;
  createdAt: number;
};
export type Subscription = {
  storeId: string;
  planName: string;
  monthlyFee: number;
  status: "Trial" | "Active" | "Grace" | "Cancelled";
  trialEndsAt: number;
  renewsAt: number;
  failedAttempts: number;
  updatedAt: number;
};
export type InventoryBatch = {
  id: string;
  storeId: string;
  productId: number;
  batchCode: string;
  supplier: string;
  costPrice: number;
  qty: number;
  remainingQty: number;
  expiryDate: string;
  createdAt: number;
};
export type RestockAlert = {
  storeId: string;
  productId: number;
  customerPhone: string;
  productName?: string;
  inStock?: boolean;
  notifiedAt?: number;
};
export const loose = (p: Product) => p.unit === "kg";
export const cost = (p: Product, q: number) =>
  Math.round((p.price * q) / (loose(p) ? 1000 : 1));
export const bill = (ls: Line[]) => ls.reduce((a, l) => a + cost(l, l.qty), 0);
export const money = (p: number) =>
  "₹" +
  (p / 100).toLocaleString("en-IN", { minimumFractionDigits: p % 100 ? 2 : 0 });
export const amount = (p: Product, q: number) =>
  loose(p) ? (q >= 1000 ? q / 1000 + " kg" : q + " g") : q + " × " + p.unit;
export const terminal = (o: Order) =>
  ["Collected", "Cancelled", "No-show"].includes(o.status);
export const unchangedLine = (o: Order, line: Line) =>
  !o.proposal || o.proposal.some((p) => p.id === line.id && p.qty === line.qty);
export const unavailableIds = (o: Order) =>
  o.unavailables?.length
    ? o.unavailables
    : o.unavailable !== undefined
      ? [o.unavailable]
      : [];
export const time = (t: number) =>
  new Date(t).toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
export const groupImages = [0, 3, 2, 4, 5, 6, 10, 12, 9];
export const stockSeed = (): Product[] => {
  const rows: [string, string, number, number, string][] = [
    ["Fresh toned milk", "500 ml", 32, 0, "paalu పాలు"],
    ["Whole wheat atta", "5 kg", 248, 1, "pindi flour గోధుమ"],
    ["Sunflower oil", "1 L", 145, 2, "nune నూనె"],
    ["Basmati rice", "1 kg", 115, 1, "biyyam బియ్యం"],
    ["Salted potato chips", "52 g", 20, 3, "crisps"],
    ["Orange juice", "250 ml", 45, 4, "drink"],
    ["Fresh detergent", "1 kg", 120, 5, "washing powder"],
    ["Rose handwash", "250 ml", 85, 5, "soap"],
    ["White sugar", "kg", 48, 8, "panchadara చక్కెర పంచదార"],
    ["Toor dal", "kg", 155, 8, "pappu పప్పు"],
    ["Fresh tomatoes", "kg", 36, 6, "tomato టమాటా"],
    ["Robusta bananas", "6 pcs", 42, 6, "arati అరటి"],
    ["Brown bread", "400 g", 50, 7, "loaf"],
    ["Butter biscuits", "100 g", 25, 3, "cookies"],
    ["Garam masala", "100 g", 70, 2, "spices"],
    ["Farm fresh eggs", "6 pcs", 48, 0, "gudlu గుడ్లు"],
  ];
  return rows.map(([name, unit, price, cat, aliases], id) => ({
    name,
    unit,
    price: price * 100,
    cat,
    aliases,
    id,
    active: true,
    stock: unit === "kg" ? 12000 : id === 14 ? 0 : 30,
  }));
};
