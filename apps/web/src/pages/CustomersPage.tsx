import { CheckCircle2, FileSpreadsheet, Pencil, Search, Trash2, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ExcelImportButton } from "../components/ExcelImportButton";
import { Button, Field, Input, Modal, Select, Textarea } from "../components/ui";
import { formatMoney } from "../lib/format";
import { SALE_TERMS_OPTIONS, saleTermsLabel } from "../lib/saleTerms";
import { isGenericCustomerName } from "../lib/saleCustomer";
import type { Customer } from "../types";
import "./admin-workspace.css";

const tierOptions = [
  { value: "", label: "Predeterminada de la venta" },
  { value: "1", label: "Lista 1" },
  { value: "2", label: "Lista 2" },
  { value: "3", label: "Lista 3" },
  { value: "4", label: "Lista 4" },
];

type CustomerFormState = {
  code: string;
  name: string;
  phone: string;
  taxId: string;
  address: string;
  notes: string;
  defaultPriceTier: "" | "1" | "2" | "3" | "4";
  creditLimit: string;
  defaultTerms: string;
  taxExempt: boolean;
  active: boolean;
};

const EMPTY_FORM: CustomerFormState = {
  code: "",
  name: "",
  phone: "",
  taxId: "",
  address: "",
  notes: "",
  defaultPriceTier: "",
  creditLimit: "0",
  defaultTerms: "CONTADO",
  taxExempt: false,
  active: true,
};

