import { ArrowLeftRight, Ban, ClipboardCheck, Download, MapPin, PackageCheck, Plus, Printer, RefreshCw, Search, Send, Trash2, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import type { Product, StockLocation, StockTransferRow } from "../types";

type DraftLine = { productId: string; product: Product; qty: number };

function statusLabel(s: string): string {
  switch (s) {
    case "BORRADOR":
      return "Borrador";
    case "ENVIADA":
      return "En tránsito";
    case "RECIBIDA":
      return "Recibida";
    case "ANULADA":
      return "Anulada";
    default:
      return s;
  }
}

export function StockTransfersPage() {
  const { token, user } = useAuth();
  const admin = user?.role === "admin";
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [transfers, setTransfers] = useState<StockTransferRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [fromId, setFromId] = useState("");
  const [toId, setToId] = useState("");
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<Product[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [newLocCode, setNewLocCode] = useState("");
  const [newLocName, setNewLocName] = useState("");
  const [locBusy, setLocBusy] = useState(false);
  const [locModalOpen, setLocModalOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);

  const loadLocations = useCallback(async () => {
    if (!token) return;
    const list = await apiFetch<StockLocation[]>("/api/stock-locations", { token });
    const active = list.filter((l) => l.active);
    setLocations(active);
    setFromId((prev) => {
      if (prev) return prev;
      const a = active.find((l) => l.code === "PRIN") ?? active[0];
      return a?.id ?? "";
    });
    setToId((prev) => {
      if (prev) return prev;
      const a = active.find((l) => l.code === "PRIN") ?? active[0];
      const b = active.find((l) => l.id !== a?.id) ?? a;
      return b?.id ?? "";
    });
  }, [token]);

  const loadTransfers = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const list = await apiFetch<StockTransferRow[]>("/api/stock-transfers", { token });
      setTransfers(list);
    } catch {
      setTransfers([]);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadLocations();
  }, [loadLocations]);

  useEffect(() => {
    void loadTransfers();
  }, [loadTransfers]);

  const runSearch = useCallback(async () => {
    if (!token || !search.trim()) {
      setHits([]);
      return;
    }
    const data = await apiFetch<Product[]>(`/api/products?q=${encodeURIComponent(search.trim())}`, { token });
    setHits(
      data.filter((p) => p.active && p.productType !== "KIT" && p.productType !== "SERVICIO").slice(0, 12)
    );
    setHitIdx(0);
  }, [token, search]);

  useEffect(() => {
    const t = setTimeout(runSearch, 200);
    return () => clearTimeout(t);
  }, [runSearch]);

  function addProduct(p: Product) {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === p.id);
      if (i >= 0) {
        const next = [...prev];
        next[i] = { ...next[i], qty: next[i].qty + 1 };
        return next;
      }
      return [...prev, { productId: p.id, product: p, qty: 1 }];
    });
    setSearch("");
    setHits([]);
  }

  function updateQty(i: number, qty: number) {
    setLines((prev) => {
      const next = [...prev];
      next[i] = { ...next[i], qty: Math.max(0.0001, qty) };
      return next;
    });
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  async function submitDraft() {
    if (!token || lines.length === 0 || !fromId || !toId) return;
    if (fromId === toId) {
      setErr("Elija origen y destino distintos.");
      return;
    }
    setErr("");
    setBusy(true);
    try {
      await apiFetch("/api/stock-transfers", {
        method: "POST",
        body: JSON.stringify({
          fromLocationId: fromId,
          toLocationId: toId,
          notes: notes.trim() || undefined,
          lines: lines.map((l) => ({ productId: l.productId, qty: l.qty })),
        }),
        token,
      });
      setLines([]);
      setNotes("");
      await loadTransfers();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function sendTransfer(id: string) {
    if (!token) return;
    setErr("");
    try {
      await apiFetch(`/api/stock-transfers/${id}/send`, { method: "POST", body: "{}", token });
      await loadTransfers();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
  }

  async function receiveTransfer(id: string) {
    if (!token) return;
    setErr("");
    try {
      await apiFetch(`/api/stock-transfers/${id}/receive`, { method: "POST", body: "{}", token });
      await loadTransfers();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
  }

  async function cancelTransfer(id: string) {
    if (!token) return;
    setErr("");
    try {
      await apiFetch(`/api/stock-transfers/${id}/cancel`, { method: "POST", body: "{}", token });
      await loadTransfers();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
  }

  async function printTransferHtml(id: string) {
    if (!token) return;
    setErr("");
    try {
      const blob = await apiDownload(`/api/stock-transfers/${id}/print.html?print=1`, token);
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al imprimir");
    }
  }

  async function exportTransferFile(id: string, transferNumber: string | null) {
    if (!token) return;
    setErr("");
    try {
      const blob = await apiDownload(`/api/stock-transfers/${id}/export-file`, token);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `traslado-${transferNumber ?? id.slice(0, 8)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al exportar");
    }
  }

  async function importTransferFile(file: File | null) {
    if (!token || !file) return;
    setErr("");
    setBusy(true);
    try {
      const body = JSON.parse(await file.text()) as unknown;
      await apiFetch("/api/stock-transfers/import-file", {
        method: "POST",
        body: JSON.stringify(body),
        token,
      });
      await loadTransfers();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al importar");
    } finally {
      setBusy(false);
    }
  }

  async function addStockLocation() {
    if (!token || !admin) return;
    const code = newLocCode.trim().toUpperCase();
    if (!code || !newLocName.trim()) {
      setErr("Código y nombre de ubicación requeridos.");
      return;
    }
    setLocBusy(true);
    setErr("");
    try {
      await apiFetch("/api/stock-locations", {
        method: "POST",
        body: JSON.stringify({ code, name: newLocName.trim() }),
        token,
      });
      setNewLocCode("");
      setNewLocName("");
      setLocModalOpen(false);
      await loadLocations();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setLocBusy(false);
    }
  }

  const locOptions = locations;

  if (!hasPermission(user, PERMISSION_KEYS.INVENTORY_TRANSFERS)) {
    return <Navigate to="/" replace />;
  }

  const inTransit = transfers.filter((t) => t.status === "ENVIADA");
  const drafts = transfers.filter((t) => t.status === "BORRADOR");

  return (
    <div className="mx-auto max-w-[82rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Traslados de inventario</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Mueva mercancía entre sucursales o bodegas con control de envíos en tránsito y recepción.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={importInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            disabled={busy}
            onChange={(e) => {
              void importTransferFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            disabled={busy}
            onClick={() => importInputRef.current?.click()}
            title="Importar borrador de traslado desde un archivo JSON"
          >
            <Upload className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Importar JSON
          </Button>
          {admin ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0"
              onClick={() => {
                setErr("");
                setLocModalOpen(true);
              }}
            >
              <MapPin className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Nueva ubicación
            </Button>
          ) : null}
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            onClick={() => void loadTransfers()}
            title="Recargar traslados"
            aria-label="Recargar traslados"
          >
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          </Button>
        </div>
      </div>

      {/* Lo que importa vigilar: mercancia que salio y todavia no llego. */}
      <section className="grid gap-3 sm:grid-cols-3">
        <Card className={`rounded-2xl p-5 ${inTransit.length > 0 ? "border-pf-warning-soft bg-pf-warning-soft/25" : ""}`}>
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">En tránsito</p>
          <p
            className={`mt-2 text-3xl font-bold tabular-nums tracking-tight ${
              inTransit.length > 0 ? "text-pf-warning" : "text-pf-text"
            }`}
          >
            {inTransit.length}
          </p>
          <p className="mt-1 text-xs text-pf-muted">
            {inTransit.length === 0
              ? "Nada viajando entre ubicaciones"
              : "Enviados sin recibir; stock temporalmente retenido"}
          </p>
        </Card>
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Borradores</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">{drafts.length}</p>
          <p className="mt-1 text-xs text-pf-muted">
            {drafts.length === 0 ? "Ninguno pendiente de enviar" : "Preparados, aún sin enviar"}
          </p>
        </Card>
        <Card className="rounded-2xl p-5">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-pf-text-tertiary">Ubicaciones activas</p>
          <p className="mt-2 text-3xl font-bold tabular-nums tracking-tight text-pf-text">{locations.length}</p>
          <p className="mt-1 text-xs text-pf-muted">
            {locations.map((l) => l.code).join(" · ") || "Sin ubicaciones"}
          </p>
        </Card>
      </section>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_400px]">
        <Card className="overflow-hidden rounded-2xl p-0">
          <div className="flex items-center justify-between border-b border-pf-border bg-pf-surface/50 px-5 py-3.5">
            <h2 className="text-sm font-semibold text-pf-text">Historial de traslados</h2>
            <span className="text-xs text-pf-muted">{transfers.length} registros</span>
          </div>
          {loading ? (
            <p className="p-8 text-center text-sm text-pf-muted">Cargando…</p>
          ) : transfers.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <p className="text-sm font-medium text-pf-text">Todavía no hay traslados</p>
              <p className="mt-1 text-sm text-pf-text-tertiary">
                Cree un borrador a la derecha para mover mercancía entre ubicaciones sin perderle el rastro.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <caption className="sr-only">Traslados de inventario entre ubicaciones</caption>
                <thead>
                  <tr className="border-b border-pf-border text-left text-[11px] font-semibold text-pf-muted">
                    <th scope="col" className="px-4 py-2.5 font-semibold">Número</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Estado</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">De → a</th>
                    <th scope="col" className="px-4 py-2.5 font-semibold">Contiene</th>
                    <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                      <span className="sr-only">Acciones</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {transfers.map((t) => {
                    const names = (t.lines ?? []).map((l) => l.product?.name).filter(Boolean);
                    const content =
                      names.length === 0
                        ? "Sin productos"
                        : names.length > 2
                          ? `${names.slice(0, 2).join(", ")} y ${names.length - 2} más`
                          : names.join(", ");
                    return (
                      <tr key={t.id} className="border-b border-pf-border last:border-0 hover:bg-pf-surface">
                        <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-pf-text-tertiary">
                          {t.transferNumber ?? "—"}
                          <span className="mt-0.5 block font-sans text-xs text-pf-muted">{t.user.displayName}</span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3">
                          <span
                            className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                              t.status === "RECIBIDA"
                                ? "bg-pf-success-soft text-pf-success"
                                : t.status === "ENVIADA"
                                  ? "bg-pf-warning-soft text-pf-warning"
                                  : "bg-pf-surface-muted text-pf-text-tertiary"
                            }`}
                          >
                            {statusLabel(t.status)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-3 font-medium text-pf-text">
                          {t.fromLocation.code} → {t.toLocation.code}
                        </td>
                        <td className="min-w-[160px] max-w-[260px] truncate px-4 py-3 text-pf-text-tertiary" title={content}>
                          {content}
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap justify-end gap-1.5">
                            <Button
                              type="button"
                              variant="ghost"
                              className="min-h-8 py-1 text-xs"
                              title="Vista para impresión"
                              onClick={() => void printTransferHtml(t.id)}
                            >
                              <Printer className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              Imprimir
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              className="min-h-8 py-1 text-xs"
                              title="Descargar JSON para otra tienda"
                              onClick={() => void exportTransferFile(t.id, t.transferNumber)}
                            >
                              <Download className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              JSON
                            </Button>
                            {t.status === "BORRADOR" ? (
                              <>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  className="min-h-8 py-1 text-xs"
                                  onClick={() => void sendTransfer(t.id)}
                                >
                                  <Send className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                  Enviar
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  className="min-h-8 py-1 text-xs !text-pf-danger"
                                  onClick={() => void cancelTransfer(t.id)}
                                >
                                  <Ban className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                  Anular
                                </Button>
                              </>
                            ) : null}
                            {t.status === "ENVIADA" ? (
                              <>
                                <Button
                                  type="button"
                                  className="min-h-8 py-1 text-xs"
                                  onClick={() => void receiveTransfer(t.id)}
                                >
                                  <PackageCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                  Recibir
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  className="min-h-8 py-1 text-xs !text-pf-danger"
                                  onClick={() => void cancelTransfer(t.id)}
                                >
                                  <Ban className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                  Anular
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="h-fit space-y-4 rounded-2xl p-5 lg:sticky lg:top-[7rem]">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-4 w-4 shrink-0 text-pf-primary-hover" strokeWidth={2} aria-hidden />
            <h2 className="text-base font-semibold text-pf-text">Nuevo traslado</h2>
          </div>
          <p className="text-xs text-pf-text-tertiary">
            Al enviarlo, el stock sale del origen y queda en tránsito hasta que se reciba en el destino.
          </p>
          <div className="grid gap-3">
            <Field label="Desde" compact>
              <Select
                value={fromId}
                onChange={(e) => {
                  if (e.target.value === "__ADD_NEW__") {
                    setLocModalOpen(true);
                    return;
                  }
                  setFromId(e.target.value);
                }}
              >
                {locOptions.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
                {admin ? <option value="__ADD_NEW__">＋ Añadir nueva ubicación…</option> : null}
              </Select>
            </Field>
            <Field
              label="Hacia"
              htmlFor="transfer-to-location"
              compact
              labelAction={
                admin ? (
                  <button
                    type="button"
                    onClick={() => setLocModalOpen(true)}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                  >
                    <Plus className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                    Nueva
                  </button>
                ) : undefined
              }
            >
              <Select
                id="transfer-to-location"
                value={toId}
                onChange={(e) => {
                  if (e.target.value === "__ADD_NEW__") {
                    setLocModalOpen(true);
                    return;
                  }
                  setToId(e.target.value);
                }}
              >
                {locOptions.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} — {l.name}
                  </option>
                ))}
                {admin ? <option value="__ADD_NEW__">＋ Añadir nueva ubicación…</option> : null}
              </Select>
            </Field>
          </div>
          <Field label="Notas (opcional)" compact>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Referencia interna…" />
          </Field>
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-pf-text-secondary">Agregar producto</label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-pf-muted"
                strokeWidth={2}
                aria-hidden
              />
              <Input
                value={search}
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
                    const chosen = hits[hitIdx] ?? hits[0];
                    if (chosen) addProduct(chosen);
                  }
                }}
                placeholder="Buscar por nombre o SKU… (↓ ↑ y Enter)"
                className="!pl-9"
              />
            </div>
          </div>
          {hits.length > 0 ? (
            <ul className="max-h-44 divide-y divide-pf-border overflow-y-auto rounded-xl border border-pf-border bg-pf-surface-elevated text-sm">
              {hits.map((p, idx) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className={`flex min-h-10 w-full touch-manipulation items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                      idx === hitIdx ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)]" : "hover:bg-pf-surface"
                    }`}
                    onClick={() => addProduct(p)}
                  >
                    <span className="truncate font-medium text-pf-text">{p.name}</span>
                    <span className="shrink-0 text-xs tabular-nums text-pf-muted">Stock {p.stock}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {lines.length > 0 ? (
            <div className="divide-y divide-[var(--pf-border-soft)] rounded-xl border border-pf-border bg-pf-surface/35">
              {lines.map((l, i) => (
                <div key={l.productId} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-pf-text">{l.product.name}</p>
                    <p className="font-mono text-[11px] text-pf-muted">{l.product.sku}</p>
                  </div>
                  <Input
                    type="number"
                    step="any"
                    aria-label={`Cantidad de ${l.product.name}`}
                    className="!h-9 !min-h-9 w-20 text-right tabular-nums"
                    value={l.qty}
                    onChange={(e) => updateQty(i, Number(e.target.value) || 0)}
                  />
                  <button
                    type="button"
                    aria-label={`Quitar ${l.product.name}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-pf-danger transition-colors hover:bg-pf-danger-soft"
                    onClick={() => removeLine(i)}
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-pf-border px-3 py-4 text-center text-xs text-pf-muted">
              Agregue productos arriba para armar el traslado.
            </p>
          )}
          {err && !locModalOpen ? (
            <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>
          ) : null}
          <Button
            type="button"
            className="min-h-11 w-full rounded-xl font-semibold"
            disabled={busy || lines.length === 0 || fromId === toId}
            onClick={() => void submitDraft()}
          >
            <ClipboardCheck className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {busy ? "Guardando…" : "Guardar borrador"}
          </Button>
        </Card>
      </div>

      <Modal
        open={locModalOpen && admin}
        title="Nueva ubicación"
        onClose={() => {
          if (!locBusy) setLocModalOpen(false);
        }}
        maxWidthClass="sm:max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-pf-text-tertiary">
            Cree una bodega o sucursal para enviar y recibir traslados de inventario.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Código *">
              <Input value={newLocCode} onChange={(e) => setNewLocCode(e.target.value)} placeholder="ej. SUC2" />
            </Field>
            <Field label="Nombre *">
              <Input value={newLocName} onChange={(e) => setNewLocName(e.target.value)} placeholder="Sucursal norte" />
            </Field>
          </div>
          {err && locModalOpen ? (
            <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>
          ) : null}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="secondary" disabled={locBusy} onClick={() => setLocModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="button" disabled={locBusy || !newLocCode.trim() || !newLocName.trim()} onClick={() => void addStockLocation()}>
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {locBusy ? "Guardando…" : "Agregar ubicación"}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
