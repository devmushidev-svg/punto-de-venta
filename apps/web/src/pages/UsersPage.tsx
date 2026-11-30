import { ChevronDown, Pencil, UserPlus } from "lucide-react";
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
  PERMISSION_LABELS,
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
  { id: "cajero", label: "Cajero", desc: "Registra ventas y opera su caja." },
  { id: "vendedor", label: "Vendedor", desc: "Opera ventas y caja, consulta reportes y gestiona traslados." },
  { id: "admin", label: "Administrador", desc: "Tiene acceso completo, incluidos usuarios y configuración." },
];

export function UsersPage() {
  const { token, user, refreshMe } = useAuth();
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
    setRole("cajero");
    setActive(true);
    setPermAllow([]);
    setPermDeny([]);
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
    setErr("");
    setModal("edit");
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
      } else if (editing) {
        const body: Record<string, unknown> = { displayName, role, active, permissionsJson };
        if (password) body.password = password;
        await apiFetch(`/api/users/${editing.id}`, {
          method: "PATCH",
          body: JSON.stringify(body),
          token,
        });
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
    <div className="space-y-4 pf-safe-page">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-pf-text">Usuarios y permisos</h1>
        <Button type="button" onClick={openNew}>
          <UserPlus className="h-4 w-4" strokeWidth={2} aria-hidden />
          Nuevo usuario
        </Button>
      </header>
      {notice && <p role="status" className="text-sm text-pf-success">{notice}</p>}

      <Card className="overflow-x-auto p-0 shadow-lg">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="sticky top-0 z-10">
            <tr className="border-b border-pf-border/80 bg-pf-surface text-left text-xs font-semibold text-pf-text-secondary shadow-sm backdrop-blur-md">
              <th className="p-3">Usuario</th>
              <th className="p-3">Nombre</th>
              <th className="p-3">Rol</th>
              <th className="p-3">Estado</th>
              <th className="p-3">Alta</th>
              <th className="p-3 w-24" />
            </tr>
          </thead>
          <tbody>
            {list.map((u) => (
              <tr key={u.id} className="border-b border-pf-border/90 transition hover:bg-pf-surface">
                <td className="p-3 font-mono">{u.username}</td>
                <td className="p-3">{u.displayName}</td>
                <td className="p-3 capitalize">{ROLES.find((option) => option.id === u.role)?.label ?? u.role}</td>
                <td className="p-3">{u.active ? "Activo" : "Inactivo"}</td>
                <td className="p-3 whitespace-nowrap text-pf-muted">{formatDate(u.createdAt)}</td>
                <td className="p-3">
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 px-3 py-2 text-sm font-semibold sm:min-h-0 sm:py-1 sm:px-2"
                    onClick={() => openEdit(u)}
                    aria-label={`Editar ${u.username}`}
                  >
                    <Pencil className="h-4 w-4 shrink-0 sm:h-3.5 sm:w-3.5" strokeWidth={2} aria-hidden />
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
          <div className="rounded-lg border border-pf-border bg-pf-surface-soft p-3">
            <Field label="Rol">
              <Select value={role} onChange={(event) => setRole(event.target.value)} aria-describedby="user-role-description">
                {ROLES.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
              </Select>
            </Field>
            <p id="user-role-description" className="mt-2 text-sm text-pf-text-secondary">
              {ROLES.find((option) => option.id === role)?.desc}
            </p>
          </div>
          {modal === "new" ? (
            <Field label="Usuario">
              <Input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" required />
            </Field>
          ) : (
            <Field label="Usuario">
              <Input value={username} readOnly className="bg-pf-surface" />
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
          {role !== "admin" && (
            <details className="group rounded-lg border border-pf-border">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm font-semibold text-pf-text [&::-webkit-details-marker]:hidden">
                Personalizar permisos
                <ChevronDown className="size-4 shrink-0 text-pf-muted group-open:rotate-180" aria-hidden />
              </summary>
              <div className="space-y-1 border-t border-pf-border px-3 py-2">
                {ALL_PERMISSION_KEYS.map((key) => (
                  <label key={key} className="flex min-h-9 cursor-pointer items-start gap-2 py-2 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0 accent-pf-primary"
                      checked={effectivePermission(role, permAllow, permDeny, key)}
                      onChange={(event) => {
                        const next = togglePermission(role, permAllow, permDeny, key, event.target.checked);
                        setPermAllow(next.allow);
                        setPermDeny(next.deny);
                      }}
                    />
                    <span>{PERMISSION_LABELS[key]}</span>
                  </label>
                ))}
              </div>
            </details>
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