export function CustomersPage() {
  const { token, user, organization } = useAuth();
  const admin = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";
  const [list, setList] = useState<Customer[]>([]);
  const [openNew, setOpenNew] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Customer | null>(null);
  const [form, setForm] = useState<CustomerFormState>(EMPTY_FORM);
  const [err, setErr] = useState("");
  const [toast, setToast] = useState("");
  const [query, setQuery] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [excelBusy, setExcelBusy] = useState(false);

  function showToast(msg: string) {
    setToast(msg);
    window.setTimeout(() => setToast(""), 4500);
  }

  function load() {
    if (!token) return;
    apiFetch<Customer[]>("/api/customers", { token }).then(setList);
  }

  useEffect(() => {
    load();
  }, [token]);

  const [selectedIdx, setSelectedIdx] = useState<number>(-1);

  const filteredList = list.filter((c) => {
    if (!showInactive && c.active === false) return false;
    const q = query.trim().toLocaleLowerCase();
    if (!q) return true;
    return [c.name, c.code, c.phone, c.taxId, c.address]
      .filter(Boolean)
      .some((v) => String(v).toLocaleLowerCase().includes(q));
  });

  function resetForm() {
    setForm(EMPTY_FORM);
    setErr("");
  }

  function openCreate() {
    resetForm();
    setOpenNew(true);
  }

  function openEdit(c: Customer) {
    setEditing(c);
    setForm({
      code: c.code ?? "",
      name: c.name,
      phone: c.phone ?? "",
      taxId: c.taxId ?? "",
      address: c.address ?? "",
      notes: c.notes ?? "",
      defaultPriceTier:
        c.defaultPriceTier != null && c.defaultPriceTier >= 1 && c.defaultPriceTier <= 4
          ? (String(Math.trunc(c.defaultPriceTier)) as "1" | "2" | "3" | "4")
          : "",
      creditLimit: String(c.creditLimit ?? 0),
      defaultTerms: c.defaultTerms || "CONTADO",
      taxExempt: Boolean(c.taxExempt),
      active: c.active !== false,
    });
    setErr("");
  }

  async function saveNew() {
    if (!token) return;
    setErr("");
    if (!form.name.trim()) {
      setErr("El nombre es obligatorio.");
      return;
    }
    const creditLimit = Math.max(0, Number(form.creditLimit) || 0);
    try {
      await apiFetch("/api/customers", {
        method: "POST",
        body: JSON.stringify({
          code: form.code.trim() || undefined,
          name: form.name.trim(),
          phone: form.phone || undefined,
          taxId: form.taxId || undefined,
          address: form.address || undefined,
          notes: form.notes || undefined,
          defaultPriceTier: form.defaultPriceTier === "" ? null : Number(form.defaultPriceTier),
          creditLimit,
          defaultTerms: form.defaultTerms || "CONTADO",
          taxExempt: form.taxExempt,
          active: true,
        }),
        token,
      });
      setOpenNew(false);
      resetForm();
      load();
      showToast("Cliente creado.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
  }

  async function saveEdit() {
    if (!token || !editing) return;
    setErr("");
    if (!form.name.trim()) {
      setErr("El nombre es obligatorio.");
      return;
    }
    const creditLimit = Math.max(0, Number(form.creditLimit) || 0);
    try {
      await apiFetch(`/api/customers/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          code: form.code.trim() || "0",
          name: form.name.trim(),
          phone: form.phone || null,
          taxId: form.taxId || null,
          address: form.address || null,
          notes: form.notes || null,
          defaultPriceTier: form.defaultPriceTier === "" ? null : Number(form.defaultPriceTier),
          creditLimit,
          defaultTerms: form.defaultTerms || "CONTADO",
          taxExempt: form.taxExempt,
          active: form.active,
        }),
        token,
      });
      setEditing(null);
      resetForm();
      load();
      showToast("Cliente actualizado.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
  }

  async function confirmDelete(c: Customer) {
    if (!token) return;
    setErr("");
    try {
      const res = await apiFetch<{ ok: boolean; deactivated?: boolean; message?: string }>(`/api/customers/${c.id}`, {
        method: "DELETE",
        token,
      });
      load();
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

  const inactiveCount = list.filter((c) => c.active === false).length;

  const formFields = (isEdit: boolean) => (
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Nombre *" className="sm:col-span-2">
        <Input
          autoFocus
          value={form.name}
          onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          required
        />
      </Field>
      <Field label="Teléfono">
        <Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
      </Field>
      <Field label="RTN / ID fiscal">
        <Input value={form.taxId} onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))} />
      </Field>
      <Field label="Dirección" className="sm:col-span-2">
        <Input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
      </Field>
      <Field label="Lista de precio por defecto">
        <Select
          value={form.defaultPriceTier}
          onChange={(e) =>
            setForm((f) => ({ ...f, defaultPriceTier: e.target.value as typeof f.defaultPriceTier }))
          }
        >
          {tierOptions.map((o) => (
            <option key={o.value || "none"} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Condición de pago por defecto">
        <Select
          value={form.defaultTerms}
          onChange={(e) => setForm((f) => ({ ...f, defaultTerms: e.target.value }))}
        >
          {SALE_TERMS_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label={`Límite de crédito (${sym}, 0 = sin límite)`}>
        <Input
          type="number"
          step="any"
          min={0}
          value={form.creditLimit}
          onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))}
        />
      </Field>
      <Field label={isEdit ? "Código" : "Código (opc.)"}>
        <Input
          value={form.code}
          onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
          placeholder={isEdit ? "" : "Auto"}
          className="font-mono"
        />
      </Field>
      <div className="flex flex-wrap items-center gap-5 sm:col-span-2">
        <label className="flex cursor-pointer items-center gap-2 text-sm text-pf-text-secondary">
          <input
            type="checkbox"
            checked={form.taxExempt}
            onChange={(e) => setForm((f) => ({ ...f, taxExempt: e.target.checked }))}
            className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
          />
          <span>Cliente exonerado de ISV (SAR)</span>
        </label>
        {isEdit ? (
          <label className="flex cursor-pointer items-center gap-2 text-sm text-pf-text-secondary">
            <input
              type="checkbox"
              checked={form.active}
              onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
              className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
            />
            <span>Cliente activo</span>
          </label>
        ) : null}
      </div>
      <Field label="Notas" className="sm:col-span-2">
        <Textarea rows={2} value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
      </Field>
    </div>
  );

  return (
    <div className="pf-admin-page space-y-5 pf-safe-page">
      <div className="pf-admin-heading">
        <div>
          <h1>Clientes</h1>
          <p>Directorio de clientes para facturación, límites de crédito, exoneración SAR y listas de precio.</p>
        </div>
        <div className="flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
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
          {admin && list.length > 0 ? <ExcelImportButton kind="customers" variant="link" onImported={load} /> : null}
          <Button
            type="button"
            onClick={openCreate}
            title="Nuevo cliente (Alt+N)"
            className="min-h-11 w-full shrink-0 sm:w-auto"
          >
            <UserPlus className="h-5 w-5 shrink-0 sm:h-4 sm:w-4" strokeWidth={2} aria-hidden />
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

      {err && !openNew && !editing ? (
        <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-4 py-2.5 text-sm font-semibold text-pf-danger">
          {err}
        </p>
      ) : null}

      <section className="pf-admin-surface">
        <div className="pf-admin-surface-head">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h2>Directorio</h2>
              <p>
                {query.trim() || !showInactive
                  ? `${filteredList.length} de ${list.length} ${list.length === 1 ? "cliente" : "clientes"}`
                  : `${list.length} ${list.length === 1 ? "cliente" : "clientes"}`}
              </p>
            </div>
            {inactiveCount > 0 ? (
              <label className="flex cursor-pointer items-center gap-1.5 text-xs font-medium text-pf-text-tertiary">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[color:var(--pf-primary)]"
                />
                Mostrar inactivos ({inactiveCount})
              </label>
            ) : null}
          </div>
          <label className="pf-admin-search">
            <Search size={17} aria-hidden />
            <Input
              aria-label="Buscar clientes"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setSelectedIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || filteredList.length === 0) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  const next = selectedIdx < 0 ? 0 : Math.min(selectedIdx + 1, filteredList.length - 1);
                  setSelectedIdx(next);
                  document.querySelector<HTMLElement>(`[data-customer-row-idx="${next}"]`)?.scrollIntoView({ block: "nearest" });
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  const prev = selectedIdx <= 0 ? 0 : selectedIdx - 1;
                  setSelectedIdx(prev);
                  document.querySelector<HTMLElement>(`[data-customer-row-idx="${prev}"]`)?.scrollIntoView({ block: "nearest" });
                  return;
                }
                if (e.key === "Enter") {
                  e.preventDefault();
                  const chosen = filteredList[selectedIdx >= 0 && selectedIdx < filteredList.length ? selectedIdx : 0];
                  if (chosen) openEdit(chosen);
                }
              }}
              placeholder="Nombre, teléfono, RTN o código… (↓ ↑ y Enter)"
              autoFocus
            />
          </label>
        </div>
        {filteredList.map((c, idx) => (
          <div
            key={c.id}
            data-customer-row-idx={idx}
            onClick={() => setSelectedIdx(idx)}
            onDoubleClick={() => openEdit(c)}
            className={`pf-admin-list-row cursor-pointer ${c.active === false ? "opacity-60" : ""} ${
              idx === selectedIdx
                ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-1 ring-inset ring-pf-primary/60"
                : ""
            }`}
          >
            <div className="pf-admin-list-main">
              <strong>
                {c.name}
                {c.active === false ? <span className="ml-2 text-xs font-normal text-pf-danger">(Inactivo)</span> : null}
              </strong>
              <span>{[c.phone, c.taxId, c.address].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {c.defaultPriceTier != null ? <span className="pf-admin-chip">Precio {c.defaultPriceTier}</span> : null}
              {c.defaultTerms && c.defaultTerms !== "CONTADO" ? (
                <span className="pf-admin-chip">{saleTermsLabel(c.defaultTerms)}</span>
              ) : null}
              {c.creditLimit && c.creditLimit > 0 ? (
                <span className="pf-admin-chip">Límite {formatMoney(sym, c.creditLimit)}</span>
              ) : null}
              {c.taxExempt ? (
                <span className="rounded-full bg-pf-info-soft px-2 py-0.5 text-[11px] font-semibold text-pf-info">
                  Exonerado SAR
                </span>
              ) : null}
              <Button type="button" variant="secondary" className="min-h-9" onClick={() => openEdit(c)}>
                <Pencil className="h-4 w-4" aria-hidden />
                Editar
              </Button>
              {admin && !isGenericCustomerName(c.name) ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTarget(c);
                  }}
                  title="Eliminar o desactivar cliente"
                  aria-label={`Eliminar ${c.name}`}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                >
                  <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                </button>
              ) : null}
            </div>
          </div>
        ))}
        {filteredList.length === 0 ? (
          <div className="pf-admin-empty">
            <strong>{list.length === 0 ? "Todavía no hay clientes" : "No encontramos ese cliente"}</strong>
            <span>
              {list.length === 0
                ? "Agregá el primer cliente para usarlo en ventas y crédito."
                : "Pruebe con otro nombre, teléfono, RTN o código."}
            </span>
            {admin && list.length === 0 ? <ExcelImportButton kind="customers" onImported={load} className="mt-3" /> : null}
          </div>
        ) : null}
      </section>

      <Modal open={openNew} title="Nuevo cliente" onClose={() => setOpenNew(false)} wide maxWidthClass="sm:max-w-xl">
        {formFields(false)}
        {err ? (
          <p className="mt-3 text-sm text-pf-danger" role="alert">
            {err}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2 border-t border-pf-border pt-4">
          <Button variant="secondary" type="button" onClick={() => setOpenNew(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void saveNew()} disabled={!form.name.trim()}>
            Guardar
          </Button>
        </div>
      </Modal>

      <Modal
        open={editing != null}
        title={editing ? `Editar: ${editing.name}` : "Editar"}
        onClose={() => setEditing(null)}
        wide
        maxWidthClass="sm:max-w-xl"
      >
        {formFields(true)}
        {err ? (
          <p className="mt-3 text-sm text-pf-danger" role="alert">
            {err}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2 border-t border-pf-border pt-4">
          <Button variant="secondary" type="button" onClick={() => setEditing(null)}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void saveEdit()} disabled={!form.name.trim()}>
            Guardar
          </Button>
        </div>
      </Modal>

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
