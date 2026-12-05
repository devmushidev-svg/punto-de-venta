import { CreditCard, DatabaseBackup, FileText, Keyboard, Printer, ShieldCheck, Smartphone, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Card } from "../components/ui";

function Section({
  icon,
  title,
  children,
}: {
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  return (
    <Card className="space-y-2.5 rounded-2xl p-5">
      <div className="flex items-center gap-2.5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-pf-primary-soft text-pf-primary-hover">
          {icon}
        </span>
        <h2 className="text-base font-semibold text-pf-text">{title}</h2>
      </div>
      <div className="space-y-2 text-sm leading-relaxed text-pf-text-secondary">{children}</div>
    </Card>
  );
}

/** Contenido alineado con `docs/FAQ-INTERNO.md` (mantener ambos coherentes). */
export function HelpPage() {
  return (
    <div className="mx-auto max-w-5xl space-y-5 pf-safe-page">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-pf-text">Ayuda y preguntas frecuentes</h1>
        <p className="mt-1 text-sm text-pf-text-tertiary">
          Guía rápida de operación diaria, atajos de teclado, caja e impresión. También disponible sin iniciar sesión en{" "}
          <code className="rounded-md bg-pf-surface-elevated px-1.5 py-0.5 font-mono text-xs text-pf-text">/ayuda-publica</code>.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Section icon={<Keyboard className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Atajos rápidos en caja">
          <p>El punto de venta está optimizado para trabajar sin despegar las manos del teclado:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>F8</strong>: Cobrar e imprimir (acción principal) · <strong>F5</strong>: Guardar sin imprimir.
            </li>
            <li>
              <strong>F2</strong>: Cambiar cliente · <strong>F6</strong>: Crear nuevo cliente · <strong>F3</strong>: Nuevo producto · <strong>F4</strong>: Buscar producto.
            </li>
            <li>
              En formularios y ventanas: presione <strong>Enter</strong> para avanzar al siguiente campo y <strong>Ctrl+Enter</strong> para guardar.
            </li>
          </ul>
        </Section>

        <Section icon={<CreditCard className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Formas de pago y pestañas">
          <p>
            Puede cobrar con <strong>Contado</strong>, <strong>Tarjeta</strong>, <strong>Transferencia</strong>, <strong>Crédito</strong> o elegir{" "}
            <strong>Efectivo</strong>, <strong>Depósito</strong> y <strong>Cheque</strong> desde el selector <em>Otro método…</em>.
          </p>
          <p>
            Cada pantalla o venta que abra permanece como una pestaña en la barra superior para cambiar de módulo sin perder su trabajo.
          </p>
        </Section>

        <Section icon={<Printer className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Impresión térmica (80 mm)">
          <p>
            Al cobrar con <strong>F8</strong> se imprime el ticket automáticamente. También puede reimprimir cualquier venta desde{" "}
            <strong>Ventas</strong> seleccionando la fila y pulsando <strong>Imprimir</strong>.
          </p>
          <p>
            Los textos de encabezado, pie de ticket y desglose de impuesto se ajustan en <strong>Configuración → Factura y ticket</strong>. La impresora térmica debe estar instalada en Windows.
          </p>
        </Section>

        <Section icon={<FileText className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Comprobante carta y PDF">
          <p>
            Desde <strong>Ventas → Comprobante</strong> o el botón <strong>Factura carta</strong> en la venta puede abrir la versión en tamaño carta para imprimir o guardar como PDF.
          </p>
          <p>
            Si configuró el logotipo de su negocio en <strong>Empresa</strong>, aparecerá automáticamente en el encabezado del PDF.
          </p>
        </Section>

        <Section icon={<Wallet className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Caja y arqueo de turno">
          <p>
            Antes de cobrar ventas, registrar compras de contado o recibir abonos, abra su turno en <strong>Caja</strong>.
          </p>
          <p>
            El cierre muestra desglose por efectivo, tarjeta, transferencia, depósito, cheque, créditos y gastos del turno. Los abonos de CxC de facturas de días anteriores se controlan aparte en el arqueo.
          </p>
        </Section>

        <Section icon={<ShieldCheck className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Permisos y cierre de sesión">
          <p>
            Si un administrador modifica el <strong>rol</strong> o los <strong>permisos</strong> de un usuario mientras trabaja, el sistema cerrará la sesión de forma segura para aplicar los cambios.
          </p>
          <p>Solo necesita iniciar sesión nuevamente para continuar con los permisos actualizados.</p>
        </Section>

        <Section icon={<DatabaseBackup className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Copia de seguridad (backup)">
          <p>
            Los administradores pueden descargar una copia completa en formato <strong>JSON</strong> desde <strong>Configuración</strong>.
          </p>
          <p>Guarde sus respaldos periódicamente en una unidad externa o nube segura.</p>
        </Section>

        <Section icon={<Smartphone className="h-4 w-4" strokeWidth={2} aria-hidden />} title="Instalación como aplicación (PWA)">
          <p>
            Cuando el sistema corre sobre <strong>HTTPS</strong>, Chrome o Edge permiten instalar MultiPOS como aplicación de escritorio o tableta desde la barra de direcciones.
          </p>
          <p>En instalaciones locales basta con crear un acceso directo o fijar la pestaña en el navegador.</p>
        </Section>
      </div>
    </div>
  );
}
