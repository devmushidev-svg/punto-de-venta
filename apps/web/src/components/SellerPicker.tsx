import { Check, Pencil, Trash2, UserPlus, Users, X } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { AdminPasswordDialog } from "./AdminPasswordDialog";
import { Button, Input, Modal, Select } from "./ui";

export type Seller = { id: string; name: string; active: boolean };

const CACHE_KEY = "pf_sellers_cache";
const LAST_KEY = "pf_last_seller";

function readCache(): Seller[] {
  try {
    const v = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "[]") as Seller[];
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function writeCache(list: Seller[]) {
  localStorage.setItem(CACHE_KEY, JSON.stringify(list));
}

/**
 * Vendedor de la venta, elegido de la lista de la empresa (caja compartida).
 * El botón de al lado abre la lista para añadir, renombrar o quitar sin salir de la venta.
 * Si la empresa no exige elegirlo en cada venta, propone el último usado en esta PC.
 */
export function SellerPicker({
  value,
  onChange,
  required = false,
  fallbackName,
  className = "",
  buttonClassName = "",
}: {
  value: string;
  onChange: (name: string) => void;
  required?: boolean;
  /** Sin lista de vendedores (empresa que no la usa): queda el usuario conectado, como antes. */
  fallbackName?: string;
  className?: string;
  buttonClassName?: string;
}) {
  const { token } = useAuth();
  const [sellers, setSellers] = useState<Seller[]>(readCache);
  const [manageOpen, setManageOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!token) return;
    apiFetch<{ sellers: Seller[] }>("/api/sellers", { token })
      .then((r) => {
        setSellers(r.sellers);
        writeCache(r.sellers);
      })
      .catch(() => undefined) // sin conexión: queda la última lista guardada
      .finally(() => setLoaded(true));
  }, [token]);

  // Sin vendedor obligatorio: proponer el último elegido en esta PC.
  useEffect(() => {
    if (required || value) return;
    const last = localStorage.getItem(LAST_KEY);
    if (last && sellers.some((s) => s.name === last)) onChange(last);
    else if (loaded && sellers.length === 0 && fallbackName) onChange(fallbackName);
  }, [required, value, sellers, onChange, loaded, fallbackName]);

  function choose(name: string) {
    onChange(name);
    if (name) localStorage.setItem(LAST_KEY, name);
  }

  const known = sellers.some((s) => s.name === value);
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Select value={value} onChange={(e) => choose(e.target.value)} className={`min-w-0 flex-1 ${className}`} aria-label="Vendedor">
        <option value="">{required ? "Elija el vendedor…" : "Sin vendedor"}</option>
        {sellers.map((s) => (
          <option key={s.id} value={s.name}>
            {s.name}
          </option>
        ))}
        {value && !known ? <option value={value}>{value}</option> : null}
      </Select>
      <button
        type="button"
        onClick={() => setManageOpen(true)}
        title="Añadir, renombrar o quitar vendedores"
        aria-label="Administrar vendedores"
        className={`inline-flex shrink-0 items-center justify-center rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface-elevated text-pf-text-secondary hover:bg-pf-surface hover:text-pf-primary ${buttonClassName || "size-11"}`}
      >
        <Users className="size-4" aria-hidden />
      </button>
      <SellersModal
        open={manageOpen}
        sellers={sellers}
        onClose={() => setManageOpen(false)}
        onChanged={(list, change) => {
          setSellers(list);
          writeCache(list);
          if (change?.renamed && value === change.renamed.from) choose(change.renamed.to);
          if (change?.removed && value === change.removed) onChange("");
          if (change?.added && !value) choose(change.added);
        }}
      />
    </div>
  );
}

type Change = { added?: string; renamed?: { from: string; to: string }; removed?: string };
type Action = (pw: string | null) => Promise<void>;

