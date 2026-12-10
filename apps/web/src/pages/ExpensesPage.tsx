import { BookOpen, Plus, Receipt, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import { Button, Field, Input, Modal, Select } from "../components/ui";
import { formatDate, formatMoney } from "../lib/format";
import { localDateInputValue } from "../lib/dateOnly";
import type { ExpenseRow } from "../types";
import "./admin-workspace.css";

type ExpenseBookRow = {
  id: string;
  name: string;
  categories: { id: string; name: string }[];
};

type CashSessionStatus = { id: string } | null;

const CATEGORIES = [
  { value: "Servicios públicos", label: "Servicios públicos" },
  { value: "Alquiler", label: "Alquiler" },
  { value: "Nómina", label: "Nómina" },
  { value: "Transporte / flete", label: "Transporte / flete" },
  { value: "Mantenimiento", label: "Mantenimiento" },
  { value: "Oficina / insumos", label: "Oficina / insumos" },
  { value: "Marketing", label: "Marketing" },
  { value: "Otros", label: "Otros" },
] as const;

const PAYMENT_METHOD_OPTIONS = [
  { value: "EFECTIVO", label: "Efectivo (sale de caja)" },
  { value: "TRANSFERENCIA", label: "Transferencia bancaria" },
  { value: "TARJETA", label: "Tarjeta" },
  { value: "DEPOSITO", label: "Depósito bancario" },
  { value: "CHEQUE", label: "Cheque" },
] as const;

function paymentMethodBadge(method?: string): string {
  switch ((method ?? "EFECTIVO").toUpperCase()) {
    case "TRANSFERENCIA":
      return "Transferencia";
    case "TARJETA":
      return "Tarjeta";
    case "DEPOSITO":
      return "Depósito";
    case "CHEQUE":
      return "Cheque";
    default:
      return "Efectivo";
  }
}

function startEndOfTodayISO() {
  const t = new Date();
  const start = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 0, 0, 0, 0);
  const end = new Date(t.getFullYear(), t.getMonth(), t.getDate(), 23, 59, 59, 999);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function ExpensesPage() {
  const { token, user, organization } = useAuth();
  const navigate = useNavigate();
  const canView =
    user?.role === "admin" ||
    hasPermission(user, PERMISSION_KEYS.EXPENSES_VIEW) ||
    hasPermission(user, PERMISSION_KEYS.EXPENSES_RECORD);
  const canRegister = hasPermission(user, PERMISSION_KEYS.EXPENSES_RECORD);
  /** Libros y categorías son configuración: solo administrador. */
  const isAdmin = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";
  const [list, setList] = useState<ExpenseRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [category, setCategory] = useState<string>(CATEGORIES[0].value);
  const [expenseBooks, setExpenseBooks] = useState<ExpenseBookRow[]>([]);
  const [bookId, setBookId] = useState("");
  const [expenseCategoryId, setExpenseCategoryId] = useState("");
  /** Libro elegido en el modal "Libros y categorías" (independiente del formulario de gasto). */
  const [structureBookId, setStructureBookId] = useState("");
  const [newBookName, setNewBookName] = useState("");
  const [newCategoryName, setNewCategoryName] = useState("");
  const [structureBusy, setStructureBusy] = useState(false);
  const [booksModalOpen, setBooksModalOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<string>("EFECTIVO");
  const [paymentReference, setPaymentReference] = useState("");
  const [expenseDate, setExpenseDate] = useState(() => localDateInputValue());
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [cashSessionChecked, setCashSessionChecked] = useState(false);
  const [cashSessionOpen, setCashSessionOpen] = useState(false);

  const load = useCallback(async () => {
    if (!token || !canView) return;
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", new Date(from + "T00:00:00").toISOString());
      if (to) q.set("to", new Date(to + "T23:59:59").toISOString());
      if (categoryFilter.trim()) q.set("category", categoryFilter.trim());
      const qs = q.toString();
      const data = await apiFetch<ExpenseRow[]>(`/api/expenses${qs ? `?${qs}` : ""}`, { token });
      setList(data);
    } catch {
      setList([]);
    } finally {
      setLoading(false);
    }
  }, [token, canView, from, to, categoryFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadBooks = useCallback(async () => {
    if (!token || !canView) return;
    try {
      const data = await apiFetch<ExpenseBookRow[]>("/api/expense-books", { token });
      setExpenseBooks(data);
    } catch {
      setExpenseBooks([]);
    }
  }, [token, canView]);

  useEffect(() => {
    void loadBooks();
  }, [loadBooks]);

  const refreshCashSession = useCallback(async () => {
    if (!token || !canRegister) {
      setCashSessionChecked(true);
      return;
    }
    setCashSessionChecked(false);
    try {
      const session = await apiFetch<CashSessionStatus>("/api/cash-sessions/current", { token });
      setCashSessionOpen(Boolean(session));
    } catch {
      setCashSessionOpen(false);
    } finally {
      setCashSessionChecked(true);
    }
  }, [token, canRegister]);

  useEffect(() => {
    void refreshCashSession();
  }, [refreshCashSession]);

  const needsCash = paymentMethod === "EFECTIVO";
  const cashRequiredBlocked = canRegister && needsCash && cashSessionChecked && !cashSessionOpen;
  const cashRequiredLoading = canRegister && needsCash && !cashSessionChecked;

  async function submit() {
    if (!token || !canRegister) return;
    setErr("");
    if (cashRequiredLoading || cashRequiredBlocked) {
      setErr("Abra una caja antes de registrar gastos en efectivo (o cambie la forma de pago).");
      return;
    }
    if (bookId && !expenseCategoryId) {
      setErr("Elija una categoría del libro administrativo.");
      return;
    }
    const a = Number(amount);
    if (!Number.isFinite(a) || a <= 0) {
      setErr("Indique un monto válido mayor a cero.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/expenses", {
        method: "POST",
        body: JSON.stringify({
          category,
          bookId: bookId || undefined,
          categoryId: bookId ? expenseCategoryId : undefined,
          amount: a,
          paymentMethod,
          paymentReference: paymentMethod !== "EFECTIVO" ? paymentReference.trim() || undefined : undefined,
          expenseDate: expenseDate ? new Date(expenseDate + "T12:00:00").toISOString() : undefined,
          notes: notes.trim() || undefined,
        }),
        token,
      });
      setAmount("");
      setPaymentReference("");
      setNotes("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function addBook() {
    if (!token || !isAdmin) return;
    const n = newBookName.trim();
    if (!n) {
      setErr("Indique el nombre del libro.");
      return;
    }
    setStructureBusy(true);
    setErr("");
    try {
      await apiFetch("/api/expense-books", {
        method: "POST",
        body: JSON.stringify({ name: n }),
        token,
      });
      setNewBookName("");
      await loadBooks();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setStructureBusy(false);
    }
  }

  async function addCategoryToBook() {
    if (!token || !isAdmin || !structureBookId) return;
    const n = newCategoryName.trim();
    if (!n) {
      setErr("Indique el nombre de la categoría.");
      return;
    }
    setStructureBusy(true);
    setErr("");
    try {
      await apiFetch(`/api/expense-books/${structureBookId}/categories`, {
        method: "POST",
        body: JSON.stringify({ name: n }),
        token,
      });
      setNewCategoryName("");
      await loadBooks();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setStructureBusy(false);
    }
  }

  const categoriesForBook = expenseBooks.find((b) => b.id === bookId)?.categories ?? [];
  const visibleTotal = list.reduce((sum, row) => sum + row.amount, 0);

  if (!canView) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="pf-admin-page space-y-5 pf-safe-page">
      <div className="pf-admin-heading">
        <div>
          <h1>Gastos</h1>
          <p>Registre salidas operativas desde caja y consulte el historial por fecha o categoría.</p>
        </div>
        <div className="pf-admin-heading-actions">
          {isAdmin ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-10 shrink-0"
              onClick={() => setBooksModalOpen(true)}
            >
              <BookOpen className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Libros y categorías
            </Button>
          ) : null}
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
      </div>

      {/* Resumen + Espacio 2 columnas (Listado a la izquierda · Registrar gasto fijo a la derecha) */}
      <div
        className={`grid grid-cols-1 items-start gap-5 ${
          canRegister ? "lg:grid-cols-[minmax(0,1fr)_360px]" : ""
        }`}
      >
        {/* COLUMNA IZQUIERDA: Filtros + Historial visible de inmediato */}
        <section className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-pf-border bg-pf-surface-elevated shadow-[var(--pf-shadow-card)] lg:min-h-[520px]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-pf-border bg-pf-surface-soft/70 px-4 py-3.5 sm:px-5">
            <div>
              <span className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
                {categoryFilter ? `Gastado en ${categoryFilter}` : "Gastado en el periodo"}
              </span>
              <div className="mt-0.5 flex items-baseline gap-2.5">
                <span className="text-2xl font-bold tabular-nums tracking-tight text-pf-text">
                  {formatMoney(sym, visibleTotal)}
                </span>
                <span className="text-xs font-medium text-pf-text-tertiary">
                  · {list.length} {list.length === 1 ? "gasto" : "gastos"}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col text-xs font-semibold text-pf-text-secondary">
                Desde
                <Input
                  type="date"
                  className="mt-1 !min-h-9 w-[138px] px-2.5 text-xs"
                  value={from}
                  onChange={(e) => setFrom(e.target.value)}
                />
              </label>
              <label className="flex flex-col text-xs font-semibold text-pf-text-secondary">
                Hasta
                <Input
                  type="date"
                  className="mt-1 !min-h-9 w-[138px] px-2.5 text-xs"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                />
              </label>
              <label className="flex flex-col text-xs font-semibold text-pf-text-secondary">
                Categoría
                <Select
                  className="mt-1 !min-h-9 w-[150px] px-2.5 text-xs"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="">Todas</option>
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </label>
              <Button
                type="button"
                variant="secondary"
                className="!min-h-9 px-3 text-xs"
                onClick={() => {
                  const { start, end } = startEndOfTodayISO();
                  setFrom(start.slice(0, 10));
                  setTo(end.slice(0, 10));
                }}
              >
                Hoy
              </Button>
            </div>
          </div>

          {/* Vista móvil */}
          <div className="sm:hidden">
            {loading ? (
              <p className="p-6 text-center text-sm text-pf-muted">Cargando…</p>
            ) : list.length === 0 ? (
              <p className="p-8 text-center text-sm text-pf-muted">Sin gastos en el rango.</p>
            ) : (
              <div className="divide-y divide-pf-border" role="list" aria-label="Gastos registrados">
                {list.map((r) => (
                  <article key={r.id} className="space-y-2 p-4" role="listitem">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-bold text-pf-text">{r.expenseCategory?.name ?? r.category}</p>
                        <p className="mt-0.5 text-xs text-pf-text-tertiary">
                          {formatDate(r.expenseDate)} · {paymentMethodBadge(r.paymentMethod)}
                          {r.paymentReference ? ` (${r.paymentReference})` : ""} · {r.user.displayName}
                        </p>
                      </div>
                      <p className="shrink-0 text-base font-bold tabular-nums text-pf-text">
                        {formatMoney(sym, r.amount)}
                      </p>
                    </div>
                    {r.notes ? <p className="text-xs text-pf-text-secondary">{r.notes}</p> : null}
                  </article>
                ))}
              </div>
            )}
          </div>

          {/* Vista escritorio */}
          <div className="hidden flex-1 overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-pf-border bg-pf-surface-soft text-left text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Forma de pago</th>
                  <th className="px-4 py-3">Notas</th>
                  <th className="px-4 py-3">Usuario</th>
                  <th className="px-4 py-3 text-right">Monto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-pf-border-soft">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-pf-muted">
                      Cargando…
                    </td>
                  </tr>
                ) : list.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-10 text-center text-pf-muted">
                      Sin gastos registrados en el periodo seleccionado.
                    </td>
                  </tr>
                ) : (
                  list.map((r) => (
                    <tr key={r.id} className="transition-colors hover:bg-pf-surface-soft">
                      <td className="whitespace-nowrap px-4 py-3 text-pf-text-secondary">
                        {formatDate(r.expenseDate)}
                      </td>
                      <td className="px-4 py-3">
                        <span className="block font-semibold text-pf-text">
                          {r.expenseCategory?.name ?? r.category}
                        </span>
                        {r.book?.name ? (
                          <span className="block text-xs text-pf-text-tertiary">{r.book.name}</span>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span className="inline-flex rounded-full bg-pf-surface px-2.5 py-0.5 text-xs font-semibold text-pf-text-secondary">
                          {paymentMethodBadge(r.paymentMethod)}
                        </span>
                        {r.paymentReference ? (
                          <span className="mt-0.5 block font-mono text-[11px] text-pf-muted">{r.paymentReference}</span>
                        ) : null}
                      </td>
                      <td className="max-w-[220px] truncate px-4 py-3 text-pf-text-tertiary" title={r.notes ?? ""}>
                        {r.notes ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-pf-text-tertiary">
                        {r.user.displayName}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right font-bold tabular-nums text-pf-text">
                        {formatMoney(sym, r.amount)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* COLUMNA DERECHA: Formulario compacto de registro rápido */}
        {canRegister ? (
          <aside className="flex min-w-0 flex-col gap-4 rounded-2xl border border-pf-border bg-pf-surface-elevated p-4 shadow-[var(--pf-shadow-card)] sm:p-5 lg:sticky lg:top-[4.5rem]">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-pf-text">Registrar gasto</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  {needsCash
                    ? "Al pagar en efectivo se descuenta de la caja abierta."
                    : "Pagos por banco/tarjeta no descuentan efectivo de la gaveta."}
                </p>
              </div>
              <Receipt className="h-5 w-5 shrink-0 text-pf-primary-hover" strokeWidth={1.9} aria-hidden />
            </div>

            {cashRequiredLoading || cashRequiredBlocked ? (
              <div className="space-y-2.5 rounded-xl border border-pf-warning/40 bg-pf-warning-soft/55 p-3.5 text-xs">
                <p className="font-bold text-pf-text">
                  {cashRequiredLoading ? "Verificando caja abierta…" : "Caja requerida para registrar gastos"}
                </p>
                <p className="text-pf-text-secondary">
                  {cashRequiredLoading
                    ? "Revisando sesión de caja…"
                    : "Todo gasto sale de caja, por eso necesita una caja abierta."}
                </p>
                {cashRequiredBlocked ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button type="button" className="!min-h-9 px-3 text-xs" onClick={() => navigate("/caja")}>
                      Abrir caja
                    </Button>
                    <Button type="button" variant="secondary" className="!min-h-9 px-3 text-xs" onClick={() => void refreshCashSession()}>
                      Verificar
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : null}

            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              {expenseBooks.length > 0 ? (
                <Field
                  label="Libro administrativo (opc.)"
                  htmlFor="expense-book-select"
                  compact
                  labelAction={
                    isAdmin ? (
                      <button
                        type="button"
                        onClick={() => setBooksModalOpen(true)}
                        className="inline-flex items-center gap-0.5 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                      >
                        <Plus className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                        Nuevo
                      </button>
                    ) : undefined
                  }
                >
                  <Select
                    id="expense-book-select"
                    value={bookId}
                    onChange={(e) => {
                      if (e.target.value === "__ADD_NEW__") {
                        setBooksModalOpen(true);
                        return;
                      }
                      setBookId(e.target.value);
                      setExpenseCategoryId("");
                    }}
                    className="!min-h-10 text-sm"
                  >
                    <option value="">Categorías rápidas (sin libro)</option>
                    {expenseBooks.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                    {isAdmin ? <option value="__ADD_NEW__">＋ Crear libro o categoría…</option> : null}
                  </Select>
                </Field>
              ) : null}

              <Field
                label={bookId ? "Categoría del libro" : "Categoría"}
                htmlFor="expense-category-select"
                compact
                labelAction={
                  isAdmin && (bookId || expenseBooks.length === 0) ? (
                    <button
                      type="button"
                      onClick={() => {
                        if (bookId) setStructureBookId(bookId);
                        setBooksModalOpen(true);
                      }}
                      className="inline-flex items-center gap-0.5 text-xs font-semibold text-pf-primary-hover hover:underline underline-offset-2"
                    >
                      <Plus className="h-3 w-3" strokeWidth={2.2} aria-hidden />
                      {bookId ? "Nueva categoría" : "Crear libro"}
                    </button>
                  ) : undefined
                }
              >
                {bookId ? (
                  <Select
                    id="expense-category-select"
                    value={expenseCategoryId}
                    onChange={(e) => {
                      if (e.target.value === "__ADD_NEW__") {
                        setStructureBookId(bookId);
                        setBooksModalOpen(true);
                        return;
                      }
                      setExpenseCategoryId(e.target.value);
                    }}
                    className="!min-h-10 text-sm"
                  >
                    <option value="">Seleccionar categoría…</option>
                    {categoriesForBook.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    {isAdmin ? <option value="__ADD_NEW__">＋ Añadir nueva categoría…</option> : null}
                  </Select>
                ) : (
                  <Select
                    id="expense-category-select"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="!min-h-10 text-sm"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field label="Forma de pago" compact>
                <Select
                  value={paymentMethod}
                  onChange={(e) => {
                    setPaymentMethod(e.target.value);
                    setErr("");
                  }}
                  className="!min-h-10 text-sm"
                >
                  {PAYMENT_METHOD_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </Select>
              </Field>

              {paymentMethod !== "EFECTIVO" ? (
                <Field label="N° Referencia / Cheque (opc.)" compact>
                  <Input
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    placeholder="Ej. Transf. 847392 o Cheque #102"
                    className="!min-h-10 text-sm"
                  />
                </Field>
              ) : null}

              <Field label={`Monto (${sym}) *`} compact>
                <Input
                  autoFocus
                  inputMode="decimal"
                  type="number"
                  step="any"
                  min={0}
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
                      e.preventDefault();
                      document.getElementById("expense-notes-input")?.focus();
                    }
                  }}
                  placeholder="0.00"
                  className="!min-h-10 text-right text-base font-bold tabular-nums"
                />
              </Field>

              <Field label="Notas (opcional)" compact>
                <Input
                  id="expense-notes-input"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ej. Pago de luz o flete"
                  className="!min-h-10 text-sm"
                />
              </Field>

              <Field label="Fecha" compact>
                <Input
                  type="date"
                  value={expenseDate}
                  onChange={(e) => setExpenseDate(e.target.value)}
                  className="!min-h-10 text-sm"
                />
              </Field>

              {err ? (
                <p role="alert" className="rounded-lg border border-pf-danger/35 bg-pf-danger-soft px-3 py-2 text-xs font-semibold text-pf-danger">
                  {err}
                </p>
              ) : null}

              <Button
                type="submit"
                className="min-h-[48px] w-full text-sm font-bold"
                disabled={busy || cashRequiredLoading || cashRequiredBlocked}
              >
                <Receipt className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {busy ? "Guardando…" : "Guardar gasto"}
              </Button>
            </form>
          </aside>
        ) : null}
      </div>

      {/* Modal admin: Libros y categorías */}
      <Modal
        open={booksModalOpen}
        title="Libros y categorías de gastos"
        onClose={() => setBooksModalOpen(false)}
        maxWidthClass="sm:max-w-lg"
      >
        <div className="space-y-5">
          <p className="text-xs text-pf-text-tertiary">
            Configure libros administrativos para clasificar sus gastos con categorías personalizadas.
          </p>
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">Nuevo libro</p>
            <div className="flex gap-2">
              <Input
                value={newBookName}
                onChange={(e) => setNewBookName(e.target.value)}
                placeholder="Ej. Operaciones"
                className="!min-h-10 flex-1 text-sm"
              />
              <Button type="button" variant="secondary" className="!min-h-10 shrink-0" disabled={structureBusy} onClick={() => void addBook()}>
                Crear libro
              </Button>
            </div>
          </div>

          <div className="space-y-2 border-t border-pf-border pt-4">
            <p className="text-xs font-bold uppercase tracking-wide text-pf-text-tertiary">
              Agregar categoría a un libro
            </p>
            <Field label="Libro" compact>
              <Select
                value={structureBookId}
                onChange={(e) => setStructureBookId(e.target.value)}
                className="!min-h-10 text-sm"
              >
                <option value="">Elija un libro…</option>
                {expenseBooks.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex gap-2">
              <Input
                value={newCategoryName}
                onChange={(e) => setNewCategoryName(e.target.value)}
                placeholder="Ej. Combustible"
                className="!min-h-10 flex-1 text-sm"
              />
              <Button
                type="button"
                variant="secondary"
                className="!min-h-10 shrink-0"
                disabled={structureBusy || !structureBookId}
                onClick={() => void addCategoryToBook()}
              >
                Agregar
              </Button>
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
