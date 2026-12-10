import { Banknote, Check, Lock, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { PageHero } from "../components/PageHero";
import { Navigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button, Card, Field, Input, Modal, Select, Textarea } from "../components/ui";
import { formatMoney } from "../lib/format";
import { hasPermission, PERMISSION_KEYS } from "../lib/permissions";
import type { EmployeeRow, PayrollPeriodDetail, PayrollPeriodListRow } from "../types";

type EmployeeAdvanceRow = {
  id: string;
  employeeId: string;
  amount: number;
  paymentMethod: string;
  status: string;
  notes: string | null;
  cashMovementId: string | null;
  advanceDate: string;
  employee: { id: string; name: string; employeeCode: string | null; position: string | null };
  user: { id: string; displayName: string; username: string };
  payrollPeriod: { id: string; year: number; month: number; status: string } | null;
};

const ADVANCE_PAYMENT_METHODS = [
  { value: "EFECTIVO", label: "Efectivo" },
  { value: "TRANSFERENCIA", label: "Transferencia" },
  { value: "DEPOSITO", label: "Depósito" },
  { value: "CHEQUE", label: "Cheque" },
] as const;

const MONTHS = [
  [1, "Enero"],
  [2, "Febrero"],
  [3, "Marzo"],
  [4, "Abril"],
  [5, "Mayo"],
  [6, "Junio"],
  [7, "Julio"],
  [8, "Agosto"],
  [9, "Septiembre"],
  [10, "Octubre"],
  [11, "Noviembre"],
  [12, "Diciembre"],
] as const;

type DedDraft = { concept: string; amount: string };

type DraftLine = {
  employeeId: string;
  gross: string;
  deductions: string;
  net: string;
  notes: string;
  deductionItems: DedDraft[];
};

export function PayrollPage() {
  const { token, user, organization } = useAuth();
  const canView = user?.role === "admin" || hasPermission(user, PERMISSION_KEYS.PAYROLL_VIEW);
  const canManage = user?.role === "admin";
  const sym = organization?.currencySymbol ?? "L";
  const [periods, setPeriods] = useState<PayrollPeriodListRow[]>([]);
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [advances, setAdvances] = useState<EmployeeAdvanceRow[]>([]);
  const [tab, setTab] = useState<"periods" | "advances">("periods");
  const [advFilter, setAdvFilter] = useState<"ALL" | "PENDIENTE" | "DESCONTADO">("ALL");
  const [advOpen, setAdvOpen] = useState(false);
  const [advEmployeeId, setAdvEmployeeId] = useState("");
  const [advAmount, setAdvAmount] = useState("");
  const [advMethod, setAdvMethod] = useState("EFECTIVO");
  const [advRecordInCash, setAdvRecordInCash] = useState(false);
  const [advDate, setAdvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [advNotes, setAdvNotes] = useState("");
  const [advDeleteTarget, setAdvDeleteTarget] = useState<EmployeeAdvanceRow | null>(null);
  const [appliedAdvanceIds, setAppliedAdvanceIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [detail, setDetail] = useState<PayrollPeriodDetail | null>(null);
  const [year, setYear] = useState(() => String(new Date().getFullYear()));
  const [month, setMonth] = useState(() => String(new Date().getMonth() + 1));
  const [periodNotes, setPeriodNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([
    { employeeId: "", gross: "", deductions: "0", net: "", notes: "", deductionItems: [] },
  ]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token || !canView) return;
    setLoading(true);
    try {
      const p = await apiFetch<PayrollPeriodListRow[]>("/api/payroll-periods", { token });
      setPeriods(p);
      if (canManage) {
        const [e, adv] = await Promise.all([
          apiFetch<EmployeeRow[]>("/api/employees", { token }),
          apiFetch<EmployeeAdvanceRow[]>("/api/employee-advances", { token }).catch(() => [] as EmployeeAdvanceRow[]),
        ]);
        setEmployees(e.filter((x) => x.active));
        setAdvances(adv);
      } else {
        setEmployees([]);
        setAdvances([]);
      }
    } catch {
      setPeriods([]);
      setEmployees([]);
      setAdvances([]);
    } finally {
      setLoading(false);
    }
  }, [token, canView, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  async function openDetail(id: string) {
    if (!token) return;
    setErr("");
    try {
      const row = await apiFetch<PayrollPeriodDetail>(`/api/payroll-periods/${id}`, { token });
      setDetail(row);
    } catch {
      setDetail(null);
    }
  }

  const pendingAdvances = useMemo(() => advances.filter((a) => a.status === "PENDIENTE"), [advances]);
  const pendingAdvancesTotal = useMemo(() => pendingAdvances.reduce((s, a) => s + a.amount, 0), [pendingAdvances]);
  const filteredAdvances = useMemo(
    () => (advFilter === "ALL" ? advances : advances.filter((a) => a.status === advFilter)),
    [advances, advFilter],
  );

  function applyPendingAdvancesToLines() {
    if (pendingAdvances.length === 0) return;
    const byEmp = new Map<string, EmployeeAdvanceRow[]>();
    for (const a of pendingAdvances) {
      const list = byEmp.get(a.employeeId) ?? [];
      list.push(a);
      byEmp.set(a.employeeId, list);
    }
    const idsToApply = pendingAdvances.map((a) => a.id);
    setLines((prev) => {
      const next = prev.filter((l) => l.employeeId || l.gross);
      for (const [empId, empAdvs] of byEmp) {
        const newItems: DedDraft[] = empAdvs.map((a) => ({
          concept: `Adelanto (${new Date(a.advanceDate).toLocaleDateString("es-HN", { day: "2-digit", month: "2-digit" })})${a.notes ? ` · ${a.notes.slice(0, 32)}` : ""}`,
          amount: String(a.amount),
        }));
        const idx = next.findIndex((l) => l.employeeId === empId);
        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            deductionItems: [...next[idx].deductionItems, ...newItems],
          };
        } else {
          next.push({
            employeeId: empId,
            gross: "",
            deductions: "0",
            net: "",
            notes: "",
            deductionItems: newItems,
          });
        }
      }
      return next.length > 0 ? next : [{ employeeId: "", gross: "", deductions: "0", net: "", notes: "", deductionItems: [] }];
    });
    setAppliedAdvanceIds(idsToApply);
  }

  async function submitAdvance() {
    if (!token || !canManage || busy) return;
    setErr("");
    if (!advEmployeeId) {
      setErr("Seleccione un empleado.");
      return;
    }
    const amt = Number(advAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setErr("Ingrese un monto mayor a cero.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/employee-advances", {
        method: "POST",
        token,
        body: JSON.stringify({
          employeeId: advEmployeeId,
          amount: amt,
          paymentMethod: advMethod,
          recordInCash: advMethod === "EFECTIVO" && advRecordInCash,
          advanceDate: advDate || undefined,
          notes: advNotes.trim() || undefined,
        }),
      });
      setAdvOpen(false);
      setAdvAmount("");
      setAdvNotes("");
      setAdvRecordInCash(false);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo registrar el adelanto.");
    } finally {
      setBusy(false);
    }
  }

  async function deleteAdvance(adv: EmployeeAdvanceRow) {
    if (!token || !canManage) return;
    setBusy(true);
    try {
      await apiFetch(`/api/employee-advances/${adv.id}`, { method: "DELETE", token });
      setAdvDeleteTarget(null);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo eliminar el adelanto.");
    } finally {
      setBusy(false);
    }
  }

  function addLine() {
    setLines((prev) => [
      ...prev,
      { employeeId: "", gross: "", deductions: "0", net: "", notes: "", deductionItems: [] },
    ]);
  }

  function addDeductionItem(lineIndex: number) {
    setLines((prev) =>
      prev.map((l, j) =>
        j === lineIndex ? { ...l, deductionItems: [...l.deductionItems, { concept: "", amount: "" }] } : l
      )
    );
  }

  function setDeductionItem(lineIndex: number, dedIndex: number, patch: Partial<DedDraft>) {
    setLines((prev) =>
      prev.map((l, j) => {
        if (j !== lineIndex) return l;
        const next = [...l.deductionItems];
        next[dedIndex] = { ...next[dedIndex], ...patch };
        return { ...l, deductionItems: next };
      })
    );
  }

  function removeDeductionItem(lineIndex: number, dedIndex: number) {
    setLines((prev) =>
      prev.map((l, j) =>
        j === lineIndex
          ? { ...l, deductionItems: l.deductionItems.filter((_, k) => k !== dedIndex) }
          : l
      )
    );
  }

  function setLine(i: number, patch: Partial<DraftLine>) {
    setLines((prev) => prev.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  }

  function removeLine(i: number) {
    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((_, j) => j !== i)));
  }

  async function submitCreate() {
    if (!token || !canManage) return;
    setErr("");
    const y = parseInt(year, 10);
    const m = parseInt(month, 10);
    if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
      setErr("Año o mes inválido.");
      return;
    }
    const payloadLines: {
      employeeId: string;
      gross: number;
      deductions?: number;
      net: number;
      notes?: string;
      deductionItems?: { concept: string; amount: number }[];
    }[] = [];
    for (const l of lines) {
      if (!l.employeeId) continue;
      const g = Number(l.gross);
      if (!Number.isFinite(g)) {
        setErr("Revise el bruto en cada línea.");
        return;
      }
      const items = l.deductionItems
        .map((d) => ({ concept: d.concept.trim(), amount: Number(d.amount) }))
        .filter((d) => d.concept.length > 0 && Number.isFinite(d.amount) && d.amount >= 0);
      if (l.deductionItems.length > 0) {
        if (items.length === 0) {
          setErr("Complete al menos un concepto con monto, o quite las filas de concepto y use deducción única.");
          return;
        }
      }
      if (items.length > 0) {
        const sumD = items.reduce((s, x) => s + x.amount, 0);
        const n = g - sumD;
        if (!Number.isFinite(n) || n < -0.0001) {
          setErr("Las deducciones por concepto no pueden superar el bruto.");
          return;
        }
        payloadLines.push({
          employeeId: l.employeeId,
          gross: g,
          net: n,
          deductionItems: items,
          notes: l.notes.trim() || undefined,
        });
      } else {
        const d = Number(l.deductions);
        const n = Number(l.net);
        if (!Number.isFinite(d) || !Number.isFinite(n)) {
          setErr("Revise deducciones y neto en cada línea (o use conceptos).");
          return;
        }
        payloadLines.push({
          employeeId: l.employeeId,
          gross: g,
          deductions: d,
          net: n,
          notes: l.notes.trim() || undefined,
        });
      }
    }
    if (payloadLines.length === 0) {
      setErr("Agregue al menos una línea con empleado y montos.");
      return;
    }
    setBusy(true);
    try {
      await apiFetch("/api/payroll-periods", {
        method: "POST",
        body: JSON.stringify({
          year: y,
          month: m,
          notes: periodNotes.trim() || undefined,
          lines: payloadLines,
          ...(appliedAdvanceIds.length > 0 ? { advanceIds: appliedAdvanceIds } : {}),
        }),
        token,
      });
      setCreateOpen(false);
      setPeriodNotes("");
      setAppliedAdvanceIds([]);
      setLines([{ employeeId: "", gross: "", deductions: "0", net: "", notes: "", deductionItems: [] }]);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  async function closePeriod() {
    if (!token || !canManage || !detail || detail.status !== "BORRADOR") return;
    setBusy(true);
    try {
      await apiFetch(`/api/payroll-periods/${detail.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CERRADA" }),
        token,
      });
      await openDetail(detail.id);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  if (!canView) {
    return <Navigate to="/" replace />;
  }

  return (
    <div className="space-y-4 pf-safe-page">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <PageHero title={"Planillas"} constrained>
          <p className="mt-1.5 text-sm font-medium text-pf-text-secondary max-w-xl">
            {canManage
              ? "Resumen mensual por empleado (bruto, deducciones, neto). Puede detallar deducciones por concepto (IHSS, rap, etc.) o usar un solo monto de deducciones como antes."
              : "Consulta de planillas registradas. Solo un administrador puede crear o cerrar periodos."}
          </p>
        </PageHero>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          {canManage ? (
            <nav className="inline-flex rounded-xl border border-pf-border bg-pf-surface-elevated p-1 shadow-sm" aria-label="Secciones de planilla">
              <button
                type="button"
                onClick={() => setTab("periods")}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                  tab === "periods" ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm" : "text-pf-text-secondary hover:text-pf-text"
                }`}
              >
                <Users className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                Planillas ({periods.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("advances")}
                className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
                  tab === "advances" ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm" : "text-pf-text-secondary hover:text-pf-text"
                }`}
              >
                <Banknote className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                Adelantos {pendingAdvances.length > 0 ? `(${pendingAdvances.length} pend.)` : ""}
              </button>
            </nav>
          ) : null}
          <Button type="button" variant="secondary" className="min-h-11 w-full shadow-md sm:w-auto sm:min-h-10" onClick={() => void load()}>
            <RefreshCw className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            Actualizar
          </Button>
          {canManage && tab === "advances" ? (
            <Button
              type="button"
              className="min-h-11 w-full shadow-lg sm:w-auto sm:min-h-10"
              onClick={() => {
                setErr("");
                if (!advEmployeeId && employees[0]) setAdvEmployeeId(employees[0].id);
                setAdvOpen(true);
              }}
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Nuevo adelanto
            </Button>
          ) : null}
          {canManage && tab === "periods" ? (
            <Button
              type="button"
              className="min-h-11 w-full shadow-lg sm:w-auto sm:min-h-10"
              onClick={() => {
                setErr("");
                setAppliedAdvanceIds([]);
                setCreateOpen(true);
              }}
            >
              <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              Nueva planilla
            </Button>
          ) : null}
        </div>
      </div>

      {tab === "periods" || !canManage ? (
      <Card className="overflow-x-auto p-0 shadow-lg">
        <table className="w-full text-sm">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-pf-border/80 bg-pf-surface text-left text-xs font-semibold text-pf-text-tertiary shadow-sm backdrop-blur-md">
              <th className="p-3">Periodo</th>
              <th className="p-3">Estado</th>
              <th className="p-3">Líneas</th>
              <th className="p-3">Registró</th>
              <th className="w-28 p-3" />
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} className="p-6 text-center text-pf-muted">
                  Cargando…
                </td>
              </tr>
            ) : periods.length === 0 ? (
              <tr>
                <td colSpan={5} className="p-6 text-center text-pf-muted">
                  Sin planillas. Cree la primera con «Nueva planilla».
                </td>
              </tr>
            ) : (
              periods.map((p) => (
                <tr key={p.id} className="border-b border-pf-border/90 transition hover:bg-pf-surface">
                  <td className="p-3 font-medium text-pf-text">
                    {MONTHS.find(([n]) => n === p.month)?.[1] ?? p.month} {p.year}
                  </td>
                  <td className="p-3">{p.status === "CERRADA" ? "Cerrada" : "Borrador"}</td>
                  <td className="p-3 tabular-nums">{p._count.lines}</td>
                  <td className="p-3 text-pf-muted">{p.user.displayName}</td>
                  <td className="p-3">
                    <Button type="button" variant="secondary" className="min-h-11 w-full sm:h-8 sm:min-h-0 sm:w-auto" onClick={() => void openDetail(p.id)}>
                      Ver
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </Card>
      ) : (
        <div className="space-y-4">
          <section className="grid gap-3 sm:grid-cols-3">
            <Card className="rounded-2xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-warning">Pendientes por descontar</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-pf-text">{formatMoney(sym, pendingAdvancesTotal)}</p>
              <p className="mt-0.5 text-xs text-pf-muted">{pendingAdvances.length} adelanto(s) pendiente(s)</p>
            </Card>
            <Card className="rounded-2xl p-4">
              <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-pf-success">Ya descontados</p>
              <p className="mt-1 text-2xl font-bold tabular-nums text-pf-text">
                {formatMoney(sym, advances.filter((a) => a.status === "DESCONTADO").reduce((s, a) => s + a.amount, 0))}
              </p>
              <p className="mt-0.5 text-xs text-pf-muted">
                {advances.filter((a) => a.status === "DESCONTADO").length} aplicado(s) en planilla
              </p>
            </Card>
            <Card className="flex flex-col justify-center rounded-2xl bg-pf-surface/65 p-4 text-xs text-pf-text-secondary">
              Los adelantos también pueden generarse desde <strong>Caja → Diario digital</strong> y se cargan en un clic al crear la planilla mensual.
            </Card>
          </section>

          <Card className="overflow-hidden rounded-2xl p-0 shadow-lg">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-pf-border bg-pf-surface/50 px-4 py-3">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["ALL", `Todos (${advances.length})`],
                    ["PENDIENTE", `Pendientes (${pendingAdvances.length})`],
                    ["DESCONTADO", `Descontados (${advances.length - pendingAdvances.length})`],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setAdvFilter(val)}
                    className={`min-h-8 rounded-lg px-3 text-xs font-semibold transition ${
                      advFilter === val
                        ? "bg-pf-primary text-[color:var(--pf-primary-foreground)] shadow-sm"
                        : "bg-pf-surface-elevated text-pf-text-secondary hover:text-pf-text"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead>
                  <tr className="border-b border-pf-border bg-pf-surface text-left text-xs font-semibold text-pf-text-tertiary">
                    <th className="p-3">Fecha</th>
                    <th className="p-3">Empleado</th>
                    <th className="p-3">Forma de pago</th>
                    <th className="p-3">Origen / Nota</th>
                    <th className="p-3 text-right">Monto</th>
                    <th className="p-3">Estado</th>
                    <th className="w-20 p-3 text-right" />
                  </tr>
                </thead>
                <tbody>
                  {filteredAdvances.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-pf-muted">
                        No hay adelantos en esta vista.
                      </td>
                    </tr>
                  ) : (
                    filteredAdvances.map((a) => (
                      <tr key={a.id} className="border-b border-pf-border/80 last:border-0 hover:bg-pf-surface/50">
                        <td className="whitespace-nowrap p-3 text-xs text-pf-text-secondary">
                          {new Date(a.advanceDate).toLocaleDateString("es-HN")}
                        </td>
                        <td className="p-3 font-medium text-pf-text">
                          {a.employee.name}
                          {a.employee.employeeCode ? (
                            <span className="ml-1 text-xs text-pf-muted">({a.employee.employeeCode})</span>
                          ) : null}
                        </td>
                        <td className="p-3 text-xs text-pf-text-secondary">{a.paymentMethod}</td>
                        <td className="p-3 text-xs text-pf-text-secondary">
                          {a.cashMovementId ? (
                            <span className="mr-1.5 inline-block rounded-full bg-pf-info-soft px-2 py-0.5 text-[10px] font-semibold text-pf-info">
                              Diario Digital
                            </span>
                          ) : null}
                          {a.notes || "—"}
                        </td>
                        <td className="whitespace-nowrap p-3 text-right font-semibold tabular-nums text-pf-text">
                          {formatMoney(sym, a.amount)}
                        </td>
                        <td className="whitespace-nowrap p-3">
                          {a.status === "DESCONTADO" ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-pf-success-soft px-2.5 py-0.5 text-[11px] font-semibold text-pf-success">
                              <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden />
                              {a.payrollPeriod
                                ? `Desc. ${MONTHS.find(([n]) => n === a.payrollPeriod!.month)?.[1] ?? a.payrollPeriod.month} ${a.payrollPeriod.year}`
                                : "Descontado"}
                            </span>
                          ) : (
                            <span className="rounded-full bg-pf-warning-soft px-2.5 py-0.5 text-[11px] font-semibold text-pf-warning">
                              Pendiente
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-right">
                          {a.status === "PENDIENTE" && (
                            <button
                              type="button"
                              aria-label={`Eliminar adelanto de ${a.employee.name}`}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-pf-danger transition hover:bg-pf-danger-soft"
                              onClick={() => setAdvDeleteTarget(a)}
                            >
                              <Trash2 className="h-4 w-4" strokeWidth={2} aria-hidden />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {canManage ? (
      <Modal open={createOpen} title="Nueva planilla mensual" onClose={() => setCreateOpen(false)} wide>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Año">
            <Input value={year} onChange={(e) => setYear(e.target.value)} inputMode="numeric" />
          </Field>
          <Field label="Mes">
            <Select value={month} onChange={(e) => setMonth(e.target.value)}>
              {MONTHS.map(([n, label]) => (
                <option key={n} value={String(n)}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Notas del periodo" className="sm:col-span-2">
            <Textarea rows={2} value={periodNotes} onChange={(e) => setPeriodNotes(e.target.value)} />
          </Field>
        </div>
        <p className="text-sm text-pf-muted mt-2">
          Solo empleados activos. Una fila por empleado. Si añade al menos un concepto con monto, el neto será{" "}
          <strong>bruto − suma de conceptos</strong> (los campos Deducciones/Neto de la derecha se ignoran para esa fila).
        </p>
        {pendingAdvances.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-warning-soft bg-pf-warning-soft/70 px-3.5 py-2.5 text-xs">
            <div>
              <p className="font-semibold text-pf-text">
                Hay {pendingAdvances.length} adelanto(s) pendiente(s) por {formatMoney(sym, pendingAdvancesTotal)}
              </p>
              <p className="text-pf-text-secondary">
                {appliedAdvanceIds.length > 0
                  ? `${appliedAdvanceIds.length} adelanto(s) cargados: se marcarán como descontados al guardar la planilla.`
                  : "Puede cargarlos automáticamente como deducción por empleado."}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              className="min-h-8 text-xs"
              disabled={appliedAdvanceIds.length > 0}
              onClick={applyPendingAdvancesToLines}
            >
              {appliedAdvanceIds.length > 0 ? "Adelantos cargados" : "Cargar adelantos pendientes"}
            </Button>
          </div>
        )}
        <div className="mt-3 space-y-3 max-h-[50vh] overflow-y-auto pr-1">
          {lines.map((l, i) => (
            <div key={i} className="border border-pf-border rounded-lg p-3 space-y-3">
              <div className="grid gap-2 sm:grid-cols-12 items-end">
                <Field label="Empleado" className="sm:col-span-4">
                  <Select value={l.employeeId} onChange={(e) => setLine(i, { employeeId: e.target.value })}>
                    <option value="">— Elegir —</option>
                    {employees.map((e) => (
                      <option key={e.id} value={e.id}>
                        {e.employeeCode ? `${e.employeeCode} · ` : ""}
                        {e.name}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Bruto" className="sm:col-span-2">
                  <Input inputMode="decimal" value={l.gross} onChange={(e) => setLine(i, { gross: e.target.value })} />
                </Field>
                <Field label="Deducciones (total)" className="sm:col-span-2">
                  <Input
                    inputMode="decimal"
                    value={l.deductions}
                    onChange={(e) => setLine(i, { deductions: e.target.value })}
                    disabled={l.deductionItems.length > 0}
                    title={l.deductionItems.length > 0 ? "Con filas de concepto, el total se calcula de la lista" : undefined}
                  />
                </Field>
                <Field label="Neto" className="sm:col-span-2">
                  <Input
                    inputMode="decimal"
                    value={l.net}
                    onChange={(e) => setLine(i, { net: e.target.value })}
                    disabled={l.deductionItems.length > 0}
                    title={l.deductionItems.length > 0 ? "Con filas de concepto, neto = bruto − suma conceptos" : undefined}
                  />
                </Field>
                <div className="sm:col-span-2 flex gap-1">
                  <Button type="button" variant="secondary" className="flex-1 h-9" onClick={() => removeLine(i)}>
                    Quitar fila
                  </Button>
                </div>
                <Field label="Notas línea" className="sm:col-span-12">
                  <Input value={l.notes} onChange={(e) => setLine(i, { notes: e.target.value })} placeholder="Opcional" />
                </Field>
              </div>
              <div className="rounded-md bg-pf-surface border border-pf-border/80 p-2 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-medium text-pf-text-secondary">Deducciones por concepto</span>
                  <Button type="button" variant="secondary" className="h-8 text-xs" onClick={() => addDeductionItem(i)}>
                    <Plus className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                    Añadir concepto
                  </Button>
                </div>
                {l.deductionItems.length === 0 ? (
                  <p className="text-xs text-pf-muted">Opcional. Ej.: IHSS, rap, préstamo.</p>
                ) : (
                  <ul className="space-y-2">
                    {l.deductionItems.map((d, di) => (
                      <li key={di} className="flex flex-wrap items-end gap-2">
                        <Field label="Concepto" className="min-w-[140px] flex-1">
                          <Input
                            value={d.concept}
                            onChange={(e) => setDeductionItem(i, di, { concept: e.target.value })}
                            placeholder="IHSS, rap…"
                          />
                        </Field>
                        <Field label="Monto" className="w-28">
                          <Input
                            inputMode="decimal"
                            value={d.amount}
                            onChange={(e) => setDeductionItem(i, di, { amount: e.target.value })}
                          />
                        </Field>
                        <Button
                          type="button"
                          variant="secondary"
                          className="h-9 shrink-0"
                          onClick={() => removeDeductionItem(i, di)}
                        >
                          Quitar
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ))}
        </div>
        <Button type="button" variant="secondary" className="mt-2" onClick={addLine}>
          <Plus className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
          Añadir línea
        </Button>
        {err ? <p className="text-sm text-pf-danger mt-2">{err}</p> : null}
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="secondary" type="button" onClick={() => setCreateOpen(false)}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void submitCreate()} disabled={busy}>
            Crear planilla
          </Button>
        </div>
      </Modal>
      ) : null}

      <Modal
        open={detail !== null}
        title={
          detail
            ? `Planilla ${MONTHS.find(([n]) => n === detail.month)?.[1] ?? detail.month} ${detail.year}`
            : "Planilla"
        }
        onClose={() => setDetail(null)}
        wide
      >
        {detail ? (
          <div className="space-y-3">
            <p className="text-sm text-pf-muted">
              Estado: <strong className="text-pf-text">{detail.status === "CERRADA" ? "Cerrada" : "Borrador"}</strong>
              {detail.notes ? (
                <>
                  {" "}
                  · {detail.notes}
                </>
              ) : null}
            </p>
            <div className="overflow-x-auto border border-pf-border rounded-lg">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-pf-surface border-b border-pf-border text-left text-pf-muted">
                    <th className="p-2 font-medium">Empleado</th>
                    <th className="p-2 font-medium text-right">Bruto</th>
                    <th className="p-2 font-medium text-right">Deducc.</th>
                    <th className="p-2 font-medium text-right">Neto</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.lines.map((ln) => (
                    <Fragment key={ln.id}>
                      <tr className="border-b border-pf-border/80">
                        <td className="p-2">
                          {ln.employee.name}
                          {ln.employee.employeeCode ? (
                            <span className="text-pf-muted text-xs ml-1">({ln.employee.employeeCode})</span>
                          ) : null}
                        </td>
                        <td className="p-2 text-right tabular-nums">{formatMoney(sym, ln.gross)}</td>
                        <td className="p-2 text-right tabular-nums">{formatMoney(sym, ln.deductions)}</td>
                        <td className="p-2 text-right font-medium tabular-nums">{formatMoney(sym, ln.net)}</td>
                      </tr>
                      {ln.deductionItems && ln.deductionItems.length > 0 ? (
                        <tr className="border-b border-pf-border/80 bg-pf-surface/80">
                          <td colSpan={4} className="p-2 pl-6 text-xs text-pf-muted">
                            <span className="font-medium text-pf-text-tertiary">Desglose: </span>
                            <ul className="mt-1 list-disc list-inside space-y-0.5">
                              {ln.deductionItems.map((di) => (
                                <li key={di.id}>
                                  {di.concept}: {formatMoney(sym, di.amount)}
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-pf-surface font-medium">
                    <td className="p-2">Total neto</td>
                    <td className="p-2" colSpan={2} />
                    <td className="p-2 text-right tabular-nums">
                      {formatMoney(sym, detail.lines.reduce((s, ln) => s + ln.net, 0))}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {canManage && detail.status === "BORRADOR" ? (
              <Button type="button" onClick={() => void closePeriod()} disabled={busy}>
                <Lock className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                Cerrar planilla
              </Button>
            ) : null}
            {err ? <p className="text-sm text-pf-danger">{err}</p> : null}
          </div>
        ) : null}
      </Modal>

      {canManage ? (
        <Modal open={advOpen} title="Registrar adelanto de sueldo" onClose={() => !busy && setAdvOpen(false)} maxWidthClass="sm:max-w-lg">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submitAdvance();
            }}
          >
            <Field label="Empleado *">
              <Select value={advEmployeeId} onChange={(e) => setAdvEmployeeId(e.target.value)}>
                <option value="">— Seleccionar empleado —</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.employeeCode ? `${e.employeeCode} · ` : ""}
                    {e.name}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={`Monto (${sym}) *`}>
                <Input
                  autoFocus
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  value={advAmount}
                  onChange={(e) => setAdvAmount(e.target.value)}
                  placeholder="0.00"
                  className="text-right font-semibold tabular-nums"
                />
              </Field>
              <Field label="Forma de pago">
                <Select value={advMethod} onChange={(e) => setAdvMethod(e.target.value)}>
                  {ADVANCE_PAYMENT_METHODS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Fecha del adelanto">
                <Input type="date" value={advDate} onChange={(e) => setAdvDate(e.target.value)} />
              </Field>
              <Field label="Notas (opcional)">
                <Input value={advNotes} onChange={(e) => setAdvNotes(e.target.value)} placeholder="Ej. Adelanto quincenal" />
              </Field>
            </div>
            {advMethod === "EFECTIVO" && (
              <label className="flex cursor-pointer items-center gap-2.5 text-sm font-medium text-pf-text-secondary">
                <input
                  type="checkbox"
                  className="h-4 w-4 rounded border-pf-border accent-[color:var(--pf-primary)]"
                  checked={advRecordInCash}
                  onChange={(e) => setAdvRecordInCash(e.target.checked)}
                />
                Descontar también como retiro de mi caja abierta hoy
              </label>
            )}
            {err && <p className="rounded-xl bg-pf-danger-soft px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>}
            <div className="flex justify-end gap-2 border-t border-pf-border pt-4">
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setAdvOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Guardando…" : "Guardar adelanto"}
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      <ConfirmDialog
        open={Boolean(advDeleteTarget)}
        title="Eliminar adelanto pendiente"
        confirmLabel="Eliminar"
        onConfirm={() => advDeleteTarget && void deleteAdvance(advDeleteTarget)}
        onClose={() => setAdvDeleteTarget(null)}
      >
        ¿Eliminar el adelanto de {advDeleteTarget ? formatMoney(sym, advDeleteTarget.amount) : ""} para{" "}
        <strong>{advDeleteTarget?.employee.name}</strong>?
      </ConfirmDialog>
    </div>
  );
}
