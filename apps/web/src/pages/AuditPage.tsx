import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, Field, Input, PaginationBar, Select } from "../components/ui";

type AuditItem = {
  id: string;
  createdAt: string;
  userName: string;
  action: string;
  entityType: string;
  summary: string;
};

type AuditResponse = {
  total: number;
  page: number;
  pageSize: number;
  entities: Record<string, string>;
  users: { id: string; name: string }[];
  items: AuditItem[];
};

const PAGE_SIZE = 50;

function formatWhen(iso: string): { day: string; time: string } {
  const d = new Date(iso);
  return {
    day: d.toLocaleDateString("es-HN", { timeZone: "America/Tegucigalpa", weekday: "short", day: "numeric", month: "short" }),
    time: d.toLocaleTimeString("es-HN", { timeZone: "America/Tegucigalpa", hour: "numeric", minute: "2-digit", second: "2-digit" }),
  };
}

export function AuditPage() {
  const { token, user } = useAuth();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [userId, setUserId] = useState("");
  const [entityType, setEntityType] = useState("");
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AuditResponse | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [reload, setReload] = useState(0);

  // El texto se busca al dejar de escribir, no en cada tecla.
  useEffect(() => {
    const t = setTimeout(() => setQuery(text.trim()), 350);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => setPage(1), [from, to, userId, entityType, query]);

  useEffect(() => {
    if (!token || user?.role !== "admin") return;
    const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    if (userId) params.set("userId", userId);
    if (entityType) params.set("entityType", entityType);
    if (query) params.set("q", query);
    let cancelled = false;
    setState("loading");
    apiFetch<AuditResponse>(`/api/audit?${params}`, { token })
      .then((res) => {
        if (cancelled) return;
        setData(res);
        setState("ready");
      })
      .catch(() => !cancelled && setState("error"));
    return () => {
      cancelled = true;
    };
  }, [token, user?.role, page, from, to, userId, entityType, query, reload]);

  if (user?.role !== "admin") return <Navigate to="/" replace />;

  const filtered = Boolean(from || to || userId || entityType || query);

  return (
    <div className="space-y-4 pf-safe-page">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Bitácora</h1>
        <p className="mt-1 text-sm text-pf-text-secondary">
          Quién hizo qué y cuándo: ventas, cambios a facturas, productos, caja, compras, gastos y usuarios.
        </p>
      </header>

      <Card className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Desde">
          <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="Hasta">
          <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <Field label="Usuario">
          <Select value={userId} onChange={(e) => setUserId(e.target.value)}>
            <option value="">Todos</option>
            {data?.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tipo">
          <Select value={entityType} onChange={(e) => setEntityType(e.target.value)}>
            <option value="">Todo</option>
            {Object.entries(data?.entities ?? {}).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Buscar">
          <Input value={text} onChange={(e) => setText(e.target.value)} placeholder="N.º de factura, producto…" />
        </Field>
      </Card>

      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-sm">
          <thead>
            <tr className="border-b border-pf-border text-left text-xs font-semibold text-pf-text-secondary">
              <th className="p-3 w-36">Fecha y hora</th>
              <th className="p-3 w-40">Usuario</th>
              <th className="p-3 w-44">Acción</th>
              <th className="p-3">Detalle</th>
            </tr>
          </thead>
          <tbody>
            {data?.items.map((it) => {
              const when = formatWhen(it.createdAt);
              return (
                <tr key={it.id} className="border-b border-pf-border/70 align-top">
                  <td className="p-3 whitespace-nowrap">
                    <span className="block font-medium text-pf-text">{when.day}</span>
                    <span className="text-xs tabular-nums text-pf-muted">{when.time}</span>
                  </td>
                  <td className="p-3 text-pf-text">{it.userName}</td>
                  <td className="p-3">
                    <span className="block font-medium text-pf-text">{it.action}</span>
                    <span className="text-xs text-pf-muted">{data.entities[it.entityType] ?? it.entityType}</span>
                  </td>
                  <td className="p-3 text-pf-text-secondary">{it.summary}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {state === "loading" && !data ? <p role="status" className="p-5 text-sm text-pf-muted">Cargando bitácora…</p> : null}
        {state === "error" ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <p>No se pudo cargar la bitácora.</p>
            <Button variant="secondary" onClick={() => setReload((n) => n + 1)}>
              Reintentar
            </Button>
          </div>
        ) : null}
        {state === "ready" && data?.items.length === 0 ? (
          <p className="p-5 text-sm text-pf-muted">
            {filtered ? "No hay registros con estos filtros." : "Todavía no hay registros. Aparecerán al vender, editar o cerrar caja."}
          </p>
        ) : null}
        {data && data.total > PAGE_SIZE ? (
          <PaginationBar page={page} pageSize={PAGE_SIZE} total={data.total} itemLabel="registros" onPageChange={setPage} />
        ) : null}
      </Card>
    </div>
  );
}
