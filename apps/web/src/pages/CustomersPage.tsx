import { Pencil, Search, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ExcelImportButton } from "../components/ExcelImportButton";
import {
  Button,
  Field,
  Input,
  Modal,
  Select,
  Textarea,
} from "../components/ui";
import type { Customer } from "../types";
import "./admin-workspace.css";

const tierOptions = [
  { value: "", label: "Predeterminada de la venta" },
  { value: "1", label: "Lista 1" },
  { value: "2", label: "Lista 2" },
  { value: "3", label: "Lista 3" },
  { value: "4", label: "Lista 4" },
];

export function CustomersPage() {
  const { token, user } = useAuth();
  const admin = user?.role === "admin";
  const [list, setList] = useState<Customer[]>([]);
  const [openNew, setOpenNew] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [form, setForm] = useState({
    code: "",
    name: "",
    phone: "",
    taxId: "",
    address: "",
    notes: "",
    defaultPriceTier: "" as "" | "1" | "2" | "3" | "4",
  });
  const [err, setErr] = useState("");
  const [query, setQuery] = useState("");

  function load() {
    if (!token) return;
    apiFetch<Customer[]>("/api/customers", { token }).then(setList);
  }

  useEffect(() => {
    load();
  }, [token]);

  const [selectedIdx, setSelectedIdx] = useState<number>(-1);

  const filteredList = list.filter((c) => {
    const q = query.trim().toLocaleLowerCase();
    if (!q) return true;
    return [c.name, c.code, c.phone, c.taxId, c.address]
      .filter(Boolean)
      .some((v) => String(v).toLocaleLowerCase().includes(q));
  });

  function resetForm() {
    setForm({
      code: "",
      name: "",
      phone: "",
      taxId: "",
      address: "",
      notes: "",
      defaultPriceTier: "",
    });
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
        c.defaultPriceTier != null &&
        c.defaultPriceTier >= 1 &&
        c.defaultPriceTier <= 4
          ? (String(Math.trunc(c.defaultPriceTier)) as "1" | "2" | "3" | "4")
          : "",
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
          defaultPriceTier:
            form.defaultPriceTier === "" ? null : Number(form.defaultPriceTier),
        }),
        token,
      });
      setOpenNew(false);
      resetForm();
      load();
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
          defaultPriceTier:
            form.defaultPriceTier === "" ? null : Number(form.defaultPriceTier),
        }),
        token,
      });
      setEditing(null);
      resetForm();
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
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
    <div className="pf-admin-page space-y-5 pf-safe-page">
      <div className="pf-admin-heading">
        <div>
          <h1>Clientes</h1>
          <p>Directorio de clientes para facturación, crédito y listas de precio.</p>
        </div>
        <div className="flex w-full flex-wrap items-center justify-end gap-2.5 sm:w-auto">
          {admin && list.length > 0 ? <ExcelImportButton kind="customers" variant="link" onImported={load} /> : null}
          <Button
            type="button"
            onClick={openCreate}
            title="Nuevo cliente (Alt+N)"
            className="min-h-11 w-full shrink-0 sm:w-auto"
          >
            <UserPlus
              className="h-5 w-5 shrink-0 sm:h-4 sm:w-4"
              strokeWidth={2}
              aria-hidden
            />
            Nuevo cliente
          </Button>
        </div>
      </div>
      <section className="pf-admin-surface">
        <div className="pf-admin-surface-head">
          <div>
            <h2>Directorio</h2>
            <p>
              {query.trim()
                ? `${filteredList.length} de ${list.length} ${list.length === 1 ? "cliente" : "clientes"}`
                : `${list.length} ${list.length === 1 ? "cliente" : "clientes"}`}
            </p>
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
            className={`pf-admin-list-row cursor-pointer ${
              idx === selectedIdx
                ? "bg-pf-primary-soft shadow-[inset_4px_0_0_0_var(--pf-primary)] ring-1 ring-inset ring-pf-primary/60"
                : ""
            }`}
          >
            <div className="pf-admin-list-main">
              <strong>{c.name}</strong>
              <span>{[c.phone, c.taxId, c.address].filter(Boolean).join(" · ")}</span>
            </div>
            <div className="flex items-center gap-2">
              {/* Solo se marca lo que se aparta del comportamiento normal. */}
              {c.defaultPriceTier != null ? (
                <span className="pf-admin-chip">Precio {c.defaultPriceTier}</span>
              ) : null}
              <Button
                type="button"
                variant="secondary"
                className="min-h-9"
                onClick={() => openEdit(c)}
              >
                <Pencil className="h-4 w-4" aria-hidden />
                Editar
              </Button>
            </div>
          </div>
        ))}
        {filteredList.length === 0 ? (
          <div className="pf-admin-empty">
            <strong>
              {list.length === 0
                ? "Todavía no hay clientes"
                : "No encontramos ese cliente"}
            </strong>
            <span>
              {list.length === 0
                ? "Agregá el primer cliente para usarlo en ventas y crédito."
                : "Pruebe con otro nombre, teléfono, RTN o código."}
            </span>
            {admin && list.length === 0 ? <ExcelImportButton kind="customers" onImported={load} className="mt-3" /> : null}
          </div>
        ) : null}
      </section>

      <Modal
        open={openNew}
        title="Nuevo cliente"
        onClose={() => setOpenNew(false)}
        wide
        maxWidthClass="sm:max-w-xl"
      >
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
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </Field>
          <Field label="RTN / ID fiscal">
            <Input
              value={form.taxId}
              onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))}
            />
          </Field>
          <Field label="Dirección" className="sm:col-span-2">
            <Input
              value={form.address}
              onChange={(e) =>
                setForm((f) => ({ ...f, address: e.target.value }))
              }
            />
          </Field>
          <Field label="Lista de precio por defecto">
            <Select
              value={form.defaultPriceTier}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  defaultPriceTier: e.target.value as typeof f.defaultPriceTier,
                }))
              }
            >
              {tierOptions.map((o) => (
                <option key={o.value || "none"} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Código (opc.)">
            <Input
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
              placeholder="Auto"
              className="font-mono"
            />
          </Field>
          <Field label="Notas" className="sm:col-span-2">
            <Textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </Field>
        </div>
        {err ? (
          <p className="text-sm text-pf-danger mt-3" role="alert">
            {err}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2 border-t border-pf-border pt-4">
          <Button
            variant="secondary"
            type="button"
            onClick={() => setOpenNew(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={() => void saveNew()}
            disabled={!form.name.trim()}
          >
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
            <Input
              value={form.phone}
              onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            />
          </Field>
          <Field label="RTN / ID fiscal">
            <Input
              value={form.taxId}
              onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))}
            />
          </Field>
          <Field label="Dirección" className="sm:col-span-2">
            <Input
              value={form.address}
              onChange={(e) =>
                setForm((f) => ({ ...f, address: e.target.value }))
              }
            />
          </Field>
          <Field label="Lista de precio por defecto">
            <Select
              value={form.defaultPriceTier}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  defaultPriceTier: e.target.value as typeof f.defaultPriceTier,
                }))
              }
            >
              {tierOptions.map((o) => (
                <option key={o.value || "none"} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Código">
            <Input
              value={form.code}
              onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))}
              className="font-mono"
            />
          </Field>
          <Field label="Notas" className="sm:col-span-2">
            <Textarea
              rows={2}
              value={form.notes}
              onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
            />
          </Field>
        </div>
        {err ? (
          <p className="text-sm text-pf-danger mt-3" role="alert">
            {err}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2 border-t border-pf-border pt-4">
          <Button
            variant="secondary"
            type="button"
            onClick={() => setEditing(null)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            onClick={() => void saveEdit()}
            disabled={!form.name.trim()}
          >
            Guardar
          </Button>
        </div>
      </Modal>
    </div>
  );
}
