import {
  CheckCircle2,
  FileSpreadsheet,
  FilterX,
  Pencil,
  RefreshCw,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CustomerModal } from "../components/CustomerModal";
import { ExcelImportButton } from "../components/ExcelImportButton";
import { Button, Card, EmptyState, Input, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import { isGenericCustomerName } from "../lib/saleCustomer";
import { isCreditSaleTerm, saleTermsLabel } from "../lib/saleTerms";
import type { Customer } from "../types";

type TermsFilter = "" | "immediate" | "credit" | "withLimit" | "taxExempt";
type StatusFilter = "active" | "inactive" | "all";

export function CustomersPage() {
  const { token, user, organization } = useAuth();
  const admin = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";

  const [list, setList] = useState<Customer[]>([]);
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState<"new" | "edit" | null>(null);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");

  const [query, setQuery] = useState("");
  const [termsFilter, setTermsFilter] = useState<TermsFilter>("");
  const [tierFilter, setTierFilter] = useState<"" | "1" | "2" | "3" | "4">("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [selectedIdx, setSelectedIdx] = useState<number>(-1);
  const [excelBusy, setExcelBusy] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 4500);
  }

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const data = await apiFetch<Customer[]>("/api/customers", { token });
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

  const counts = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let credit = 0;
    let taxExempt = 0;
    for (const c of list) {
      if (c.active === false) {
        inactive++;
      } else {
        active++;
        if (isCreditSaleTerm(c.defaultTerms ?? "CONTADO") || (c.creditLimit ?? 0) > 0) credit++;
        if (c.taxExempt) taxExempt++;
      }
    }
    return { active, inactive, credit, taxExempt };
  }, [list]);

  const filteredList = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    return list.filter((c) => {
      const isActive = c.active !== false;
      if (statusFilter === "active" && !isActive) return false;
      if (statusFilter === "inactive" && isActive) return false;

      if (termsFilter === "credit" && !isCreditSaleTerm(c.defaultTerms ?? "CONTADO")) return false;
      if (termsFilter === "immediate" && isCreditSaleTerm(c.defaultTerms ?? "CONTADO")) return false;
      if (termsFilter === "withLimit" && !(c.creditLimit && c.creditLimit > 0)) return false;
      if (termsFilter === "taxExempt" && !c.taxExempt) return false;

      if (tierFilter && String(c.defaultPriceTier ?? "") !== tierFilter) return false;

      if (!q) return true;
      return [c.name, c.code, c.phone, c.taxId, c.address]
        .filter(Boolean)
        .some((v) => String(v).toLocaleLowerCase().includes(q));
    });
  }, [list, query, termsFilter, tierFilter, statusFilter]);

  const hasFilters = Boolean(
    query.trim() || termsFilter || tierFilter || statusFilter !== "active"
  );

  function clearFilters() {
    setQuery("");
    setTermsFilter("");
    setTierFilter("");
    setStatusFilter("active");
    setSelectedIdx(-1);
  }

  function openCreate() {
    setEditing(null);
    setModal("new");
  }

  function openEdit(c: Customer) {
    setEditing(c);
    setModal("edit");
  }

  function closeModal() {
    setModal(null);
    setEditing(null);
  }

  async function confirmDelete(c: Customer) {
    if (!token) return;
    setErr("");
    try {
      const res = await apiFetch<{ ok: boolean; deactivated?: boolean; message?: string }>(
        `/api/customers/${c.id}`,
        { method: "DELETE", token }
      );
      await load();
      showToast(res.message ?? "Cliente eliminado.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo eliminar el cliente.");
    }
  }

  async function exportExcel() {
    if (!token) return;
    setExcelBusy(true);
    try {
      const blob = await apiDownload("/api/customers/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "clientes.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        openCreate();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="flex min-h-0 flex-col space-y-4 pf-safe-page">
      {/* Encabezado coherente con Productos y Ventas */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Clientes</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            {counts.active} {counts.active === 1 ? "cliente activo" : "clientes activos"} en directorio<span className="pf-keyboard-hint"> · Use ↓ ↑ y Enter para editar rápido</span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-10 shrink-0"
            disabled={excelBusy || list.length === 0}
            onClick={() => void exportExcel()}
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {excelBusy ? "Exportando…" : "Excel"}
          </Button>
          <Button
            type="button"
            onClick={openCreate}
            title="Nuevo cliente (Alt+N)"
            className="min-h-10 shrink-0"
          >
            <UserPlus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Nuevo cliente
          </Button>
        </div>
      </div>

      {toast ? (
        <div
          role="status"
          className="flex items-center gap-2 rounded-xl border border-pf-success/40 bg-pf-success-soft px-4 py-2.5 text-sm font-medium text-pf-success"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          {toast}
        </div>
      ) : null}

      {err ? (
        <p
          role="alert"
          className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-4 py-2.5 text-sm font-semibold text-pf-danger"
        >
          {err}
        </p>
      ) : null}

      {/* Barra de búsqueda y filtros */}
      <Card className="space-y-2.5 rounded-2xl p-3 sm:p-4">
        <div className="grid grid-cols-2 items-end gap-2.5 lg:flex lg:flex-nowrap">
          <div className="col-span-2 min-w-0 lg:min-w-[240px] lg:flex-1">
            <label
              htmlFor="customers-search"
              className="mb-1 block text-xs font-semibold text-pf-text-secondary"
            >
              Buscar
            </label>
            <Input
              id="customers-search"
              placeholder="Nombre, teléfono, RTN o código…"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || filteredList.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const next =
                    selectedIdx < 0 ? 0 : Math.min(selectedIdx + 1, filteredList.length - 1);
                  setSelectedIdx(next);
                  document
                    .querySelector<HTMLElement>(`[data-customer-row-idx="${next}"]`)
                    ?.scrollIntoView({ block: "nearest" });
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const prev = selectedIdx <= 0 ? 0 : selectedIdx - 1;
                  setSelectedIdx(prev);
                  document
                    .querySelector<HTMLElement>(`[data-customer-row-idx="${prev}"]`)
                    ?.scrollIntoView({ block: "nearest" });
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const chosen =
                    filteredList[
                      selectedIdx >= 0 && selectedIdx < filteredList.length ? selectedIdx : 0
                    ];
                  if (chosen) openEdit(chosen);
                }
              }}
              className="min-w-0"
              autoFocus
            />
          </div>

          <label className="block min-w-0 text-xs font-semibold text-pf-text-secondary lg:w-[165px] lg:shrink-0">
            Condición
            <Select
              className="mt-1 min-h-10"
              value={termsFilter}
              onChange={(e) => setTermsFilter(e.target.value as TermsFilter)}
            >
              <option value="">Todas</option>
              <option value="immediate">Contado / inmediato</option>
              <option value="credit">A crédito</option>
              <option value="withLimit">Con límite de crédito</option>
              <option value="taxExempt">Exonerado SAR</option>
            </Select>
          </label>

          <label className="block min-w-0 text-xs font-semibold text-pf-text-secondary lg:w-[140px] lg:shrink-0">
            Lista de precio
            <Select
              className="mt-1 min-h-10"
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as "" | "1" | "2" | "3" | "4")}
            >
              <option value="">Todas</option>
              <option value="1">Lista 1</option>
              <option value="2">Lista 2</option>
              <option value="3">Lista 3</option>
              <option value="4">Lista 4</option>
            </Select>
          </label>

          {counts.inactive > 0 ? (
            <label className="block min-w-0 text-xs font-semibold text-pf-text-secondary lg:w-[138px] lg:shrink-0">
              Estado
              <Select
                className="mt-1 min-h-10"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              >
                <option value="active">Activos ({counts.active})</option>
                <option value="inactive">Inactivos ({counts.inactive})</option>
                <option value="all">Todos ({list.length})</option>
              </Select>
            </label>
          ) : null}

          <div className="col-span-2 flex items-center gap-2 lg:col-span-1 lg:shrink-0">
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0"
              title="Recargar la lista"
              aria-label="Recargar la lista"
              onClick={() => void load()}
            >
              <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            </Button>
            {hasFilters ? (
              <Button type="button" variant="ghost" className="min-h-10 shrink-0" onClick={clearFilters}>
                <FilterX className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Limpiar
              </Button>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--pf-border-soft)] pt-2 text-xs text-pf-text-tertiary">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              Mostrando <strong className="font-semibold text-pf-text">{filteredList.length}</strong>{" "}
              de {list.length}
            </span>
            {counts.credit > 0 ? <span>· {counts.credit} con crédito</span> : null}
            {counts.taxExempt > 0 ? <span>· {counts.taxExempt} exonerado(s) SAR</span> : null}
          </div>
          {admin ? (
            <ExcelImportButton
              kind="customers"
              variant="link"
              onImported={() => void load()}
              className="ml-auto !min-h-8 !text-xs"
            />
          ) : null}
        </div>
      </Card>

      {/* Tabla principal estilo Productos / Ventas */}
      <Card className="pf-table-shell min-h-0 flex-1 overflow-hidden p-0">
        {loading ? (
          <p className="p-6 text-center text-sm font-medium text-pf-muted">Cargando clientes…</p>
        ) : filteredList.length === 0 ? (
          <EmptyState
            icon={<Users className="h-5 w-5" strokeWidth={2} aria-hidden />}
            title={hasFilters ? "No encontramos clientes con esos filtros" : "Todavía no hay clientes"}
            description={
              hasFilters
                ? "Ajuste la búsqueda o limpie los filtros para ver todo el directorio."
                : "Agregue su primer cliente para facturar más rápido, asignar listas de precio y controlar crédito."
            }
            action={
              hasFilters ? (
                <Button type="button" variant="secondary" onClick={clearFilters}>
                  <FilterX className="h-4 w-4" strokeWidth={2} aria-hidden />
                  Limpiar filtros
                </Button>
              ) : (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button type="button" onClick={openCreate}>
                    <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden />
                    Nuevo cliente
                  </Button>
                  {admin ? <ExcelImportButton kind="customers" onImported={() => void load()} /> : null}
                </div>
              )
            }
          />
        ) : (
          <>
            {/* Vista móvil en tarjetas limpias */}
            <div className="space-y-2 p-2.5 sm:hidden" role="list" aria-label="Clientes">
              {filteredList.map((c) => {
                const isCredit = isCreditSaleTerm(c.defaultTerms ?? "CONTADO");
                const canDelete = admin && !isGenericCustomerName(c.name);
                return (
                  <article
                    key={c.id}
                    role="listitem"
                    className={`rounded-xl border border-pf-border bg-pf-surface-elevated p-3 shadow-[var(--pf-shadow-sm)] ${
                      c.active === false ? "opacity-65" : ""
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm font-semibold ${
                            c.active === false ? "text-pf-muted line-through" : "text-pf-text"
                          }`}
                        >
                          {c.name}
                        </p>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-pf-muted">
                          {[c.code, c.taxId ? `RTN ${c.taxId}` : null].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </div>
                      {c.defaultPriceTier != null ? (
                        <span className="shrink-0 rounded-full border border-pf-border bg-pf-surface-soft px-2 py-0.5 text-[11px] font-semibold text-pf-text-secondary">
                          Lista {c.defaultPriceTier}
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-2 space-y-1 text-xs text-pf-text-tertiary">
                      {c.phone ? <p className="tabular-nums">Tel: {c.phone}</p> : null}
                      {c.address ? <p className="truncate">{c.address}</p> : null}
                    </div>

                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-semibold ${
                          isCredit
                            ? "border-pf-warning-soft bg-pf-warning-soft/75 text-pf-warning"
                            : "border-pf-border bg-pf-surface-soft text-pf-text-secondary"
                        }`}
                      >
                        {saleTermsLabel(c.defaultTerms || "CONTADO")}
                      </span>
                      {c.creditLimit && c.creditLimit > 0 ? (
                        <span className="inline-flex items-center rounded-full border border-pf-border bg-pf-surface-soft px-2 py-0.5 font-medium tabular-nums text-pf-text-secondary">
                          Lím. {formatMoney(sym, c.creditLimit)}
                        </span>
                      ) : null}
                      {c.taxExempt ? (
                        <span className="inline-flex items-center rounded-full bg-pf-info-soft px-2 py-0.5 font-semibold text-pf-info">
                          Exonerado SAR
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-3 flex gap-2 border-t border-pf-border/70 pt-2.5">
                      <Button
                        type="button"
                        variant="secondary"
                        className="min-h-10 flex-1 px-3 text-xs"
                        onClick={() => openEdit(c)}
                      >
                        <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                        Editar
                      </Button>
                      {canDelete ? (
                        <Button
                          type="button"
                          variant="ghost"
                          className="min-h-10 shrink-0 px-3 text-pf-danger hover:bg-pf-danger-soft"
                          aria-label={`Eliminar ${c.name}`}
                          onClick={() => setDeleteTarget(c)}
                        >
                          <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                        </Button>
                      ) : null}
                    </div>
                  </article>
                );
              })}
            </div>

            {/* Vista escritorio en tabla escaneable */}
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full border-collapse text-sm">
                <thead className="sticky top-0 z-[1]">
                  <tr className="pf-table-thead text-left">
                    <th className="w-24 px-3 py-2.5 font-semibold">Código</th>
                    <th className="px-3 py-2.5 font-semibold">Cliente</th>
                    <th className="px-3 py-2.5 font-semibold">RTN / ID</th>
                    <th className="px-3 py-2.5 font-semibold">Teléfono</th>
                    <th className="px-3 py-2.5 font-semibold">Condición y crédito</th>
                    <th className="w-24 px-3 py-2.5 font-semibold">Lista</th>
                    <th className="w-32 px-3 py-2.5 text-right font-semibold">Acciones</th>
                  </tr>
                </thead>
                <tbody className="pf-table-body">
                  {filteredList.map((c, idx) => {
                    const isCredit = isCreditSaleTerm(c.defaultTerms ?? "CONTADO");
                    const canDelete = admin && !isGenericCustomerName(c.name);
                    const isSelected = idx === selectedIdx;

                    return (
                      <tr
                        key={c.id}
                        data-customer-row-idx={idx}
                        aria-selected={isSelected}
                        onClick={() => setSelectedIdx(idx)}
                        onDoubleClick={() => openEdit(c)}
                        className={`pf-table-row pf-table-row-hoverable cursor-pointer ${
                          c.active === false ? "opacity-60" : ""
                        } ${
                          isSelected
                            ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-1 ring-inset ring-pf-primary/60"
                            : ""
                        }`}
                      >
                        <td className="px-3 py-2.5 font-mono text-xs text-pf-muted">
                          {c.code || "—"}
                        </td>

                        <td className="max-w-[280px] px-3 py-2.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`truncate font-medium ${
                                c.active === false ? "text-pf-muted line-through" : "text-pf-text"
                              }`}
                            >
                              {c.name}
                            </span>
                            {c.active === false ? (
                              <span className="shrink-0 rounded bg-pf-danger-soft px-1.5 py-0.5 text-[11px] font-semibold text-pf-danger">
                                Inactivo
                              </span>
                            ) : null}
                          </div>
                          {c.address ? (
                            <span className="block truncate text-xs text-pf-muted" title={c.address}>
                              {c.address}
                            </span>
                          ) : null}
                        </td>

                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-xs text-pf-text-secondary">
                          {c.taxId || <span className="font-sans text-pf-muted">—</span>}
                        </td>

                        <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums text-pf-text-secondary">
                          {c.phone || <span className="text-pf-muted">—</span>}
                        </td>

                        <td className="px-3 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 font-medium ${
                                isCredit
                                  ? "border-pf-warning-soft bg-pf-warning-soft/75 font-semibold text-pf-warning"
                                  : "border-pf-border bg-pf-surface-soft text-pf-text-secondary"
                              }`}
                            >
                              {saleTermsLabel(c.defaultTerms || "CONTADO")}
                            </span>
                            {c.creditLimit && c.creditLimit > 0 ? (
                              <span className="whitespace-nowrap font-medium tabular-nums text-pf-text-tertiary">
                                Lím. {formatMoney(sym, c.creditLimit)}
                              </span>
                            ) : null}
                            {c.taxExempt ? (
                              <span className="rounded-full bg-pf-info-soft px-2 py-0.5 text-[11px] font-semibold text-pf-info">
                                Exonerado SAR
                              </span>
                            ) : null}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-3 py-2.5 text-xs text-pf-text-secondary">
                          {c.defaultPriceTier != null ? (
                            <span className="font-medium text-pf-text">Lista {c.defaultPriceTier}</span>
                          ) : (
                            <span className="text-pf-muted">General</span>
                          )}
                        </td>

                        <td className="px-3 py-2.5">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              className="min-h-0 px-2 py-1 text-xs"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEdit(c);
                              }}
                            >
                              <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                              Editar
                            </Button>
                            {canDelete ? (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteTarget(c);
                                }}
                                title="Eliminar o desactivar cliente"
                                aria-label={`Eliminar ${c.name}`}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                              </button>
                            ) : (
                              <span className="inline-block h-8 w-8 shrink-0" aria-hidden />
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </Card>

      <CustomerModal
        open={modal !== null}
        existingCustomerId={modal === "edit" ? editing?.id ?? null : null}
        onClose={closeModal}
        onSaved={(saved) => {
          void load();
          showToast(modal === "edit" ? `Cliente actualizado: ${saved.name}` : `Cliente guardado: ${saved.name}`);
        }}
        allowSaveAndNew
      />

      <ConfirmDialog
        open={deleteTarget != null}
        title="¿Eliminar cliente?"
        confirmLabel="Eliminar"
        onConfirm={() => {
          if (deleteTarget) void confirmDelete(deleteTarget);
        }}
        onClose={() => setDeleteTarget(null)}
      >
        ¿Eliminar a <strong>{deleteTarget?.name}</strong>? Si ya tiene ventas o cotizaciones registradas, se desactivará
        para conservar el historial fiscal.
      </ConfirmDialog>
    </div>
  );
}
