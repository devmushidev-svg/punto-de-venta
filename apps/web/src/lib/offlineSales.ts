// Offline real para ventas: si no hay internet, la venta se guarda en IndexedDB y se reenvía
// al reconectar. El servidor deduplica por `clientRef` (idempotencia), así que un reenvío nunca duplica.
import { ApiError, getApiBase, getSessionToken } from "../api/client";
import { classifyDrainStatus, isOfflineError } from "./offlineSalesPolicy";

export { isOfflineError } from "./offlineSalesPolicy";

const DB_NAME = "pf-offline";
const STORE = "saleOutbox";
export const OUTBOX_EVENT = "pf-outbox-changed";

export type SaleBody = {
  clientRef?: string;
  customerId?: string | null;
  terms?: string;
  priceTier?: number;
  notes?: string;
  sellerName?: string;
  /** Clave de administrador para precio especial: nunca se guarda en la cola sin conexión. */
  adminPassword?: string;
  paid?: number;
  saleDate?: string;
  cashSessionId?: string | null;
  lines: { productId: string; qty: number; unitPrice?: number; discountPercent?: number }[];
};

type OutboxItem = {
  clientRef: string;
  body: SaleBody;
  createdAt: number;
  status: "pending" | "failed";
  error?: string;
  owner?: string;
};

type SaleSession = { token: string; organizationId: string; userId: string };

const salesEndpoint = (apiBase = getApiBase()) => new URL(`${apiBase}/api/sales`, window.location.href).href;
const ownerKey = (session: SaleSession, endpoint: string) =>
  JSON.stringify([endpoint, session.organizationId, session.userId]);

export type OfflineSale = { id: string; invoiceNumber: null; _offline: true };

function newRef(): string {
  const c = globalThis.crypto;
  if (c && "randomUUID" in c) return c.randomUUID();
  return `r-${Date.now()}-${Math.floor(Math.random() * 1e9)}`; // fallback navegadores viejos
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "clientRef" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const req = fn(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(req.result as T);
      transaction.onabort = () => reject(transaction.error ?? req.error);
    });
  } finally {
    db.close();
  }
}

const allItems = () => withStore<OutboxItem[]>("readonly", (s) => s.getAll());
const putItem = (it: OutboxItem) => withStore("readwrite", (s) => s.put(it));
const delItem = (ref: string) => withStore("readwrite", (s) => s.delete(ref));

function emit() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OUTBOX_EVENT));
}

async function postSale(endpoint: string, body: SaleBody, token: string): Promise<{ status: number; data: unknown }> {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${token}` };
  const res = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body) });
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* sin cuerpo */
  }
  return { status: res.status, data };
}

function errMsg(data: unknown, status: number): string {
  const m = (data as { error?: string } | null)?.error;
  return m || `Error ${status}`;
}

/**
 * Crea una venta resiliente: intenta enviarla; si no hay red, la encola y devuelve un comprobante
 * provisional. Un error de negocio del servidor (400) NO se encola: se propaga para mostrarlo.
 */
export async function submitSale<T>(
  body: SaleBody,
  session: SaleSession
): Promise<{ offline: false; sale: T } | { offline: true; sale: OfflineSale }> {
  const apiBase = getApiBase();
  if (getSessionToken(apiBase) !== session.token) throw new Error("La sesión cambió. Inicia sesión antes de registrar una venta.");
  const clientRef = body.clientRef ?? newRef();
  const withRef = { ...body, clientRef };
  const endpoint = salesEndpoint(apiBase);
  let result: Awaited<ReturnType<typeof postSale>>;
  try {
    result = await postSale(endpoint, withRef, session.token);
  } catch (e) {
    if (!isOfflineError(e)) throw e;
    if (withRef.adminPassword) throw new Error("Sin conexión: el precio autorizado por el administrador necesita internet. Quite el precio especial o espere la conexión.");
    await putItem({ clientRef, body: withRef, createdAt: Date.now(), status: "pending", owner: ownerKey(session, endpoint) });
    emit();
    return { offline: true, sale: { id: `offline:${clientRef}`, invoiceNumber: null, _offline: true } };
  }
  if (result.status >= 200 && result.status < 300) return { offline: false, sale: result.data as T };
  const code = (result.data as { code?: string } | null)?.code;
  throw new ApiError(errMsg(result.data, result.status), result.status, code);
}

export async function outboxStatus(session: SaleSession) {
  const owner = ownerKey(session, salesEndpoint());
  const items = await allItems();
  return {
    pending: items.filter((item) => item.owner === owner && item.status === "pending").length,
    failed: items.filter((item) => item.owner === owner && item.status === "failed").length,
    unassigned: items.filter((item) => !item.owner).length,
  };
}

/** Reenvía las ventas pendientes. Se detiene si vuelve a fallar la red; marca las rechazadas por negocio. */
export async function drainOutbox(session: SaleSession): Promise<void> {
  const endpoint = salesEndpoint();
  const owner = ownerKey(session, endpoint);
  const pending = (await allItems()).filter((item) => item.status === "pending" && item.owner === owner);
  let changed = false;
  try {
    for (const item of pending) {
      if (getSessionToken() !== session.token || endpoint !== salesEndpoint()) break;
      let result: Awaited<ReturnType<typeof postSale>>;
      try {
        result = await postSale(endpoint, item.body, session.token);
      } catch (error) {
        if (isOfflineError(error)) break;
        throw error;
      }
      const action = classifyDrainStatus(result.status, result.data);
      if (action === "retry") break;
      if (action === "sent") await delItem(item.clientRef);
      else await putItem({ ...item, status: "failed", error: errMsg(result.data, result.status) });
      changed = true;
    }
  } finally {
    if (changed) emit();
  }
}

/** Arranca el reenvío automático: al cargar, al volver la conexión y cada 30 s. Devuelve un limpiador. */
export function startOfflineSync(session: SaleSession): () => void {
  const run = () => {
    if (navigator.onLine) void drainOutbox(session).catch(() => {});
  };
  window.addEventListener("online", run);
  const id = window.setInterval(run, 30000);
  run();
  return () => {
    window.removeEventListener("online", run);
    window.clearInterval(id);
  };
}
