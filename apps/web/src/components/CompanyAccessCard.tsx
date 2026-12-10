import { Check, Copy, MessageCircle, Printer } from "lucide-react";
import { useEffect, useState } from "react";
import { companyLinkFor, WINDOWS_APP_URL } from "../lib/companyAccess";
import { Card } from "./ui";

/**
 * «Entrar desde otras computadoras»: el enlace propio de la empresa, para preparar otra caja,
 * un celular o la computadora de un empleado sin dictarle ningún código.
 */
export function CompanyAccessCard({ slug, companyName }: { slug: string; companyName: string }) {
  const link = companyLinkFor(slug);
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let alive = true;
    void import("qrcode")
      .then((QR) => QR.toDataURL(link, { margin: 1, width: 360, errorCorrectionLevel: "M" }))
      .then((url) => {
        if (alive) setQr(url);
      })
      .catch(() => {
        /* sin QR queda el enlace para copiar */
      });
    return () => {
      alive = false;
    };
  }, [link]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* el enlace queda visible para copiarlo a mano */
    }
  }

  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Enlace para entrar a ${companyName} en MultiPOS: ${link}`)}`;

  return (
    <Card className="p-5">
      <div className="flex flex-col gap-5 md:flex-row">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold text-pf-text">Entrar desde otras computadoras</h2>
          <p className="mt-1 text-sm text-pf-text-secondary">
            Este es el enlace propio de su empresa. Ábralo en la otra computadora (o escanee el código con el celular): queda
            lista para entrar y ofrece instalar la app. Cada empleado entra después con su propio usuario.
          </p>

          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border-2 border-pf-primary/40 bg-pf-surface px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-sm text-pf-text">{link}</code>
            <button
              type="button"
              onClick={() => void copy()}
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-pf-primary px-3 text-sm font-semibold text-[color:var(--pf-primary-foreground)] hover:bg-pf-primary-hover"
            >
              {copied ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}
              {copied ? "Copiado" : "Copiar"}
            </button>
          </div>

          <div className="mt-3 flex flex-wrap gap-2 text-sm">
            <a
              href={whatsapp}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-pf-border px-3 font-semibold text-pf-text hover:bg-pf-surface"
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              Enviar por WhatsApp
            </a>
            <a
              href={WINDOWS_APP_URL}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-pf-border px-3 font-semibold text-pf-text hover:bg-pf-surface"
            >
              <Printer className="h-4 w-4" aria-hidden />
              App de Windows (impresión directa)
            </a>
          </div>

          <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-pf-text-secondary">
            <li>En la otra computadora, abra el enlace en Chrome o Edge.</li>
            <li>
              Toque <strong>Instalar</strong> para dejar el ícono en el escritorio, o descargue la app de Windows si esa
              computadora imprime tickets (al abrirla, pegue el enlace).
            </li>
            <li>
              Cree el usuario del empleado en <strong>Usuarios</strong> y déle su usuario y contraseña. No necesita ser
              administrador ni conocer ningún código.
            </li>
          </ol>
        </div>

        <div className="flex shrink-0 flex-col items-center gap-2">
          {qr ? (
            <img src={qr} alt={`Código QR del enlace de ${companyName}`} className="h-44 w-44 rounded-xl border border-pf-border bg-white p-1" />
          ) : (
            <div className="h-44 w-44 rounded-xl border border-dashed border-pf-border" aria-hidden />
          )}
          <span className="text-xs text-pf-text-tertiary">Escanear con el celular</span>
        </div>
      </div>
    </Card>
  );
}
