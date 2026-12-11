import { Check, Copy, Pencil, UserPlus, X } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Navigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, Field, Input, Modal, Select } from "../components/ui";
import { formatDate } from "../lib/format";
import {
  ALL_PERMISSION_KEYS,
  effectivePermission,
  parsePermissionsJson,
  PERMISSION_KEYS,
  PERMISSION_LABELS,
  ROLE_DEFAULT_PERMISSIONS,
  serializePermissionsPayload,
  togglePermission,
  type PermissionKey,
} from "../lib/permissions";

type UserRow = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  active: boolean;
  createdAt: string;
  permissionsJson?: string;
};

const ROLES = [
  { id: "cajero", label: "Cajero", desc: "Vende y maneja su caja." },
  { id: "vendedor", label: "Vendedor", desc: "Cajero que además ve reportes y hace traslados." },
  { id: "admin", label: "Administrador", desc: "Acceso completo." },
];

/** Lo que todo usuario puede hacer, sin depender de permisos. */
const ALWAYS_CAN = "Vender, cotizar, ver ventas y clientes, y abrir y cerrar su caja.";

/** Lo que nunca se concede fuera del rol administrador. */
const ADMIN_ONLY = "Editar facturas o su fecha, borrar productos, planillas, usuarios y configuración.";

const SHORT_LABELS: Record<PermissionKey, string> = {
  [PERMISSION_KEYS.SALES_PRICE_OVERRIDE]: "Cambiar precios y dar descuentos",
  [PERMISSION_KEYS.SALES_DELETE]: "Eliminar ventas",
  [PERMISSION_KEYS.PRODUCTS_EDIT]: "Crear y editar productos",
  [PERMISSION_KEYS.PURCHASES_RECORD]: "Registrar compras",
  [PERMISSION_KEYS.PURCHASES_VIEW]: "Ver compras",
  [PERMISSION_KEYS.INVENTORY_TRANSFERS]: "Traslados entre bodegas",
  [PERMISSION_KEYS.EXPENSES_RECORD]: "Registrar gastos",
  [PERMISSION_KEYS.EXPENSES_VIEW]: "Ver gastos",
  [PERMISSION_KEYS.ACCOUNTS_RECEIVABLE]: "Cuentas por cobrar",
  [PERMISSION_KEYS.ACCOUNTS_PAYABLE]: "Cuentas por pagar",
  [PERMISSION_KEYS.REPORTS_VIEW]: "Ver reportes",
  [PERMISSION_KEYS.PAYROLL_VIEW]: "Ver planillas",
};

const PERMISSION_GROUPS: { title: string; keys: PermissionKey[] }[] = [
  { title: "Ventas", keys: [PERMISSION_KEYS.SALES_PRICE_OVERRIDE, PERMISSION_KEYS.SALES_DELETE] },
  {
    title: "Inventario",
    keys: [PERMISSION_KEYS.PRODUCTS_EDIT, PERMISSION_KEYS.PURCHASES_RECORD, PERMISSION_KEYS.PURCHASES_VIEW, PERMISSION_KEYS.INVENTORY_TRANSFERS],
  },
  {
    title: "Dinero",
    keys: [PERMISSION_KEYS.EXPENSES_RECORD, PERMISSION_KEYS.EXPENSES_VIEW, PERMISSION_KEYS.ACCOUNTS_RECEIVABLE, PERMISSION_KEYS.ACCOUNTS_PAYABLE],
  },
  { title: "Consultas", keys: [PERMISSION_KEYS.REPORTS_VIEW, PERMISSION_KEYS.PAYROLL_VIEW] },
];

type PermTemplate = { role: string; allow: PermissionKey[]; deny: PermissionKey[] };

/** Plantilla por empresa: el siguiente usuario nuevo arranca con el rol y permisos del último creado. */
const templateKey = (orgId: string) => `pf_user_template_${orgId}`;

function readTemplate(orgId: string): PermTemplate | null {
  try {
    const t = JSON.parse(localStorage.getItem(templateKey(orgId)) ?? "null") as PermTemplate | null;
    if (!t || !ROLES.some((r) => r.id === t.role)) return null;
    const known = (keys: unknown) => (Array.isArray(keys) ? keys.filter((k): k is PermissionKey => ALL_PERMISSION_KEYS.includes(k)) : []);
    return { role: t.role, allow: known(t.allow), deny: known(t.deny) };
  } catch {
    return null;
  }
}

