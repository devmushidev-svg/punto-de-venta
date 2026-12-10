import { Check } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { BrandLockup } from "../components/BrandLogo";
import { Button, Field, Input } from "../components/ui";
import { rememberCompany } from "../lib/companyAccess";

/** Lee el token del enlace del correo (va después de #, así no llega a ningún servidor) y lo saca de la barra. */
function takeTokenFromHash(): string {
  const token = window.location.hash.replace(/^#/, "");
  if (token) window.history.replaceState(null, "", window.location.pathname);
  return token;
}

export function ResetPasswordPage() {
  const navigate = useNavigate();
  const [token] = useState(takeTokenFromHash);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ username: string } | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (password.length < 6) return setError("La contraseña debe tener al menos 6 caracteres.");
    if (password !== confirm) return setError("Las dos contraseñas no coinciden.");
    setBusy(true);
    setError("");
    try {
      const res = await apiFetch<{ username: string; organizationSlug: string }>("/auth/restablecer", {
        method: "POST",
        body: JSON.stringify({ token, password }),
        token: null,
      });
      rememberCompany(res.organizationSlug);
      setDone({ username: res.username });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar la contraseña.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-pf-surface text-pf-text">
      <header className="border-b border-pf-border bg-pf-surface-elevated">
        <div className="mx-auto flex h-14 w-full max-w-md items-center px-4">
          <BrandLockup size={28} />
        </div>
      </header>
      <main className="mx-auto w-full max-w-md flex-1 px-4 py-10">
        <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-6">
          {!token ? (
            <>
              <h1 className="text-xl font-semibold">Enlace incompleto</h1>
              <p className="mt-2 text-sm text-pf-text-secondary">
                Abra el enlace directamente desde el correo, o pida uno nuevo en la pantalla de entrada con «¿Olvidó su
                contraseña?».
              </p>
              <Link to="/login" className="mt-4 inline-block text-sm font-semibold text-pf-primary hover:underline">
                Ir a la pantalla de entrada
              </Link>
            </>
          ) : done ? (
            <>
              <h1 className="flex items-center gap-2 text-xl font-semibold">
                <Check className="h-5 w-5 text-pf-success" strokeWidth={2.5} aria-hidden />
                Contraseña cambiada
              </h1>
              <p className="mt-2 text-sm text-pf-text-secondary">
                Ya puede entrar con el usuario <strong className="font-mono">{done.username}</strong> y su contraseña nueva.
                Las sesiones que estaban abiertas con la contraseña anterior se cerraron.
              </p>
              <Button
                type="button"
                className="mt-4 min-h-11 w-full"
                onClick={() => navigate("/login", { replace: true, state: { username: done.username } })}
              >
                Entrar
              </Button>
            </>
          ) : (
            <form onSubmit={submit} className="space-y-4">
              <div>
                <h1 className="text-xl font-semibold">Poner una contraseña nueva</h1>
                <p className="mt-1 text-sm text-pf-text-secondary">El enlace vale 30 minutos y se puede usar una sola vez.</p>
              </div>
              <Field label="Contraseña nueva">
                <Input
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Al menos 6 caracteres"
                />
              </Field>
              <Field label="Repita la contraseña">
                <Input type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
              </Field>
              {error ? (
                <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-3.5 py-2.5 text-sm font-medium text-pf-danger">
                  {error}
                </p>
              ) : null}
              <Button type="submit" className="min-h-11 w-full" disabled={busy}>
                {busy ? "Guardando…" : "Guardar contraseña"}
              </Button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
