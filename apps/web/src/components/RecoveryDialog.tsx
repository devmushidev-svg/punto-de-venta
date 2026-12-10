import { useEffect, useState } from "react";
import { apiFetch } from "../api/client";
import { Button, Field, Input, Modal } from "./ui";

export type RecoveryKind = "enlace" | "clave";

/**
 * «¿No tiene el enlace de su empresa?» y «¿Olvidó su contraseña?».
 * Por correo solo se atiende al dueño (el correo de la empresa); los cajeros no tienen correo
 * y su contraseña la cambia el administrador en Usuarios.
 */
export function RecoveryDialog({
  kind,
  onClose,
  onKindChange,
}: {
  kind: RecoveryKind | null;
  onClose: () => void;
  onKindChange: (k: RecoveryKind) => void;
}) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<"sent" | "no-email" | null>(null);

  useEffect(() => {
    setResult(null);
    setError("");
  }, [kind]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.includes("@")) return setError("Escriba un correo válido.");
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch<{ emailEnabled: boolean }>("/auth/recuperar", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), kind }),
        token: null,
      });
      setResult(res.emailEnabled ? "sent" : "no-email");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo enviar. Intente de nuevo.");
    } finally {
      setBusy(false);
    }
  }

  const isLink = kind === "enlace";

  return (
    <Modal
      open={kind !== null}
      title={isLink ? "¿No tiene el enlace de su empresa?" : "¿Olvidó su contraseña?"}
      onClose={onClose}
    >
      <div className="space-y-4 text-sm">
        {isLink ? (
          <p className="text-pf-text-secondary">
            Pídaselo al administrador de su empresa: lo encuentra en <strong>Información de la empresa → Entrar desde
            otras computadoras</strong>. Si usted es el dueño, escriba el correo con el que registró la empresa y se lo
            enviamos.
          </p>
        ) : (
          <>
            <div className="rounded-xl border border-pf-border bg-pf-surface px-3.5 py-3">
              <p className="font-semibold text-pf-text">¿Es cajero o vendedor?</p>
              <p className="mt-1 text-pf-text-secondary">
                Pídale al administrador que le ponga una contraseña nueva en <strong>Usuarios</strong>.
              </p>
            </div>
            <p className="font-semibold text-pf-text">¿Es el administrador?</p>
            <p className="-mt-3 text-pf-text-secondary">
              Escriba el correo de la empresa y le enviamos un enlace para poner una contraseña nueva.
            </p>
          </>
        )}

        {result === "sent" ? (
          <p role="status" className="rounded-xl border border-pf-success/35 bg-pf-success-soft px-3.5 py-3 font-medium text-pf-success">
            Si ese correo corresponde a una empresa, le llegará un mensaje en unos minutos. Revise también la carpeta de
            correo no deseado.
          </p>
        ) : result === "no-email" ? (
          <p role="status" className="rounded-xl border border-pf-warning/35 bg-pf-warning-soft px-3.5 py-3 font-medium text-pf-warning">
            El envío por correo todavía no está activo.{" "}
            {isLink ? "Pídale el enlace al administrador de su empresa." : "Comuníquese con soporte para recuperar el acceso."}
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-3">
            <Field label="Correo de la empresa">
              <Input
                type="email"
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setError("");
                }}
                placeholder="nombre@correo.com"
              />
            </Field>
            {error ? (
              <p role="alert" className="text-sm font-medium text-pf-danger">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="min-h-11 w-full" disabled={busy}>
              {busy ? "Enviando…" : isLink ? "Enviarme el enlace" : "Enviarme el enlace para cambiarla"}
            </Button>
          </form>
        )}

        <button
          type="button"
          onClick={() => onKindChange(isLink ? "clave" : "enlace")}
          className="text-xs font-medium text-pf-primary-hover hover:underline"
        >
          {isLink ? "¿Olvidó su contraseña?" : "¿No tiene el enlace de su empresa?"}
        </button>
      </div>
    </Modal>
  );
}
