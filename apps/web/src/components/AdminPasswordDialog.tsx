import { ShieldCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Field, Input, Modal } from "./ui";

/**
 * Pide la clave de un administrador sin cerrar la sesión de la caja.
 * La clave se verifica en el servidor; si es correcta se entrega a `onApproved`
 * para mandarla junto con la operación (el servidor la vuelve a verificar).
 */
export function AdminPasswordDialog({
  open,
  title,
  reason,
  onClose,
  onApproved,
}: {
  open: boolean;
  title: string;
  reason: string;
  onClose: () => void;
  onApproved: (password: string) => void;
}) {
  const { token } = useAuth();
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setPassword("");
      setErr("");
    }
  }, [open]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setErr("");
    try {
      await apiFetch("/api/auth/verify-admin-password", { method: "POST", body: JSON.stringify({ password }), token });
      onApproved(password);
    } catch (e) {
      // 429: demasiadas claves incorrectas desde este usuario; el servidor explica cuánto esperar.
      if (e instanceof ApiError && e.status === 429) setErr(e.message);
      else setErr(navigator.onLine ? "La clave no es de un administrador activo." : "Sin conexión: la autorización necesita internet.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} title={title} onClose={() => !busy && onClose()} maxWidthClass="sm:max-w-sm">
      <form className="space-y-4" onSubmit={submit}>
        <p className="flex items-start gap-2 text-sm text-pf-text-secondary">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-pf-primary" aria-hidden />
          {reason}
        </p>
        <Field label="Clave del administrador">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus autoComplete="off" />
        </Field>
        {err ? <p role="alert" className="text-sm text-pf-danger">{err}</p> : null}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" disabled={!password || busy}>
            {busy ? "Verificando…" : "Autorizar"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