function SellersModal({
  open,
  sellers,
  onClose,
  onChanged,
}: {
  open: boolean;
  sellers: Seller[];
  onClose: () => void;
  onChanged: (list: Seller[], change?: Change) => void;
}) {
  const { token, user } = useAuth();
  const admin = user?.role === "admin";
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  // Un cajero cambia la lista con la clave del administrador; se pide una vez por apertura.
  const [adminPw, setAdminPw] = useState<string | null>(null);
  const [pending, setPending] = useState<Action | null>(null);

  useEffect(() => {
    if (!open) {
      setAdminPw(null);
      setEditing(null);
      setConfirmRemove(null);
      setErr("");
      setNewName("");
    }
  }, [open]);

  async function run(action: Action) {
    if (!admin && !adminPw) {
      setPending(() => action);
      return;
    }
    await execute(action, adminPw);
  }

  async function execute(action: Action, pw: string | null) {
    setBusy(true);
    setErr("");
    try {
      await action(pw);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setBusy(false);
    }
  }

  const send = (method: string, path: string, body: Record<string, unknown>, pw: string | null) =>
    apiFetch<{ sellers: Seller[]; seller: Seller; oldName?: string }>(path, {
      method,
      body: JSON.stringify({ ...body, ...(pw ? { adminPassword: pw } : {}) }),
      token,
    });

  function add(e: FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    void run(async (pw) => {
      const r = await send("POST", "/api/sellers", { name }, pw);
      setNewName("");
      onChanged(r.sellers, { added: r.seller.name });
    });
  }

  function saveEdit() {
    if (!editing) return;
    const target = editing;
    void run(async (pw) => {
      const r = await send("PATCH", `/api/sellers/${encodeURIComponent(target.id)}`, { name: target.name }, pw);
      setEditing(null);
      onChanged(r.sellers, r.oldName ? { renamed: { from: r.oldName, to: r.seller.name } } : undefined);
    });
  }

  function remove(id: string) {
    void run(async (pw) => {
      const r = await send("DELETE", `/api/sellers/${encodeURIComponent(id)}`, {}, pw);
      setConfirmRemove(null);
      onChanged(r.sellers, { removed: r.seller.name });
    });
  }

  return (
    <>
      <Modal open={open} title="Vendedores" onClose={() => !busy && onClose()} maxWidthClass="sm:max-w-md">
        <div className="space-y-4">
          <form className="flex gap-2" onSubmit={add}>
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nombre del vendedor" maxLength={60} className="min-w-0 flex-1" />
            <Button type="submit" disabled={!newName.trim() || busy}>
              <UserPlus className="size-4" aria-hidden />
              Añadir
            </Button>
          </form>

          {sellers.length === 0 ? (
            <p className="rounded-lg bg-pf-surface p-3 text-sm text-pf-muted">Todavía no hay vendedores. Escriba un nombre y toque Añadir.</p>
          ) : (
            <ul className="divide-y divide-pf-border rounded-lg border border-pf-border">
              {sellers.map((s) => (
                <li key={s.id} className="flex min-h-12 items-center gap-2 px-3 py-1.5">
                  {editing?.id === s.id ? (
                    <>
                      <Input
                        value={editing.name}
                        onChange={(e) => setEditing({ id: s.id, name: e.target.value })}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            saveEdit();
                          }
                        }}
                        maxLength={60}
                        autoFocus
                        className="!min-h-9 min-w-0 flex-1 py-1"
                      />
                      <IconButton label="Guardar" onClick={saveEdit} disabled={busy}>
                        <Check className="size-4" aria-hidden />
                      </IconButton>
                      <IconButton label="Cancelar" onClick={() => setEditing(null)} disabled={busy}>
                        <X className="size-4" aria-hidden />
                      </IconButton>
                    </>
                  ) : confirmRemove === s.id ? (
                    <>
                      <span className="min-w-0 flex-1 text-sm text-pf-text">¿Quitar a {s.name}?</span>
                      <Button type="button" variant="secondary" className="!min-h-9 py-1 text-sm" onClick={() => setConfirmRemove(null)} disabled={busy}>
                        No
                      </Button>
                      <Button type="button" className="!min-h-9 py-1 text-sm" onClick={() => remove(s.id)} disabled={busy}>
                        Sí, quitar
                      </Button>
                    </>
                  ) : (
                    <>
                      <span className="min-w-0 flex-1 truncate text-sm text-pf-text">{s.name}</span>
                      <IconButton label={`Renombrar a ${s.name}`} onClick={() => setEditing({ id: s.id, name: s.name })} disabled={busy}>
                        <Pencil className="size-4" aria-hidden />
                      </IconButton>
                      <IconButton label={`Quitar a ${s.name}`} onClick={() => setConfirmRemove(s.id)} disabled={busy}>
                        <Trash2 className="size-4" aria-hidden />
                      </IconButton>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}

          {err ? <p role="alert" className="text-sm text-pf-danger">{err}</p> : null}
          <p className="text-xs text-pf-muted">
            Quitar un vendedor no borra sus ventas: siguen en los reportes con su nombre.
            {admin ? "" : " Para cambiar la lista se pide la clave del administrador una vez."}
          </p>
          <div className="flex justify-end">
            <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
              Listo
            </Button>
          </div>
        </div>
      </Modal>
      <AdminPasswordDialog
        open={pending !== null}
        title="Autorizar cambio de vendedores"
        reason="Solo un administrador puede cambiar la lista de vendedores. Escriba su clave para continuar."
        onClose={() => setPending(null)}
        onApproved={(pw) => {
          setAdminPw(pw);
          const action = pending;
          setPending(null);
          if (action) void execute(action, pw);
        }}
      />
    </>
  );
}

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-pf-text-secondary hover:bg-pf-surface hover:text-pf-primary disabled:opacity-50"
    >
      {children}
    </button>
  );
}
