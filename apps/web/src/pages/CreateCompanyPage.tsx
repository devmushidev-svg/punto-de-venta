import { ArrowLeft, ArrowRight } from "lucide-react";
import { useState } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { apiFetch } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { BrandLockup } from "../components/BrandLogo";
import { Button, Field, Input, Select } from "../components/ui";
import { rememberCompany } from "../lib/companyAccess";

/**
 * Crear la empresa desde el propio sistema (igual que en la página de ventas): negocio, correo y
 * contraseña. Entra directo al asistente de bienvenida, sin pasar por la pantalla de entrada.
 */
export function CreateCompanyPage() {
  const { loginWithSetupToken, token, loading } = useAuth();
  const navigate = useNavigate();
  const [businessName, setBusinessName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [registerCount, setRegisterCount] = useState("1");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const created = await apiFetch<{ organization: { slug: string }; setupToken: string }>("/auth/trials", {
        method: "POST",
        token: null,
        body: JSON.stringify({
          businessName: businessName.trim(),
          ownerName: "Administrador",
          email: email.trim(),
          username: "admin",
          password,
          registerCount: Number(registerCount),
        }),
      });
      rememberCompany(created.organization.slug);
      await loginWithSetupToken(created.setupToken);
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear la empresa.");
    } finally {
      setBusy(false);
    }
  }

  // Con la sesión iniciada (p. ej. el navegador autocompletó /crear-empresa) se va directo al sistema.
  if (!loading && token && !busy) return <Navigate to="/" replace />;

  return (
    <div className="flex min-h-dvh flex-col bg-pf-surface text-pf-text">
      <header className="border-b border-pf-border bg-pf-surface-elevated pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center px-4 sm:px-6">
          <BrandLockup size={30} showTagline />
        </div>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 py-8 sm:items-center">
        <section className="pf-welcome-card w-full max-w-lg rounded-2xl border border-pf-border bg-pf-surface-elevated p-6 shadow-sm sm:p-8">
          <h1 className="text-2xl font-semibold tracking-tight">Crear mi empresa</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Con su correo y una contraseña. Después configuramos el negocio y los usuarios juntos.
          </p>
          <form onSubmit={onSubmit} className="mt-6 space-y-4">
            <Field label="Nombre del negocio">
              <Input autoFocus required maxLength={100} value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Ej. Pulpería La Esperanza" />
            </Field>
            <Field label="Correo electrónico">
              <Input required type="email" maxLength={254} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@ejemplo.com" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Contraseña">
                <Input required type="password" minLength={6} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <Field label="Cajas">
                <Select value={registerCount} onChange={(e) => setRegisterCount(e.target.value)}>
                  <option value="1">1 caja</option>
                  <option value="2">2 cajas</option>
                  <option value="3">3 cajas</option>
                </Select>
              </Field>
            </div>
            {error ? (
              <p role="alert" className="rounded-xl border border-pf-danger/35 bg-pf-danger-soft px-3.5 py-2.5 text-sm font-medium text-pf-danger">
                {error}
              </p>
            ) : null}
            <Button type="submit" className="min-h-11 w-full" disabled={busy}>
              <span>{busy ? "Creando la empresa…" : "Crear empresa"}</span>
              <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={1.75} aria-hidden />
            </Button>
          </form>
          <Link to="/login" className="mt-5 inline-flex items-center gap-1.5 text-sm font-medium text-pf-primary-hover hover:underline">
            <ArrowLeft className="h-4 w-4" strokeWidth={1.75} aria-hidden />
            Ya tengo empresa: entrar
          </Link>
        </section>
      </main>
    </div>
  );
}
