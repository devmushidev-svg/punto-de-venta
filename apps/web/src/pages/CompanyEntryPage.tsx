import { ArrowRight, Check, Copy, Download, Monitor, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { BrandLockup } from "../components/BrandLogo";
import { Button } from "../components/ui";
import {
  companyLinkFor,
  companyLogoSrc,
  fetchPublicCompany,
  parseCompanyInput,
  rememberCompany,
  WINDOWS_APP_URL,
  type PublicCompany,
} from "../lib/companyAccess";
import { isRunningInstalled, useInstallPrompt } from "../lib/installPrompt";

/**
 * Página del enlace de cada empresa (/e/:codigo). Es lo que el administrador comparte para
 * preparar otra computadora: la deja recordando la empresa y ofrece instalar la app.
 */
export function CompanyEntryPage() {
  const { codigo = "" } = useParams();
  const slug = parseCompanyInput(codigo);
  const navigate = useNavigate();
  const { organization, logout } = useAuth();
  const [company, setCompany] = useState<PublicCompany | null>(null);
  const [status, setStatus] = useState<"loading" | "ok" | "missing" | "busy" | "error">("loading");
  const [copied, setCopied] = useState(false);
  const { canInstall, install } = useInstallPrompt();
  const installed = isRunningInstalled();

  useEffect(() => {
    let alive = true;
    if (!slug) {
      setStatus("missing");
      return;
    }
    fetchPublicCompany(slug)
      .then((c) => {
        if (!alive) return;
        rememberCompany(c.slug);
        setCompany(c);
        setStatus("ok");
      })
      .catch((err: { status?: number }) => {
        if (!alive) return;
        if (err?.status === 429) {
          // La conexión quedó en pausa por intentos fallidos: el enlace igual se recuerda y
          // las computadoras de la tienda pueden entrar (la API no las bloquea por eso).
          rememberCompany(slug);
          setStatus("busy");
          return;
        }
        setStatus(err?.status === 404 ? "missing" : "error");
      });
    return () => {
      alive = false;
    };
  }, [slug]);

  const link = company ? companyLinkFor(company.slug) : "";
  /** Sesión abierta en esta computadora, pero de otra empresa (p. ej. un dueño con dos negocios). */
  const otherSession = company && organization && organization.slug !== company.slug ? organization : null;

  function enter() {
    // Sin esto «Entrar» dejaba a la persona dentro de la empresa que ya estaba abierta.
    if (otherSession) logout();
    navigate("/login");
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* el enlace queda visible para copiarlo a mano */
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-pf-surface text-pf-text">
      <header className="border-b border-pf-border bg-pf-surface-elevated">
        <div className="mx-auto flex h-14 w-full max-w-3xl items-center px-4 sm:px-6">
          <BrandLockup size={28} />
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
        {status === "loading" ? <p className="text-sm text-pf-muted">Buscando su empresa…</p> : null}

        {status === "missing" || status === "busy" || status === "error" ? (
          <div className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-6">
            <h1 className="text-xl font-semibold">
              {status === "missing"
                ? "Este enlace no corresponde a ninguna empresa"
                : status === "busy"
                  ? "Demasiados intentos desde esta conexión"
                  : "No se pudo abrir el enlace"}
            </h1>
            <p className="mt-2 text-sm text-pf-text-secondary">
              {status === "missing"
                ? "Revise que el enlace esté completo o pídale el enlace correcto al administrador de su empresa."
                : status === "busy"
                  ? "Por seguridad, esta red queda en pausa unos 15 minutos. Las computadoras donde ya se usa MultiPOS pueden entrar igual desde la pantalla de entrada."
                  : "Revise su conexión a internet e intente de nuevo."}
            </p>
            <Link to="/login" className="mt-4 inline-block text-sm font-semibold text-pf-primary hover:underline">
              Ir a la pantalla de entrada
            </Link>
          </div>
        ) : null}

        {status === "ok" && company ? (
          <div className="space-y-5">
            <section className="flex flex-col items-start gap-4 rounded-2xl border border-pf-border bg-pf-surface-elevated p-6 sm:flex-row sm:items-center">
              {company.logoUrl ? (
                <img src={companyLogoSrc(company.logoUrl)} alt="" className="h-16 w-16 rounded-xl object-contain" />
              ) : (
                <span className="flex h-16 w-16 items-center justify-center rounded-xl bg-pf-primary-soft text-2xl font-bold text-pf-primary">
                  {company.name.charAt(0).toUpperCase()}
                </span>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="text-2xl font-semibold tracking-tight">{company.name}</h1>
                <p className="mt-1 flex items-center gap-1.5 text-sm text-pf-success">
                  <Check className="h-4 w-4" strokeWidth={2.25} aria-hidden />
                  Esta computadora ya quedó lista para entrar a su empresa.
                </p>
                {otherSession ? (
                  <p className="mt-1 text-sm text-pf-text-secondary">
                    Hay una sesión abierta de «{otherSession.name}». Al entrar se cierra y se abre la de {company.name}.
                  </p>
                ) : null}
              </div>
              <Button type="button" className="min-h-11 shrink-0" onClick={enter}>
                Entrar
                <ArrowRight className="h-4 w-4" strokeWidth={2} aria-hidden />
              </Button>
            </section>

            {!installed ? (
              <section className="rounded-2xl border border-pf-border bg-pf-surface-elevated p-6">
                <h2 className="text-lg font-semibold">Instalar en esta computadora</h2>
                <p className="mt-1 text-sm text-pf-text-secondary">
                  Opcional. Así queda un ícono en el escritorio y abre directo en su empresa. No hace falta ser
                  administrador de la computadora: cada persona entra después con su propio usuario.
                </p>

                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  <div className="flex flex-col rounded-xl border border-pf-border p-4">
                    <p className="flex items-center gap-2 font-semibold">
                      <Monitor className="h-4 w-4 text-pf-primary" strokeWidth={2} aria-hidden />
                      App desde el navegador
                    </p>
                    <p className="mt-1 flex-1 text-sm text-pf-text-secondary">
                      Rápida de instalar, se actualiza sola. Para computadoras y tabletas.
                    </p>
                    {canInstall ? (
                      <Button type="button" variant="secondary" className="mt-3 min-h-10" onClick={() => void install()}>
                        <Download className="h-4 w-4" strokeWidth={2} aria-hidden />
                        Instalar
                      </Button>
                    ) : (
                      <p className="mt-3 rounded-lg bg-pf-surface px-3 py-2 text-xs text-pf-text-secondary">
                        En Chrome o Edge: menú <strong>⋮</strong> → <strong>Instalar MultiPOS</strong> (o
                        «Aplicaciones → Instalar este sitio»).
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col rounded-xl border border-pf-border p-4">
                    <p className="flex items-center gap-2 font-semibold">
                      <Printer className="h-4 w-4 text-pf-primary" strokeWidth={2} aria-hidden />
                      App de Windows para la caja
                    </p>
                    <p className="mt-1 flex-1 text-sm text-pf-text-secondary">
                      Imprime tickets y facturas directo, sin ventana de impresión. Al abrirla la primera vez, pegue
                      este enlace en «Enlace de su empresa».
                    </p>
                    <a
                      href={WINDOWS_APP_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="mt-3 inline-flex min-h-10 items-center justify-center gap-2 rounded-xl border border-pf-border bg-pf-surface-elevated px-4 text-sm font-semibold hover:bg-pf-surface"
                    >
                      <Download className="h-4 w-4" strokeWidth={2} aria-hidden />
                      Descargar para Windows
                    </a>
                  </div>
                </div>

                <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-pf-surface px-3 py-2">
                  <span className="text-xs text-pf-text-tertiary">Enlace de su empresa:</span>
                  <code className="min-w-0 flex-1 truncate font-mono text-sm">{link}</code>
                  <button
                    type="button"
                    onClick={() => void copyLink()}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-pf-primary hover:bg-pf-primary-soft"
                  >
                    {copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
                    {copied ? "Copiado" : "Copiar"}
                  </button>
                </div>
              </section>
            ) : null}
          </div>
        ) : null}
      </main>
    </div>
  );
}
