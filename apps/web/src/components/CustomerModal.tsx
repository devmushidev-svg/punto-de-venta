import { AlertTriangle, CheckCircle2, Eraser, Save, SaveAll } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { handleEnterFieldNav } from "../lib/formFieldNav";
import { SALE_TERMS_OPTIONS } from "../lib/saleTerms";
import { Button, Field, Input, Modal, Select, Textarea } from "./ui";
import type { Customer } from "../types";

const CUSTOMER_FIELD_ORDER = [
  "customer-modal-name",
  "customer-modal-code",
  "customer-modal-taxId",
  "customer-modal-phone",
  "customer-modal-address",
  "customer-modal-priceTier",
  "customer-modal-defaultTerms",
  "customer-modal-creditLimit",
  "customer-modal-notes",
] as const;

const CUSTOMER_SAVE_SELECTOR = "#customer-modal-save";
const COMPACT_CTRL = "md:!min-h-[38px] md:!py-1.5 md:!px-2.5 md:text-sm";
const NO_SPIN =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none";

const TIER_OPTIONS = [
  { value: "", label: "Predeterminada de la venta" },
  { value: "1", label: "Lista 1 (principal)" },
  { value: "2", label: "Lista 2" },
  { value: "3", label: "Lista 3" },
  { value: "4", label: "Lista 4" },
] as const;

type CustomerFormState = {
  code: string;
  name: string;
  address: string;
  phone: string;
  taxId: string;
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
  address: "",
  phone: "",
  taxId: "",
  notes: "",
  defaultPriceTier: "",
  creditLimit: "0",
  defaultTerms: "CONTADO",
  taxExempt: false,
  active: true,
};

function customerToForm(c: Customer): CustomerFormState {
  return {
    code: c.code ?? "",
    name: c.name,
    address: c.address ?? "",
    phone: c.phone ?? "",
    taxId: c.taxId ?? "",
    notes: c.notes ?? "",
    defaultPriceTier:
      c.defaultPriceTier != null && c.defaultPriceTier >= 1 && c.defaultPriceTier <= 4
        ? (String(Math.trunc(c.defaultPriceTier)) as "1" | "2" | "3" | "4")
        : "",
    creditLimit: String(c.creditLimit ?? 0),
    defaultTerms: c.defaultTerms || "CONTADO",
    taxExempt: Boolean(c.taxExempt),
    active: c.active !== false,
  };
}

export type CustomerModalProps = {
  open: boolean;
  onClose: () => void;
  existingCustomerId?: string | null;
  initialValues?: Partial<Pick<CustomerFormState, "code" | "name" | "address" | "phone" | "taxId" | "notes">>;
  onSaved: (customer: Customer) => void;
  /** Muestra botón «Guardar y nuevo» al crear desde el directorio de clientes. */
  allowSaveAndNew?: boolean;
};

