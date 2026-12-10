import { AlertTriangle, CheckCircle2, Eraser, Save, SaveAll } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { handleEnterFieldNav } from "../lib/formFieldNav";
import { Button, Field, Input, Modal, Select } from "./ui";
import type { Supplier } from "../types";

const SUPPLIER_FIELD_ORDER = [
  "supplier-modal-name",
  "supplier-modal-taxId",
  "supplier-modal-phone",
  "supplier-modal-email",
  "supplier-modal-address",
  "supplier-modal-defaultTerms",
  "supplier-modal-creditLimit",
] as const;

const SUPPLIER_SAVE_SELECTOR = "#supplier-modal-save";
const COMPACT_CTRL = "md:!min-h-[38px] md:!py-1.5 md:!px-2.5 md:text-sm";
const NO_SPIN =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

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

function supplierToForm(s: Supplier): SupplierFormState {
  return {
    name: s.name,
    phone: s.phone ?? "",
    email: s.email ?? "",
    taxId: s.taxId ?? "",
    address: s.address ?? "",
    creditLimit: String(s.creditLimit ?? 0),
    defaultTerms: (s.defaultTerms ?? "").toUpperCase() === "CREDITO" ? "CREDITO" : "CONTADO",
    active: s.active !== false,
  };
}

export type SupplierModalProps = {
  open: boolean;
  onClose: () => void;
  existingSupplier?: Supplier | null;
  onSaved: (supplier: Supplier) => void;
  allowSaveAndNew?: boolean;
};

