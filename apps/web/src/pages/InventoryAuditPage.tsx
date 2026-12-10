import { ClipboardCheck, History, Plus, RefreshCw, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, Field, Input, Select } from "../components/ui";
import type { Product, StockAdjustmentRow } from "../types";

type DraftLine = { productId: string; product: Product; qtyDelta: string };

const REASONS = [
  { value: "Conteo físico", label: "Conteo físico" },
  { value: "Merma / rotura", label: "Merma / rotura" },
  { value: "Daño", label: "Daño en almacén" },
  { value: "Corrección de datos", label: "Corrección de datos" },
  { value: "Otro (ver notas)", label: "Otro (detallar en notas)" },
] as const;

export function InventoryAuditPage() {
  const { token, user } = useAuth();
  const [list, setList] = useState<StockAdjustmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [reason, setReason] = useState<string>(REASONS[0].value);
  const [notes, setNotes] = useState("");
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<Product[]>([]);
  const [hitIdx, setHitIdx] = useState(0);
  const [lines, setLines] = useState<DraftLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<StockAdjustmentRow[]>("/api/stock-adjustments", { token });
      setList(data);
    } catch {
      setList([]);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const runSearch = useCallback(async () => {
    if (!token || !search.trim()) {
      setHits([]);
      return;
    }
    const data = await apiFetch<Product[]>(`/api/products?q=${encodeURIComponent(search.trim())}`, { token });
    setHits(data.filter((p) => p.active && p.productType !== "KIT" && p.productType !== "SERVICIO").slice(0, 12));
    setHitIdx(0);
  }, [token, search]);

  useEffect(() => {
    const t = setTimeout(runSearch, 200);
    return () => clearTimeout(t);
  }, [runSearch]);

  function addProduct(p: Product) {
    setLines((prev) => {
      const i = prev.findIndex((l) => l.productId === p.id);
      if (i >= 0) return prev;
      return [...prev, { productId: p.id, product: p, qtyDelta: "" }];
    });
    setSearch("");
    setHits([]);
  }

  function removeLine(i: number) {
    setLines((prev) => prev.filter((_, j) => j !== i));
  }

  async function submit() {
    if (!token || lines.length === 0) return;
    setErr("");
    const payloadLines: { productId: string; qtyDelta: number }[] = [];
    for (const l of lines) {
      const d = Number(l.qtyDelta);
      if (!Number.isFinite(d) || d === 0) {
        setErr("Cada línea necesita un cambio (+ o −) distinto de cero.");
        return;
      }
      payloadLines.push({ productId: l.productId, qtyDelta: d });
    }
    setBusy(true);
    try {
      await apiFetch("/api/stock-adjustments", {
        method: "POST",
        body: JSON.stringify({
          reason,
          notes: notes.trim() || undefined,
          lines: payloadLines,
        }),
        token,
      });
      setLines([]);
      setNotes("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  if (user?.role !== "admin") {
    return (
      <div className="p-4 pf-safe-page">
        <p className="rounded-2xl border border-pf-warning-soft bg-pf-warning-soft px-4 py-4 text-sm font-medium text-pf-warning shadow-sm">
          Solo el administrador puede registrar ajustes de inventario.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[82rem] space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Auditoría de inventario</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Registre ajustes con motivo (conteo físico, merma o corrección). Cada línea suma o resta existencia del producto.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          className="min-h-10 shrink-0"
          onClick={() => void load()}
        >
          <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          Actualizar
        </Button>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_390px]">
        <Card className="overflow-hidden rounded-2xl p-0">
          <div className="flex items-center justify-between gap-2 border-b border-pf-border bg-pf-surface/50 px-5 py-3.5">
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 shrink-0 text-pf-muted" strokeWidth={2} aria-hidden />
              <h2 className="text-sm font-semibold text-pf-text">Ajustes recientes</h2>
            </div>
            <span className="text-xs text-pf-muted">{list.length} registros</span>
          </div>
          {loading ? (
            <p className="p-8 text-center text-sm font-medium text-pf-muted">Cargando…</p>
          ) : list.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <p className="text-sm font-medium text-pf-text">Aún no hay ajustes registrados</p>
              <p className="mt-1 text-sm text-pf-text-tertiary">
                Use el formulario a la derecha para registrar diferencias de conteo, mermas o daños.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-sm">
                <thead className="sticky top-0 z-10">
                  <tr className="border-b border-pf-border bg-pf-surface/60 text-left text-[11px] font-semibold text-pf-muted">
                    <th className="px-4 py-2.5">Número</th>
                    <th className="px-4 py-2.5">Fecha</th>
                    <th className="px-4 py-2.5">Motivo</th>
                    <th className="px-4 py-2.5">Usuario</th>
                    <th className="px-4 py-2.5">Líneas</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((a) => (
                    <tr key={a.id} className="border-b border-pf-border last:border-0 align-top transition hover:bg-pf-surface/50">
                      <td className="px-4 py-3 font-mono text-xs text-pf-text-tertiary">{a.adjustmentNumber ?? "—"}</td>
                      <td className="px-4 py-3 text-xs whitespace-nowrap text-pf-text-secondary">
                        {new Date(a.createdAt).toLocaleString("es-HN", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span className="font-semibold text-pf-text">{a.reason}</span>
                        {a.notes ? <span className="mt-0.5 block text-pf-muted">{a.notes}</span> : null}
                      </td>
                      <td className="px-4 py-3 text-xs text-pf-muted">{a.user.displayName}</td>
                      <td className="px-4 py-3 text-xs">
                        <ul className="space-y-1">
                          {a.lines.map((ln) => (
                            <li key={ln.id} className="text-pf-text-secondary">
                              <span className={`font-semibold tabular-nums ${ln.qtyDelta > 0 ? "text-pf-success" : "text-pf-danger"}`}>
                                {ln.qtyDelta > 0 ? "+" : ""}
                                {ln.qtyDelta}
                              </span>{" "}
                              <span className="font-mono text-[11px] text-pf-muted">{ln.product.sku}</span> — {ln.product.name}
                            </li>
                          ))}
                        </ul>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="h-fit space-y-4 rounded-2xl p-5 lg:sticky lg:top-[7rem]">
          <div className="flex items-center gap-2 text-pf-text">
            <ClipboardCheck className="h-4 w-4 shrink-0 text-pf-primary-hover" strokeWidth={2} aria-hidden />
            <h2 className="text-base font-semibold text-pf-text">Nuevo ajuste</h2>
          </div>

          <Field label="Motivo" compact>
            <Select value={reason} onChange={(e) => setReason(e.target.value)}>
              {REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </Field>

          <Field label="Notas (opcional)" compact>
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Detalle adicional…" />
          </Field>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-pf-text-secondary">Buscar producto</label>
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
                placeholder="Nombre o SKU… (↓ ↑ y Enter)"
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
                    className={`flex min-h-10 w-full touch-manipulation items-center justify-between gap-2 px-3 py-2 text-left transition ${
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
                    <p className="font-mono text-[11px] text-pf-muted">Stock actual: {l.product.stock}</p>
                  </div>
                  <Input
                    type="number"
                    step="any"
                    aria-label={`Cambio para ${l.product.name}`}
                    className="!h-9 !min-h-9 w-24 text-right tabular-nums"
                    value={l.qtyDelta}
                    onChange={(e) =>
                      setLines((prev) => {
                        const next = [...prev];
                        next[i] = { ...next[i], qtyDelta: e.target.value };
                        return next;
                      })
                    }
                    placeholder="-2 o +5"
                  />
                  <button
                    type="button"
                    aria-label={`Quitar ${l.product.name}`}
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                    onClick={() => removeLine(i)}
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="rounded-xl border border-dashed border-pf-border px-3 py-4 text-center text-xs text-pf-muted">
              Agregue productos e indique el cambio (+ suma, − resta).
            </p>
          )}

          {err ? (
            <p className="rounded-xl border border-pf-danger-soft bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>
          ) : null}

          <Button
            type="button"
            className="min-h-11 w-full rounded-xl font-semibold"
            disabled={busy || lines.length === 0}
            onClick={() => void submit()}
          >
            <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {busy ? "Guardando…" : "Registrar ajuste"}
          </Button>
        </Card>
      </div>
    </div>
  );
}