export function CustomerModal({
  open,
  onClose,
  existingCustomerId = null,
  initialValues,
  onSaved,
  allowSaveAndNew = false,
}: CustomerModalProps) {
  const { token, organization } = useAuth();
  const sym = organization?.currencySymbol ?? "L";

  const [form, setForm] = useState<CustomerFormState>(EMPTY_FORM);
  const [err, setErr] = useState("");
  const [savedNotice, setSavedNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || !token) return;
    setSavedNotice("");
    if (!existingCustomerId) {
      setForm({ ...EMPTY_FORM, ...initialValues });
      setErr("");
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setErr("");
    apiFetch<Customer>(`/api/customers/${existingCustomerId}`, { token })
      .then((c) => {
        if (!cancelled) setForm(customerToForm(c));
      })
      .catch((e) => {
        if (!cancelled) setErr(e instanceof Error ? e.message : "No se pudo cargar el cliente");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // initialValues solo se aplica al abrir el modal; omitirlo evita borrar texto si el padre re-renderiza.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, existingCustomerId, token]);

  useEffect(() => {
    if (!open || loading) return;
    const t = window.setTimeout(() => {
      const el = document.getElementById("customer-modal-name") as HTMLInputElement | null;
      el?.focus({ preventScroll: true });
      el?.select();
    }, 40);
    return () => window.clearTimeout(t);
  }, [open, loading]);

  function clearForm() {
    setErr("");
    setSavedNotice("");
    if (!existingCustomerId) {
      setForm(EMPTY_FORM);
      window.setTimeout(() => document.getElementById("customer-modal-name")?.focus(), 20);
      return;
    }
    if (!token) return;
    setLoading(true);
    apiFetch<Customer>(`/api/customers/${existingCustomerId}`, { token })
      .then((c) => setForm(customerToForm(c)))
      .catch((e) => setErr(e instanceof Error ? e.message : "Error al recargar"))
      .finally(() => setLoading(false));
  }

  async function save(mode: "close" | "new" = "close") {
    if (!token) return;
    setErr("");
    setSavedNotice("");

    const name = form.name.trim();
    if (!name) {
      setErr("Ingrese el nombre del cliente.");
      window.setTimeout(() => document.getElementById("customer-modal-name")?.focus(), 20);
      return;
    }

    const rawCredit = form.creditLimit.trim() === "" ? 0 : Number(form.creditLimit);
    if (!Number.isFinite(rawCredit) || rawCredit < 0) {
      setErr("El límite de crédito debe ser mayor o igual a cero.");
      return;
    }

    const commonCommercial = {
      defaultPriceTier: form.defaultPriceTier === "" ? null : Number(form.defaultPriceTier),
      creditLimit: rawCredit,
      defaultTerms: form.defaultTerms || "CONTADO",
      taxExempt: form.taxExempt,
    };

    setSaving(true);
    try {
      if (existingCustomerId) {
        const updated = await apiFetch<Customer>(`/api/customers/${existingCustomerId}`, {
          method: "PATCH",
          body: JSON.stringify({
            code: form.code.trim() || "0",
            name,
            address: form.address.trim() || null,
            phone: form.phone.trim() || null,
            taxId: form.taxId.trim() || null,
            notes: form.notes.trim() || null,
            ...commonCommercial,
            active: form.active,
          }),
          token,
        });
        onSaved(updated);
        onClose();
      } else {
        const created = await apiFetch<Customer>("/api/customers", {
          method: "POST",
          body: JSON.stringify({
            code: form.code.trim() || undefined,
            name,
            address: form.address.trim() || undefined,
            phone: form.phone.trim() || undefined,
            taxId: form.taxId.trim() || undefined,
            notes: form.notes.trim() || undefined,
            ...commonCommercial,
            active: true,
          }),
          token,
        });
        onSaved(created);
        if (mode === "new" && allowSaveAndNew) {
          setForm(EMPTY_FORM);
          setSavedNotice(`Guardado: ${created.name}`);
          window.setTimeout(() => document.getElementById("customer-modal-name")?.focus(), 25);
        } else {
          onClose();
        }
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error al guardar");
    } finally {
      setSaving(false);
    }
  }

  const title = existingCustomerId
    ? `Editar cliente${form.name ? ` — ${form.name}` : ""}`
    : "Nuevo cliente";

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
            onClick={() => void clearForm()}
            disabled={saving || loading}
          >
            <Eraser className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {existingCustomerId ? "Restablecer" : "Limpiar"}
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
          <Button type="button" variant="secondary" className="min-h-10" onClick={onClose} disabled={saving || loading}>
            Cancelar
          </Button>
          {!existingCustomerId && allowSaveAndNew ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 gap-1.5"
              onClick={() => void save("new")}
              disabled={saving || loading || !form.name.trim()}
            >
              <SaveAll className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Guardar y nuevo
            </Button>
          ) : null}
          <Button
            id="customer-modal-save"
            type="button"
            className="min-h-10 gap-1.5"
            onClick={() => void save("close")}
            disabled={saving || loading || !form.name.trim()}
          >
            <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {saving ? "Guardando…" : existingCustomerId ? "Guardar cambios" : "Guardar y cerrar"}
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <Modal open={open} title={title} onClose={onClose} footer={footer} wide maxWidthClass="sm:max-w-3xl">
      {loading ? (
        <div className="py-10 text-center text-sm text-pf-muted">Cargando datos del cliente…</div>
      ) : (
        <div className="space-y-3">
          {/* 1. IDENTIDAD Y CONTACTO */}
          <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
            <h3 className="text-sm font-semibold text-pf-text">Identidad y contacto</h3>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-12">
              <Field compact label="Nombre o razón social *" className="sm:col-span-8">
                <Input
                  id="customer-modal-name"
                  className={COMPACT_CTRL}
                  autoFocus
                  placeholder="Ej. Ferretería El Tornillo"
                  value={form.name}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  autoComplete="organization"
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-name", CUSTOMER_SAVE_SELECTOR)
                  }
                />
              </Field>
              <Field compact label={existingCustomerId ? "Código" : "Código (opc.)"} className="sm:col-span-4">
                <Input
                  id="customer-modal-code"
                  className={`${COMPACT_CTRL} font-mono`}
                  value={form.code}
                  onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
                  placeholder={existingCustomerId ? "" : "Automático"}
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-code", CUSTOMER_SAVE_SELECTOR)
                  }
                />
              </Field>

              <Field compact label="RTN / ID fiscal" className="sm:col-span-6">
                <Input
                  id="customer-modal-taxId"
                  className={`${COMPACT_CTRL} font-mono`}
                  placeholder="Ej. 08011990123456"
                  value={form.taxId}
                  onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))}
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-taxId", CUSTOMER_SAVE_SELECTOR)
                  }
                />
              </Field>
              <Field compact label="Teléfono" className="sm:col-span-6">
                <Input
                  id="customer-modal-phone"
                  className={COMPACT_CTRL}
                  placeholder="Ej. 9999-9999"
                  value={form.phone}
                  onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                  autoComplete="tel"
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-phone", CUSTOMER_SAVE_SELECTOR)
                  }
                />
              </Field>

              <Field compact label="Dirección" className="sm:col-span-12">
                <Input
                  id="customer-modal-address"
                  className={COMPACT_CTRL}
                  placeholder="Colonia, calle o referencia de entrega…"
                  value={form.address}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-address", CUSTOMER_SAVE_SELECTOR)
                  }
                />
              </Field>
            </div>
          </section>

          {/* 2. FACTURACIÓN Y CRÉDITO */}
          <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
            <h3 className="text-sm font-semibold text-pf-text">Facturación y crédito</h3>
            <div className="mt-2 grid gap-2.5 sm:grid-cols-3">
              <Field compact label="Lista de precio">
                <Select
                  id="customer-modal-priceTier"
                  className={COMPACT_CTRL}
                  value={form.defaultPriceTier}
                  onChange={(e) =>
                    setForm((f) => ({
                      ...f,
                      defaultPriceTier: e.target.value as CustomerFormState["defaultPriceTier"],
                    }))
                  }
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-priceTier", CUSTOMER_SAVE_SELECTOR)
                  }
                >
                  {TIER_OPTIONS.map((o) => (
                    <option key={o.value || "none"} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field compact label="Condición de pago">
                <Select
                  id="customer-modal-defaultTerms"
                  className={COMPACT_CTRL}
                  value={form.defaultTerms}
                  onChange={(e) => setForm((f) => ({ ...f, defaultTerms: e.target.value }))}
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-defaultTerms", CUSTOMER_SAVE_SELECTOR)
                  }
                >
                  {SALE_TERMS_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field compact label={`Límite de crédito (${sym})`}>
                <Input
                  id="customer-modal-creditLimit"
                  type="number"
                  step="any"
                  min={0}
                  placeholder="0 = sin límite"
                  className={`${COMPACT_CTRL} text-right font-medium tabular-nums ${NO_SPIN}`}
                  value={form.creditLimit}
                  onChange={(e) => setForm((f) => ({ ...f, creditLimit: e.target.value }))}
                  onKeyDown={(e) =>
                    handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-creditLimit", CUSTOMER_SAVE_SELECTOR)
                  }
                />
              </Field>
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-pf-border-soft pt-2.5">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-pf-text-secondary">
                <input
                  type="checkbox"
                  checked={form.taxExempt}
                  onChange={(e) => setForm((f) => ({ ...f, taxExempt: e.target.checked }))}
                  className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                />
                <span>Cliente exonerado de ISV (SAR)</span>
              </label>

              {existingCustomerId ? (
                <label className="flex cursor-pointer items-center gap-2 text-sm text-pf-text-secondary">
                  <input
                    type="checkbox"
                    checked={form.active}
                    onChange={(e) => setForm((f) => ({ ...f, active: e.target.checked }))}
                    className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                  />
                  <span>Cliente activo en directorio</span>
                </label>
              ) : null}
            </div>
          </section>

          {/* 3. NOTAS INTERNAS */}
          <section className="rounded-xl border border-pf-border bg-pf-surface-elevated px-3.5 py-3">
            <Field compact label="Notas internas (opcional)">
              <Textarea
                id="customer-modal-notes"
                rows={2}
                placeholder="Horario de entrega, contacto de compras, acuerdos de crédito…"
                value={form.notes}
                onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
                onKeyDown={(e) =>
                  handleEnterFieldNav(e, CUSTOMER_FIELD_ORDER, "customer-modal-notes", CUSTOMER_SAVE_SELECTOR, {
                    textarea: true,
                  })
                }
              />
            </Field>
          </section>
        </div>
      )}
    </Modal>
  );
}
