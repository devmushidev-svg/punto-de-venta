import { ArrowLeft, Eraser, FileText, PackagePlus, Plus, Save, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CustomerModal } from "../components/CustomerModal";
import { NewProductModal } from "../components/NewProductModal";
import { Button, Field, Input, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { resolveProductUnitPrice } from "../lib/volumePrice";
import type { Customer, Product } from "../types";
import { getDesktop } from "../lib/desktop";
import { defaultSaleCustomer } from "../lib/defaultCustomer";

type Line = {
  productId: string;
  product: Product;
  qty: number;
  unitPrice: number;
  discountPercent: number;
};

type QuoteApiLine = {
  productId: string;
  qty: number;
  unitPrice: number;
  discountPercent?: number;
  product: Product;
};

type QuoteApi = {
  id: string;
  status: string;
  customerId: string | null;
  priceTier?: number;
  notes: string | null;
  validUntil: string | null;
  serviceLabel: string | null;
  quoteNumber?: string | null;
  lines: QuoteApiLine[];
};

function escapeKitchenHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
}

function printKitchenOrder(opts: { docLabel: string; serviceLabel: string; lines: { name: string; qty: number }[] }) {
  const rowsHtml = opts.lines
    .map(
      (l) =>
        `<tr><td>${escapeKitchenHtml(l.name)}</td><td style="text-align:right">${escapeKitchenHtml(String(l.qty))}</td></tr>`
    )
    .join("");
  const refBlock = opts.serviceLabel.trim()
    ? `<p><strong>Mesa / ref.:</strong> ${escapeKitchenHtml(opts.serviceLabel.trim())}</p>`
    : "";
  const body = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Orden</title>
<style>body{font-family:system-ui,sans-serif;padding:12px} table{border-collapse:collapse;width:100%} td,th{border:1px solid #ccc;padding:6px}</style></head>
<body><h2>Orden cocina / preparación</h2><p>${escapeKitchenHtml(opts.docLabel)}</p>${refBlock}<table><thead><tr><th>Producto</th><th>Cant.</th></tr></thead><tbody>${rowsHtml}</tbody></table>`;
  const desktop = getDesktop();
  if (desktop) {
    void desktop.printHtml(`${body}</body></html>`, "ticket").then((r) => !r.ok && openKitchenWindow());
    return;
  }
  openKitchenWindow();

  function openKitchenWindow() {
    const html = `${body}<script>window.onload=function(){window.print()}</script></body></html>`;
    const w = window.open("", "_blank");
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  }
}

export function NewQuotePage({
  backTo,
  titleNew,
  titleEdit,
}: {
  backTo: string;
  titleNew: string;
  titleEdit?: string;
}) {
  const { quoteId } = useParams<{ quoteId?: string }>();
  const isEdit = Boolean(quoteId);
  const title = isEdit ? titleEdit ?? titleNew : titleNew;
  const isPreSale = titleNew.toLowerCase().includes("preventa");

  const { token, organization, user } = useAuth();
  const canEditProducts = hasPermission(user, PERMISSION_KEYS.PRODUCTS_EDIT);
  const sym = organization?.currencySymbol ?? "L";
  const navigate = useNavigate();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [newProductOpen, setNewProductOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<Product[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [lines, setLines] = useState<Line[]>([]);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [priceTier, setPriceTier] = useState(1);
  const [notes, setNotes] = useState("");
  const [serviceLabel, setServiceLabel] = useState("");
  const [validUntil, setValidUntil] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const [editLoading, setEditLoading] = useState(isEdit);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!token) return;
    apiFetch<Customer[]>("/api/customers", { token }).then((c) => {
      setCustomers(c);
      if (!isEdit) {
        // Sin «Consumidor final» registrado queda sin cliente, no el primero de la lista.
        const def = defaultSaleCustomer(c);
        if (def) setCustomerId(def.id);
        else setCustomerId("");
      }
    });
  }, [token, isEdit]);

  useEffect(() => {
    if (!token || !quoteId) {
      setEditLoading(false);
      return;
    }
    let cancelled = false;
    setLoadErr("");
    setEditLoading(true);
    apiFetch<QuoteApi>(`/api/quotes/${quoteId}`, { token })
      .then((q) => {
        if (cancelled) return;
        if (q.status === "CONVERTIDA") {
          setLoadErr("Esta cotización ya fue convertida.");
          setEditLoading(false);
          return;
        }
        setCustomerId(q.customerId ?? "");
        setPriceTier(q.priceTier && q.priceTier >= 1 && q.priceTier <= 4 ? q.priceTier : 1);
        setNotes(q.notes ?? "");
        setServiceLabel(q.serviceLabel ?? "");
        if (q.validUntil) {
          const d = new Date(q.validUntil);
          setValidUntil(d.toISOString().slice(0, 10));
        } else setValidUntil("");
        setLines(
          q.lines.map((l) => ({
            productId: l.productId,
            product: l.product,
            qty: l.qty,
            unitPrice: l.unitPrice,
            discountPercent: Number(l.discountPercent ?? 0) || 0,
          }))
        );
        setEditLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadErr("No se pudo cargar la cotización.");
          setEditLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, quoteId]);

  const runSearch = useCallback(async () => {
    if (!token || !search.trim()) {
      setHits([]);
      setHitIdx(0);
      return;
    }
    const data = await apiFetch<Product[]>(
      `/api/products?q=${encodeURIComponent(search.trim())}&forPos=1&limit=40`,
      { token }
    );
    setHits(data.slice(0, 8));
    setHitIdx(0);
  }, [token, search]);

  useEffect(() => {
    const t = setTimeout(runSearch, 160);
    return () => clearTimeout(t);
  }, [runSearch]);

  function addProduct(p: Product) {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === p.id);
      if (i >= 0) {
        const next = [...prev];
        const newQty = next[i].qty + 1;
        next[i] = {
          ...next[i],
          qty: newQty,
          unitPrice: resolveProductUnitPrice(p, newQty, priceTier),
        };
        return next;
      }
      return [
        ...prev,
        {
          productId: p.id,
          product: p,
          qty: 1,
          unitPrice: resolveProductUnitPrice(p, 1, priceTier),
          discountPercent: 0,
        },
      ];
    });
    setSearch("");
    setHits([]);
    setHitIdx(0);
    window.setTimeout(() => searchInputRef.current?.focus({ preventScroll: true }), 20);
  }

  function changePriceTier(nextTier: number) {
    setPriceTier(nextTier);
    setLines((prev) =>
      prev.map((l) => ({
        ...l,
        unitPrice: resolveProductUnitPrice(l.product, l.qty, nextTier),
      }))
    );
  }

  function updateLine(i: number, patch: Partial<Line>) {
    setLines((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], ...patch };
      return next;
    });
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  const totals = useMemo(() => {
    let sub = 0;
    let tax = 0;
    for (const l of lines) {
      const disc = Math.min(100, Math.max(0, Number(l.discountPercent) || 0));
      const gross = l.unitPrice * l.qty * (1 - disc / 100);
      const t = l.product.taxPercent > 0 ? gross * (l.product.taxPercent / (100 + l.product.taxPercent)) : 0;
      sub += gross - t;
      tax += t;
    }
    return { subtotal: sub, tax, total: sub + tax };
  }, [lines]);

  async function submit(downloadPdf = false) {
    if (!token || lines.length === 0) return;
    setErr("");
    setBusy(true);
    try {
      const body = {
        customerId: customerId || null,
        priceTier,
        notes: notes || undefined,
        validUntil: validUntil || null,
        serviceLabel: serviceLabel.trim() || null,
        lines: lines.map((l) => ({
          productId: l.productId,
          qty: l.qty,
          unitPrice: l.unitPrice,
          discountPercent: Math.min(100, Math.max(0, Number(l.discountPercent) || 0)),
        })),
      };
      let saved: QuoteApi;
      if (isEdit && quoteId) {
        saved = await apiFetch<QuoteApi>(`/api/quotes/${quoteId}`, {
          method: "PATCH",
          body: JSON.stringify(body),
          token,
        });
      } else {
        saved = await apiFetch<QuoteApi>("/api/quotes", {
          method: "POST",
          body: JSON.stringify(body),
          token,
        });
      }
      const savedNum = saved.quoteNumber ?? undefined;
      if (downloadPdf && saved.id) {
        try {
          const blob = await apiDownload(`/api/quotes/${saved.id}/pdf`, token);
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `cotizacion-${(savedNum ?? saved.id.slice(0, 8)).replace(/[^\w.-]+/g, "_")}.pdf`;
          a.click();
          URL.revokeObjectURL(url);
        } catch {
          /* ignore */
        }
      }
      try {
        const inv = await apiFetch<{ invoice: { kitchen?: { kitchenPrintEnabled?: boolean } } }>("/api/settings", {
          token,
        });
        if (inv.invoice?.kitchen?.kitchenPrintEnabled) {
          const kLines = lines
            .filter((l) => l.product.printOnKitchenOrder !== false)
            .map((l) => ({ name: l.product.name, qty: l.qty }));
          if (kLines.length) {
            printKitchenOrder({
              docLabel: savedNum ? `Documento ${savedNum}` : "PreVenta / cotización",
              serviceLabel,
              lines: kLines,
            });
          }
        }
      } catch {
        /* ignore */
      }
      navigate(backTo);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 pf-safe-page">
      {/* Encabezado limpio */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">{title}</h1>
          <p className="mt-0.5 text-xs font-medium text-pf-text-tertiary">
            No descuenta inventario hasta convertir a venta.
          </p>
        </div>
        <Link
          to={backTo}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-pf-border-strong bg-pf-surface-elevated px-3.5 text-sm font-semibold text-pf-text shadow-[var(--pf-shadow-xs)] transition hover:bg-pf-surface"
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={2} aria-hidden />
          Volver
        </Link>
      </div>

      {loadErr ? (
        <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-4 py-2.5 text-sm font-semibold text-pf-danger">
          {loadErr}
        </p>
      ) : null}
      {editLoading ? (
        <p className="rounded-xl border border-pf-border bg-pf-surface-elevated px-4 py-3 text-center text-sm font-medium text-pf-muted">
          Cargando documento…
        </p>
      ) : null}

      {/* Espacio de 2 columnas alineado con /venta */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_360px] xl:grid-cols-[minmax(0,1fr)_395px]">
        {/* COLUMNA IZQUIERDA: Buscador + Artículos */}
        <section className="flex min-w-0 flex-col rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)] lg:min-h-[530px]">
          <div className="border-b border-pf-border p-3.5 sm:p-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-pf-text-tertiary"
                  strokeWidth={2}
                  aria-hidden
                />
                <Input
                  ref={searchInputRef}
                  autoFocus
                  value={search}
                  onBlur={() => window.setTimeout(() => setHits([]), 140)}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (hits.length === 0) return;
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      setHitIdx((i) => Math.min(i + 1, hits.length - 1));
                    } else if (e.key === "ArrowUp") {
                      e.preventDefault();
                      setHitIdx((i) => Math.max(i - 1, 0));
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      setHits([]);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      const chosen = hits[hitIdx];
                      if (chosen) addProduct(chosen);
                    }
                  }}
                  placeholder="Buscar producto por nombre o SKU…"
                  className="min-h-[46px] pl-10 pr-3.5 text-sm font-medium sm:text-[15px]"
                  aria-label="Buscar producto para agregar"
                />
                {hits.length > 0 ? (
                  <div
                    role="listbox"
                    aria-label="Productos sugeridos"
                    className="absolute left-0 right-0 top-[calc(100%+0.45rem)] z-40 overflow-hidden rounded-xl border border-pf-border-strong bg-pf-surface-elevated shadow-[var(--pf-shadow-lg)]"
                  >
                    {hits.map((p, idx) => {
                      const active = idx === hitIdx;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => addProduct(p)}
                          className={`flex w-full items-center justify-between gap-3 border-b border-pf-border-soft px-3.5 py-2.5 text-left transition-colors last:border-b-0 ${
                            active
                              ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]"
                              : "hover:bg-pf-surface"
                          }`}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold text-pf-text">{p.name}</span>
                            <span className="block truncate font-mono text-xs text-pf-text-tertiary">
                              {p.sku} · Exist. {p.stock}
                            </span>
                          </span>
                          <span className="shrink-0 text-sm font-bold tabular-nums text-pf-text">
                            {formatMoney(sym, resolveProductUnitPrice(p, 1, priceTier))}
                          </span>
                        </button>
                      );
                    })}
                    <div className="border-t border-pf-border bg-pf-surface-soft px-3.5 py-1.5 text-xs font-medium text-pf-text-tertiary">
                      ↓ ↑ mover · Enter agregar · Esc cerrar
                    </div>
                  </div>
                ) : null}
              </div>
              {canEditProducts ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="min-h-[46px] shrink-0 text-xs"
                  onClick={() => setNewProductOpen(true)}
                >
                  <PackagePlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  Nuevo producto
                </Button>
              ) : null}
            </div>
          </div>

          {lines.length === 0 ? (
            <div className="flex flex-1 min-h-[280px] flex-col items-center justify-center px-6 py-14 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-pf-border bg-pf-surface-soft text-pf-primary-hover">
                <FileText className="h-6 w-6" strokeWidth={1.8} aria-hidden />
              </div>
              <p className="text-base font-bold text-pf-text">
                {isPreSale ? "Listo para armar la PreVenta" : "Listo para cotizar"}
              </p>
              <p className="mt-1 max-w-sm text-sm text-pf-text-tertiary">
                Busque un producto arriba por nombre o SKU y presione Enter para agregarlo.
              </p>
            </div>
          ) : (
            <>
              <div className="flex-1 overflow-x-auto">
                <table className="w-full min-w-[500px] text-sm">
                  <thead>
                    <tr className="border-b border-pf-border bg-pf-surface-soft text-left text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
                      <th className="px-4 py-3">Producto</th>
                      <th className="w-24 px-3 py-3 text-right">Cant.</th>
                      <th className="w-28 px-3 py-3 text-right">Precio</th>
                      <th className="w-20 px-2 py-3 text-right">%Desc.</th>
                      <th className="w-28 px-4 py-3 text-right">Total</th>
                      <th className="w-10 px-2 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-pf-border-soft">
                    {lines.map((l, i) => {
                      const disc = Math.min(100, Math.max(0, Number(l.discountPercent) || 0));
                      const lineTotal = l.unitPrice * l.qty * (1 - disc / 100);
                      return (
                      <tr key={l.productId} className="transition-colors hover:bg-pf-surface-soft">
                        <td className="px-4 py-3">
                          <span className="block font-semibold text-pf-text">{l.product.name}</span>
                          <span className="mt-0.5 block font-mono text-xs text-pf-text-tertiary">
                            {l.product.sku} · {l.product.taxPercent > 0 ? `ISV ${l.product.taxPercent}%` : "Exento"}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <Input
                            type="number"
                            step="any"
                            className="!min-h-10 w-20 px-2.5 py-1.5 text-right text-sm font-semibold tabular-nums"
                            value={l.qty}
                            onChange={(e) => {
                              const qty = Math.max(0.0001, Number(e.target.value) || 0);
                              updateLine(i, {
                                qty,
                                unitPrice: resolveProductUnitPrice(l.product, qty, priceTier),
                              });
                            }}
                          />
                        </td>
                        <td className="px-3 py-3 text-right">
                          <Input
                            type="number"
                            step="any"
                            className="!min-h-10 w-24 px-2 py-1.5 text-right text-sm tabular-nums"
                            value={l.unitPrice}
                            onChange={(e) => updateLine(i, { unitPrice: Number(e.target.value) || 0 })}
                          />
                        </td>
                        <td className="px-2 py-3 text-right">
                          <Input
                            type="number"
                            step="any"
                            min={0}
                            max={100}
                            className="!min-h-10 w-16 px-2 py-1.5 text-right text-sm tabular-nums"
                            value={l.discountPercent}
                            onChange={(e) =>
                              updateLine(i, { discountPercent: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })
                            }
                          />
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums text-pf-text">
                          {formatMoney(sym, lineTotal)}
                        </td>
                        <td className="px-2 py-3 text-right">
                          <button
                            type="button"
                            aria-label={`Quitar ${l.product.name}`}
                            title={`Quitar ${l.product.name}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-text-tertiary transition hover:bg-pf-danger-soft hover:text-pf-danger"
                            onClick={() => removeLine(i)}
                          >
                            <X className="h-4 w-4" strokeWidth={2.2} aria-hidden />
                          </button>
                        </td>
                      </tr>
                    );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-pf-border bg-pf-surface-soft/70 px-4 py-2.5 text-xs font-medium text-pf-text-tertiary">
                <span>
                  {lines.length} {lines.length === 1 ? "producto" : "productos"} ·{" "}
                  {lines.reduce((acc, r) => acc + r.qty, 0)} unidades
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmClearOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold text-pf-text-secondary transition hover:bg-pf-danger-soft hover:text-pf-danger"
                >
                  <Eraser className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  Vaciar
                </button>
                <ConfirmDialog
                  open={confirmClearOpen}
                  title="¿Vaciar la cotización?"
                  confirmLabel="Vaciar"
                  onConfirm={() => setLines([])}
                  onClose={() => setConfirmClearOpen(false)}
                >
                  Se quitarán {lines.length} {lines.length === 1 ? "producto" : "productos"}. No se puede deshacer.
                </ConfirmDialog>
              </div>
            </>
          )}
        </section>

        {/* COLUMNA DERECHA: Datos y resumen estilo recibo */}
        <aside className="flex min-w-0 flex-col gap-4 rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)] sm:p-5 lg:sticky lg:top-[4.5rem]">
          <div className="space-y-3">
            <Field
              label="Cliente"
              htmlFor="quote-customer-select"
              compact
              labelAction={
                <button
                  type="button"
                  onClick={() => setNewCustomerOpen(true)}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                  Nuevo cliente
                </button>
              }
            >
              <Select
                id="quote-customer-select"
                value={customerId}
                onChange={(e) => {
                  const id = e.target.value;
                  if (id === "__ADD_NEW__") {
                    setNewCustomerOpen(true);
                    return;
                  }
                  setCustomerId(id);
                  const cust = customers.find((c) => c.id === id);
                  if (cust?.defaultPriceTier && cust.defaultPriceTier >= 1 && cust.defaultPriceTier <= 4) {
                    changePriceTier(cust.defaultPriceTier);
                  }
                }}
                className="!min-h-10 text-sm font-medium"
              >
                <option value="">Consumidor final / sin cliente</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
                <option value="__ADD_NEW__">＋ Añadir nuevo cliente…</option>
              </Select>
            </Field>

            <Field label="Lista de precios" compact>
              <Select
                value={String(priceTier)}
                onChange={(e) => changePriceTier(Number(e.target.value) || 1)}
                className="!min-h-10 text-sm font-medium"
              >
                <option value="1">Precio 1 (Estándar)</option>
                <option value="2">Precio 2</option>
                <option value="3">Precio 3</option>
                <option value="4">Precio 4</option>
              </Select>
            </Field>

            <Field label="Válida hasta (opcional)" compact>
              <Input
                type="date"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
                className="!min-h-10 text-sm"
              />
            </Field>

            <Field label="Mesa / equipo / referencia" compact>
              <Input
                value={serviceLabel}
                onChange={(e) => setServiceLabel(e.target.value)}
                placeholder="Ej. Mesa 4, Para llevar…"
                className="!min-h-10 text-sm"
              />
            </Field>

            <Field label="Notas (opcional)" compact>
              <Input
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Condiciones u observaciones"
                className="!min-h-10 text-sm"
              />
            </Field>
          </div>

          <div className="border-t border-pf-border pt-4">
            <dl className="space-y-1.5 text-sm">
              <div className="flex items-center justify-between gap-2 text-pf-text-tertiary">
                <dt>Subtotal</dt>
                <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.subtotal)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2 text-pf-text-tertiary">
                <dt>ISV incluido</dt>
                <dd className="font-medium tabular-nums text-pf-text-secondary">{formatMoney(sym, totals.tax)}</dd>
              </div>
            </dl>
            <div className="mt-3 flex items-baseline justify-between gap-3 border-t border-dashed border-pf-border-strong pt-3">
              <span className="text-base font-bold text-pf-text">Total</span>
              <span className="text-3xl font-bold tabular-nums tracking-tight text-pf-text">
                {formatMoney(sym, totals.total)}
              </span>
            </div>
          </div>

          {err ? (
            <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-3.5 py-2.5 text-xs font-semibold text-pf-danger">
              {err}
            </p>
          ) : null}

          <div className="space-y-2">
            <Button
              type="button"
              className="min-h-[52px] w-full text-base font-bold"
              onClick={() => void submit(false)}
              disabled={busy || lines.length === 0 || Boolean(loadErr) || editLoading}
            >
              <Save className="h-5 w-5 shrink-0" strokeWidth={2} aria-hidden />
              {busy ? "Guardando…" : isEdit ? "Guardar cambios" : isPreSale ? "Guardar PreVenta" : "Guardar cotización"}
            </Button>
            {!isPreSale ? (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 w-full text-sm font-semibold"
                onClick={() => void submit(true)}
                disabled={busy || lines.length === 0 || Boolean(loadErr) || editLoading}
              >
                <FileText className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Guardar y descargar PDF
              </Button>
            ) : null}
          </div>
        </aside>
      </div>

      <CustomerModal
        open={newCustomerOpen}
        onClose={() => setNewCustomerOpen(false)}
        onSaved={(created) => {
          setCustomers((prev) =>
            [...prev.filter((c) => c.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name))
          );
          setCustomerId(created.id);
          if (created.defaultPriceTier && created.defaultPriceTier >= 1 && created.defaultPriceTier <= 4) {
            changePriceTier(created.defaultPriceTier);
          }
        }}
      />

      <NewProductModal
        open={newProductOpen}
        onClose={() => setNewProductOpen(false)}
        initialValues={search.trim() ? { name: search.trim() } : undefined}
        onSaved={(created) => addProduct(created)}
      />
    </div>
  );
}
