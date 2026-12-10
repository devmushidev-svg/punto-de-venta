import { CheckCircle2, FileSpreadsheet, Pencil, Search, Trash2, Warehouse } from "lucide-react";
import { useEffect, useState } from "react";
import { apiDownload, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { ExcelImportButton } from "../components/ExcelImportButton";
import { Button, Field, Input, Modal, Select } from "../components/ui";
import { formatMoney } from "../lib/format";
import type { Supplier } from "../types";
import "./admin-workspace.css";

type SupplierFormState = {
  name: string;
  phone: string;
  email: string;
  taxId: string;
  address: string;
  creditLimit: string;
  defaultTerms: "CONTADO" | "CREDITO";
  active: boolean;
};

const EMPTY_FORM: SupplierFormState = {
  name: "",
  phone: "",
  email: "",
  taxId: "",
  address: "",
  creditLimit: "0",
  defaultTerms: "CONTADO",
  active: true,
};

export function SuppliersPage() {
  const { token, user, organization } = useAuth();
  const admin = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";
  const [list, setList] = useState<Supplier[]>([]);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);
  const [form, setForm] = useState<SupplierFormState>(EMPTY_FORM);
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
    apiFetch<Supplier[]>("/api/suppliers", { token }).then(setList);
  }

  useEffect(() => {
    load();
  }, [token]);

  useEffect(() => {
    if (!admin) return;
    function onKey(e: KeyboardEvent) {
      if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "n" || e.key === "N")) {
        e.preventDefault();
        setEditing(null);
        setForm(EMPTY_FORM);
        setErr("");
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [admin]);

  const filteredList = list.filter((s) => {
    if (!showInactive && s.active === false) return false;
    const q = query.trim().toLocaleLowerCase();
    return (
      !q ||
      [s.name, s.phone, s.email, s.taxId, s.address]
        .filter(Boolean)
        .some((v) => String(v).toLocaleLowerCase().includes(q))
    );
  });

  function openNewModal() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setErr("");
    setOpen(true);
  }

  function openEditModal(s: Supplier) {
    setEditing(s);
    setForm({
      name: s.name,
      phone: s.phone ?? "",
      email: s.email ?? "",
      taxId: s.taxId ?? "",
      address: s.address ?? "",
      creditLimit: String(s.creditLimit ?? 0),
      defaultTerms: (s.defaultTerms ?? "").toUpperCase() === "CREDITO" ? "CREDITO" : "CONTADO",
      active: s.active !== false,
    });
    setErr("");
    setOpen(true);
  }

  async function save() {
    if (!token) return;
    setErr("");
    if (!form.name.trim()) {
      setErr("El nombre es obligatorio.");
      return;
    }
    const creditLimit = Math.max(0, Number(form.creditLimit) || 0);
    try {
      if (editing) {
        await apiFetch(`/api/suppliers/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name: form.name.trim(),
            phone: form.phone || null,
            email: form.email || null,
            taxId: form.taxId || null,
            address: form.address || null,
            creditLimit,
            defaultTerms: form.defaultTerms,
            active: form.active,
          }),
          token,
        });
        showToast("Proveedor actualizado.");
      } else {
        await apiFetch("/api/suppliers", {
          method: "POST",
          body: JSON.stringify({
            name: form.name.trim(),
            phone: form.phone || undefined,
            email: form.email || undefined,
            taxId: form.taxId || undefined,
            address: form.address || undefined,
            creditLimit,
            defaultTerms: form.defaultTerms,
            active: true,
          }),
          token,
        });
        showToast("Proveedor creado.");
      }
      setOpen(false);
      setEditing(null);
      setForm(EMPTY_FORM);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    }
  }

  async function confirmDelete(s: Supplier) {
    if (!token) return;
    setErr("");
    try {
      const res = await apiFetch<{ ok: boolean; deactivated?: boolean; message?: string }>(`/api/suppliers/${s.id}`, {
        method: "DELETE",
        token,
      });
      load();
      showToast(res.message ?? "Proveedor eliminado.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo eliminar el proveedor.");
    }
  }

  async function exportExcel() {
    if (!token) return;
    setExcelBusy(true);
    try {
      const blob = await apiDownload("/api/suppliers/export.xlsx", token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "proveedores.xlsx";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo exportar Excel.");
    } finally {
      setExcelBusy(false);
    }
  }

  const inactiveCount = list.filter((s) => s.active === false).length;

  return (
    <div className="pf-admin-page space-y-5 pf-safe-page">
      <div className="pf-admin-heading">
        <div>
          <h1>Proveedores</h1>
          <p>
            Directorio de proveedores para compras, pedidos, crédito y cuentas por pagar.
            {!admin ? " Solo un administrador puede registrar o editar proveedores." : ""}
          </p>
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
          {admin ? (
            <>
              {list.length > 0 ? <ExcelImportButton kind="suppliers" variant="link" onImported={load} /> : null}
              <Button
                type="button"
                onClick={openNewModal}
                title="Nuevo proveedor (Alt+N)"
                className="min-h-11 w-full shrink-0 sm:w-auto"
              >
                <Warehouse className="h-5 w-5 shrink-0 sm:h-4 sm:w-4" strokeWidth={2} aria-hidden />
                Nuevo proveedor
              </Button>
            </>
          ) : null}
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

      {err && !open ? (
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
                  ? `${filteredList.length} de ${list.length} ${list.length === 1 ? "proveedor" : "proveedores"}`
                  : `${list.length} ${list.length === 1 ? "proveedor" : "proveedores"}`}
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
              aria-label="Buscar proveedores"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nombre, teléfono, correo o RTN"
              autoFocus
            />
          </label>
        </div>
        {filteredList.map((s) => (
          <div key={s.id} className={`pf-admin-list-row ${s.active === false ? "opacity-60" : ""}`}>
            <div className="pf-admin-list-main">
              <strong>
                {s.name}
                {s.active === false ? <span className="ml-2 text-xs font-normal text-pf-danger">(Inactivo)</span> : null}
              </strong>
              <span>{[s.phone, s.email, s.taxId, s.address].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {s.defaultTerms && s.defaultTerms !== "CONTADO" ? (
                <span className="pf-admin-chip">Crédito</span>
              ) : null}
              {s.creditLimit && s.creditLimit > 0 ? (
                <span className="pf-admin-chip">Límite {formatMoney(sym, s.creditLimit)}</span>
              ) : null}
              {admin ? (
                <>
                  <Button type="button" variant="secondary" className="min-h-9" onClick={() => openEditModal(s)}>
                    <Pencil className="h-4 w-4" aria-hidden />
                    Editar
                  </Button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(s)}
                    title="Eliminar o desactivar proveedor"
                    aria-label={`Eliminar ${s.name}`}
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                  </button>
                </>
              ) : null}
            </div>
          </div>
        ))}
        {filteredList.length === 0 ? (
          <div className="pf-admin-empty">
            <strong>{list.length === 0 ? "Todavía no hay proveedores" : "No encontramos ese proveedor"}</strong>
            <span>
              {list.length === 0
                ? "Registre el primero para usarlo en compras y pedidos."
                : "Pruebe con otro nombre, teléfono, correo o RTN."}
            </span>
            {admin && list.length === 0 ? <ExcelImportButton kind="suppliers" onImported={load} className="mt-3" /> : null}
          </div>
        ) : null}
      </section>

      <Modal
        open={open && admin}
        title={editing ? `Editar proveedor: ${editing.name}` : "Nuevo proveedor"}
        onClose={() => {
          setOpen(false);
          setEditing(null);
        }}
        wide
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Nombre *" className="sm:col-span-2">
            <Input value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
          </Field>
          <Field label="Teléfono">
            <Input value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
          </Field>
          <Field label="Correo">
            <Input type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </Field>
          <Field label="RTN">
            <Input value={form.taxId} onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))} />
          </Field>
          <Field label="Condición de compra por defecto">
            <Select
              value={form.defaultTerms}
              onChange={(e) => setForm((f) => ({ ...f, defaultTerms: e.target.value as "CONTADO" | "CREDITO" }))}
            >
              <option value="CONTADO">Contado</option>
              <option value="CREDITO">Crédito</option>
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
          <Field label="Dirección" className="sm:col-span-2">
            <Input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} />
          </Field>
          {editing ? (
            <label className="flex cursor-pointer items-center gap-2 text-sm text-pf-text-secondary sm:col-span-2">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
              />
              <span>Proveedor activo</span>
            </label>
          ) : null}
        </div>
        {err ? <p className="mt-2 text-sm text-pf-danger">{err}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={() => setOpen(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void save()} disabled={!form.name.trim()}>
            Guardar
          </Button>
        </div>
      </Modal>

      <ConfirmDialog
        open={deleteTarget != null}
        title="¿Eliminar proveedor?"
        confirmLabel="Eliminar"
        onConfirm={() => {
          if (deleteTarget) void confirmDelete(deleteTarget);
        }}
        onClose={() => setDeleteTarget(null)}
      >
        ¿Eliminar a <strong>{deleteTarget?.name}</strong>? Si ya tiene compras, pedidos o productos asociados, se
        desactivará para conservar el historial.
      </ConfirmDialog>
    </div>
  );
}