function grantedKeys(role: string, allow: PermissionKey[], deny: PermissionKey[]): PermissionKey[] {
  return ALL_PERMISSION_KEYS.filter((key) => effectivePermission(role, allow, deny, key));
}

/** Permisos concedidos fuera de lo que trae el rol, para mostrarlos en la lista. */
function extraKeys(row: UserRow): PermissionKey[] {
  if (row.role === "admin") return [];
  const p = parsePermissionsJson(row.permissionsJson);
  const base = new Set(ROLE_DEFAULT_PERMISSIONS[row.role] ?? []);
  return grantedKeys(row.role, p.allow, p.deny).filter((key) => !base.has(key));
}

export function UsersPage() {
  const { token, user, organization, refreshMe, login } = useAuth();
  const orgId = organization?.id ?? "";
  const [list, setList] = useState<UserRow[]>([]);
  const [modal, setModal] = useState<"new" | "edit" | null>(null);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [role, setRole] = useState("cajero");
  const [active, setActive] = useState(true);
  const [permAllow, setPermAllow] = useState<PermissionKey[]>([]);
  const [permDeny, setPermDeny] = useState<PermissionKey[]>([]);
  const [err, setErr] = useState("");
  const [listState, setListState] = useState<"loading" | "ready" | "error">("loading");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [fromTemplate, setFromTemplate] = useState(false);
  const [copiedFromName, setCopiedFromName] = useState("");

  const load = useCallback(() => {
    if (!token || user?.role !== "admin") return;
    setListState("loading");
    apiFetch<UserRow[]>("/api/users", { token })
      .then((users) => {
        setList(users);
        setListState("ready");
      })
      .catch(() => setListState("error"));
  }, [token, user?.role]);

  useEffect(() => {
    load();
  }, [load]);

  if (user?.role !== "admin") {
    return <Navigate to="/" replace />;
  }

  function openNew() {
    setNotice("");
    setEditing(null);
    setUsername("");
    setPassword("");
    setDisplayName("");
    const template = readTemplate(orgId);
    setRole(template?.role ?? "cajero");
    setActive(true);
    setPermAllow(template?.allow ?? []);
    setPermDeny(template?.deny ?? []);
    setFromTemplate(Boolean(template));
    setCopiedFromName("");
    setErr("");
    setModal("new");
  }

  function openEdit(u: UserRow) {
    setNotice("");
    setEditing(u);
    setUsername(u.username);
    setPassword("");
    setDisplayName(u.displayName);
    setRole(u.role);
    setActive(u.active);
    const p = parsePermissionsJson(u.permissionsJson);
    setPermAllow(p.allow);
    setPermDeny(p.deny);
    setFromTemplate(false);
    setCopiedFromName("");
    setErr("");
    setModal("edit");
  }

  function copyPermissionsFromUser(sourceId: string) {
    const src = list.find((u) => u.id === sourceId);
    if (!src) return;
    const p = parsePermissionsJson(src.permissionsJson);
    setRole(src.role);
    setPermAllow(p.allow);
    setPermDeny(p.deny);
    setFromTemplate(false);
    setCopiedFromName(src.displayName);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setErr("");
    setBusy(true);
    try {
      const permissionsJson = serializePermissionsPayload(permAllow, permDeny);
      if (modal === "new") {
        await apiFetch("/api/users", {
          method: "POST",
          body: JSON.stringify({
            username,
            password,
            displayName,
            role,
            active,
            permissionsJson,
          }),
          token,
        });
        localStorage.setItem(templateKey(orgId), JSON.stringify({ role, allow: permAllow, deny: permDeny } satisfies PermTemplate));
      } else if (editing) {
        const body: Record<string, unknown> = { displayName, role, active, permissionsJson };
        const newUsername = username.trim();
        const usernameChanged = newUsername.toUpperCase() !== editing.username.toUpperCase();
        const isSelf = editing.id === user?.id;
        if (isSelf && usernameChanged && !password) {
          setErr("Para cambiar su propio usuario escriba también su contraseña (puede ser la misma).");
          return;
        }
        if (usernameChanged) body.username = newUsername;
        if (password) body.password = password;
        await apiFetch(`/api/users/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
          token,
        });
        // Cambiar el propio usuario o clave cierra la sesión anterior: se entra de nuevo con los datos nuevos.
        if (isSelf && password && organization) {
          await login({ organizationSlug: organization.slug, username: newUsername, password });
          setNotice("Cambios guardados. Desde ahora entra con el usuario «" + newUsername.toLowerCase() + "».");
          setModal(null);
          load();
          return;
        }
      }
      setNotice(modal === "new" ? "Usuario creado." : "Cambios guardados.");
      setModal(null);
      load();
      if (editing?.id === user?.id) await refreshMe();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Usuarios y permisos</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Administre accesos al punto de venta, roles de caja y permisos individuales por módulo.
          </p>
        </div>
        <Button type="button" className="min-h-10 shrink-0" onClick={openNew}>
          <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden />
          Nuevo usuario
        </Button>
      </div>
      {notice && (
        <p role="status" className="rounded-xl border border-pf-success-soft bg-pf-success-soft px-4 py-2.5 text-sm font-medium text-pf-success">
          {notice}
        </p>
      )}

      <Card className="overflow-x-auto rounded-2xl p-0">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-pf-border bg-pf-surface/65 text-left text-[11px] font-semibold uppercase tracking-[0.04em] text-pf-muted">
              <th className="px-5 py-3">Usuario</th>
              <th className="px-4 py-3">Nombre</th>
              <th className="px-4 py-3">Rol</th>
              <th className="px-4 py-3">Estado</th>
              <th className="px-4 py-3">Alta</th>
              <th className="px-5 py-3 text-right">
                <span className="sr-only">Acciones</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id} className="border-b border-pf-border/75 last:border-0 transition hover:bg-pf-surface/55">
                <td className="px-5 py-3 font-mono text-xs font-semibold text-pf-text">{u.username}</td>
                <td className="px-4 py-3 font-medium text-pf-text">{u.displayName}</td>
                <td className="px-4 py-3">
                  <span className="inline-block rounded-full bg-pf-surface px-2.5 py-0.5 text-xs font-semibold text-pf-text-secondary">
                    {ROLES.find((option) => option.id === u.role)?.label ?? u.role}
                  </span>
                  {extraKeys(u).length > 0 && (
                    <span className="mt-1 block text-xs text-pf-muted">+ {extraKeys(u).map((key) => SHORT_LABELS[key]).join(", ")}</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span
                    className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      u.active ? "bg-pf-success-soft text-pf-success" : "bg-pf-surface text-pf-muted"
                    }`}
                  >
                    {u.active ? "Activo" : "Inactivo"}
                  </span>
                </td>
                <td className="px-4 py-3 whitespace-nowrap text-xs text-pf-muted">{formatDate(u.createdAt)}</td>
                <td className="px-5 py-3 text-right">
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-8 px-3 text-xs"
                    onClick={() => openEdit(u)}
                    aria-label={`Editar ${u.username}`}
                  >
                    <Pencil className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                    Editar
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {listState === "loading" && <p role="status" className="p-5 text-sm text-pf-muted">Cargando usuarios…</p>}
        {listState === "error" && <div role="alert" className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <p>No se pudieron cargar los usuarios.</p>
          <Button variant="secondary" onClick={load}>Reintentar</Button>
        </div>}
        {listState === "ready" && list.length === 0 && <p className="p-5 text-sm text-pf-muted">Todavía no hay usuarios.</p>}
      </Card>

      <Modal
        open={modal !== null}
        title={modal === "new" ? "Nuevo usuario" : "Editar usuario"}
        onClose={() => { if (!busy) setModal(null); }}
        maxWidthClass="sm:max-w-lg"
      >
        <form className="space-y-4" onSubmit={save}>
          {modal === "new" ? (
            <Field label="Usuario">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" required />
            </Field>
          ) : (
            <Field label="Usuario">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} required />
            </Field>
          )}
          <Field label="Nombre para mostrar">
            <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required />
          </Field>
          <Field label={modal === "new" ? "Contraseña" : "Nueva contraseña (opcional)"}>
            <Input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
              minLength={6}
              required={modal === "new"}
            />
          </Field>
          {list.filter((u) => u.id !== editing?.id).length > 0 && (
            <div className="rounded-lg border border-pf-border bg-pf-surface/55 p-3">
              <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-pf-text-secondary">
                <Copy className="h-3.5 w-3.5 text-pf-primary-hover" strokeWidth={2} aria-hidden />
                Copiar rol y permisos de otro usuario
              </label>
              <Select
                aria-label="Copiar permisos de otro usuario"
                value=""
                onChange={(e) => {
                  if (e.target.value) copyPermissionsFromUser(e.target.value);
                }}
              >
                <option value="">— Seleccionar usuario para copiar —</option>
                {list
                  .filter((u) => u.id !== editing?.id)
                  .map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.displayName} (@{u.username}) · {ROLES.find((r) => r.id === u.role)?.label ?? u.role}
                    </option>
                  ))}
              </Select>
              {copiedFromName ? (
                <p className="mt-1.5 text-xs font-medium text-pf-success">
                  Rol y permisos copiados de {copiedFromName}. Puede ajustarlos antes de guardar.
                </p>
              ) : null}
            </div>
          )}
          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-pf-text">Rol</legend>
            <div className="grid gap-2 sm:grid-cols-3">
              {ROLES.map((option) => (
                <label
                  key={option.id}
                  className={`flex cursor-pointer flex-col gap-0.5 rounded-lg border p-3 transition ${
                    role === option.id ? "border-pf-primary bg-pf-primary/5 ring-1 ring-pf-primary" : "border-pf-border hover:bg-pf-surface"
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-semibold text-pf-text">
                    <input
                      type="radio"
                      name="user-role"
                      value={option.id}
                      checked={role === option.id}
                      onChange={() => setRole(option.id)}
                      className="size-4 accent-pf-primary"
                    />
                    {option.label}
                  </span>
                  <span className="pl-6 text-xs text-pf-text-secondary">{option.desc}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {role === "admin" ? (
            <p className="rounded-lg bg-pf-surface-soft p-3 text-sm text-pf-text-secondary">
              Puede hacer todo: editar y eliminar facturas, precios, productos, compras, gastos, reportes, usuarios y configuración.
            </p>
          ) : (
            <fieldset className="space-y-3 rounded-lg border border-pf-border p-3">
              <legend className="px-1 text-sm font-semibold text-pf-text">Qué más puede hacer</legend>
              {fromTemplate ? (
                <p className="text-xs text-pf-text-secondary">Marcado igual que el último usuario que creó. Cámbielo si este es distinto.</p>
              ) : null}
              <p className="flex items-start gap-1.5 text-sm text-pf-text-secondary">
                <Check className="mt-0.5 size-3.5 shrink-0 text-pf-success" strokeWidth={2.5} aria-hidden />
                <span><span className="font-medium text-pf-text">Siempre:</span> {ALWAYS_CAN}</span>
              </p>
              <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
                {PERMISSION_GROUPS.map((group) => (
                  <div key={group.title}>
                    <p className="mb-1 text-xs font-semibold text-pf-text-tertiary">{group.title}</p>
                    {group.keys.map((key) => (
                      <label key={key} title={PERMISSION_LABELS[key]} className="flex min-h-9 cursor-pointer items-center gap-2 text-sm text-pf-text">
                        <input
                          type="checkbox"
                          className="size-4 shrink-0 accent-pf-primary"
                          checked={effectivePermission(role, permAllow, permDeny, key)}
                          onChange={(event) => {
                            const next = togglePermission(role, permAllow, permDeny, key, event.target.checked);
                            setPermAllow(next.allow);
                            setPermDeny(next.deny);
                          }}
                        />
                        {SHORT_LABELS[key]}
                      </label>
                    ))}
                  </div>
                ))}
              </div>
              <p className="flex items-start gap-1.5 text-sm text-pf-text-secondary">
                <X className="mt-0.5 size-3.5 shrink-0 text-pf-danger" strokeWidth={2.5} aria-hidden />
                <span><span className="font-medium text-pf-text">Solo administrador:</span> {ADMIN_ONLY}</span>
              </p>
            </fieldset>
          )}
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={active}
              onChange={(e) => setActive(e.target.checked)}
              disabled={editing?.id === user.id}
              className="h-4 w-4 rounded border-pf-border"
            />
            <span className="text-sm font-medium text-pf-text-secondary">Usuario activo</span>
          </label>
          {err ? <p role="alert" className="text-sm text-pf-danger">{err}</p> : null}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setModal(null)} disabled={busy}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Guardando…" : modal === "new" ? "Crear usuario" : "Guardar cambios"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