export function SupplierModal({
  open,
  onClose,
  existingSupplier = null,
  onSaved,
  allowSaveAndNew = false,
}: SupplierModalProps) {
  const { token, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";

  const [form, setForm] = useState<SupplierFormState>(EMPTY_FORM);
  const [err, setErr] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setErr("");
    setSavedNotice("");
    setForm(existingSupplier ? supplierToForm(existingSupplier) : EMPTY_FORM);
  }, [open, existingSupplier]);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById("supplier-modal-name") as HTMLInputElement | null;
      el?.focus({ preventScroll: true });
      el?.select();
    }, 40);
    return () => window.clearTimeout(t);
  }, [open]);

  function clearForm() {
    setErr("");
    setSavedNotice("");
    setForm(existingSupplier ? supplierToForm(existingSupplier) : EMPTY_FORM);
    window.setTimeout(() => document.getElementById("supplier-modal-name")?.focus(), 20);
  }

  async function save(mode: "close" | "new" = "close") {
    if (!token) return;
    setErr("");
    setSavedNotice("");

    const name = form.name.trim();
    if (!name) {
      setErr("Ingrese el nombre del proveedor.");
      window.setTimeout(() => document.getElementById("supplier-modal-name")?.focus(), 20);
      return;
    }

    const rawCredit = form.creditLimit.trim() === "" ? 0 : Number(form.creditLimit);
    if (!Number.isFinite(rawCredit) || rawCredit < 0) {
      setErr("El límite de crédito debe ser mayor o igual a cero.");
      return;
    }

    setSaving(true);
    try {
      if (existingSupplier) {
        const updated = await apiFetch<Supplier>(`/api/suppliers/${existingSupplier.id}`, {
          method: "PATCH",
          body: JSON.stringify({
            name,
            phone: form.phone.trim() || null,
            email: form.email.trim() || null,
            taxId: form.taxId.trim() || null,
            address: form.address.trim() || null,
            creditLimit: rawCredit,
            defaultTerms: form.defaultTerms,
            active: form.active,
          }),
          token,
        });
        onSaved(updated);
        onClose();
      } else {
        const created = await apiFetch<Supplier>("/api/suppliers", {
          method: "POST",
          body: JSON.stringify({
            name,
            phone: form.phone.trim() || undefined,
            email: form.email.trim() || undefined,
            taxId: form.taxId.trim() || undefined,
            address: form.address.trim() || undefined,
            creditLimit: rawCredit,
            defaultTerms: form.defaultTerms,
            active: true,
          }),
          token,
        });
        onSaved(created);
        if (mode === "new" && allowSaveAndNew) {
          setForm(EMPTY_FORM);
          setSavedNotice(`Guardado: ${created.name}`);
          window.setTimeout(() => document.getElementById("supplier-modal-name")?.focus(), 25);
        } else {
          onClose();
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al guardar proveedor");
    } finally {
      setSaving(false);
    }
  }

  const title = existingSupplier
    ? `Editar proveedor — ${existingSupplier.name}`
    : "Nuevo proveedor";

  const footer = (
    <div className="space-y-2">
      {err ? (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-pf-danger/30 bg-pf-danger-soft/70 px-3 py-2 text-sm font-medium text-pf-danger"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          <span>{err}</span>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            type="button"
            variant="ghost"
            className="min-h-10 gap-1.5 px-3 text-sm"
            onClick={clearForm}
            disabled={saving}
          >
            <Eraser className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {existingSupplier ? "Restablecer" : "Limpiar"}
          </Button>
          {savedNotice ? (
            <span
              role="status"
              className="inline-flex items-center gap-1.5 rounded-full bg-pf-success-soft px-3 py-1 text-xs font-semibold text-pf-success"
            >
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
              {savedNotice}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button type="button" variant="secondary" className="min-h-10" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          {!existingSupplier && allowSaveAndNew ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 gap-1.5"
              onClick={() => void save("new")}
              disabled={saving || !form.name.trim()}
            >
              <SaveAll className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Guardar y nuevo
            </Button>
          ) : null}
          <Button
            id="supplier-modal-save"
            type="button"
            className="min-h-10 gap-1.5"
            onClick={() => void save("close")}
            disabled={saving || !form.name.trim()}
          >
            <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {saving ? "Guardando…" : existingSupplier ? "Guardar cambios" : "Guardar y cerrar"}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <Modal open={open} title={title} onClose={onClose} footer={footer} wide maxWidthClass="sm:max-w-2xl">
      <div className="space-y-3">
        <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
          <h3 className="text-sm font-semibold text-pf-text">Datos del proveedor</h3>
          <div className="mt-2 grid gap-2.5 sm:grid-cols-12">
            <Field compact label="Nombre o razón social *" className="sm:col-span-8">
              <Input
                id="supplier-modal-name"
                className={COMPACT_CTRL}
                autoFocus
                placeholder="Ej. Distribuidora Centro S.A."
                value={form.name}
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-name", SUPPLIER_SAVE_SELECTOR)
                }
              />
            </Field>
            <Field compact label="RTN / ID fiscal" className="sm:col-span-4">
              <Input
                id="supplier-modal-taxId"
                className={`${COMPACT_CTRL} font-mono`}
                placeholder="Opcional"
                value={form.taxId}
                onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-taxId", SUPPLIER_SAVE_SELECTOR)
                }
              />
            </Field>
            <Field compact label="Teléfono" className="sm:col-span-6">
              <Input
                id="supplier-modal-phone"
                className={COMPACT_CTRL}
                placeholder="Ej. 2234-5678"
                value={form.phone}
                onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-phone", SUPPLIER_SAVE_SELECTOR)
                }
              />
            </Field>
            <Field compact label="Correo electrónico" className="sm:col-span-6">
              <Input
                id="supplier-modal-email"
                type="email"
                className={COMPACT_CTRL}
                placeholder="ventas@proveedor.com"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-email", SUPPLIER_SAVE_SELECTOR)
                }
              />
            </Field>
            <Field compact label="Dirección" className="sm:col-span-12">
              <Input
                id="supplier-modal-address"
                className={COMPACT_CTRL}
                placeholder="Ciudad, dirección o referencia…"
                value={form.address}
                onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-address", SUPPLIER_SAVE_SELECTOR)
                }
              />
            </Field>
          </div>
        </section>

        <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
          <h3 className="text-sm font-semibold text-pf-text">Condiciones comerciales</h3>
          <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
            <Field compact label="Condición de compra por defecto">
              <Select
                id="supplier-modal-defaultTerms"
                className={COMPACT_CTRL}
                value={form.defaultTerms}
                onChange={(e) =>
                  setForm((f) => ({ ...f, defaultTerms: e.target.value as "CONTADO" | "CREDITO" }))
                }
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-defaultTerms", SUPPLIER_SAVE_SELECTOR)
                }
              >
                <option value="CONTADO">Contado</option>
                <option value="CREDITO">Crédito</option>
              </Select>
            </Field>
            <Field compact label={`Límite de crédito (${sym}, 0 = sin límite)`}>
              <Input
                id="supplier-modal-creditLimit"
                type="number"
                step="any"
                min={0}
                className={`${COMPACT_CTRL} text-right font-medium tabular-nums ${NO_SPIN}`}
                value={form.creditLimit}
                onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, SUPPLIER_FIELD_ORDER, "supplier-modal-creditLimit", SUPPLIER_SAVE_SELECTOR)
                }
              />
            </Field>
          </div>

          {existingSupplier ? (
            <div className="mt-2.5 border-t border-pf-border-soft pt-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-pf-text-secondary">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                  className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                />
                <span>Proveedor activo en directorio</span>
              </label>
            </div>
          ) : null}
        </section>
      </div>
    </Modal>
  );
}
