type BrandLogoProps = {
  /** Tamaño en px (cuadrado) */
  size?: number;
  className?: string;
  /** Texto para accesibilidad; vacío = decorativo */
  title?: string;
  /** Sombra suave bajo el icono */
  withShadow?: boolean;
};

/** Icono de Cabal: la «c» que se cierra en un visto, sobre el verde de la marca. Mismo dibujo que /brand-logo.svg. */
export function BrandLogo({ size = 40, className = "", title, withShadow = false }: BrandLogoProps) {
  return (
    <img
      src="/brand-logo.svg"
      width={size}
      height={size}
      alt={title ?? ""}
      aria-hidden={title ? undefined : true}
      draggable={false}
      className={`shrink-0 ${withShadow ? "drop-shadow-md" : ""} ${className}`.trim()}
    />
  );
}

/** Proporción y margen interno del archivo /cabal-logo.svg (símbolo de 300 de alto dentro de 402). */
const LOGO_RATIO = 1340.21 / 402;
const LOGO_PAD = 51 / 402;

/** Logo horizontal de Cabal: símbolo y palabra, en verde. `size` es el alto aproximado del símbolo. */
export function BrandLockup({
  size = 36,
  className = "",
  showTagline = false,
}: {
  size?: number;
  className?: string;
  showTagline?: boolean;
}) {
  const h = Math.round(size * 1.15);
  const m = -Math.round(h * LOGO_PAD);
  return (
    <span className={`inline-flex min-w-0 items-center gap-3 ${className}`.trim()}>
      <img
        src="/cabal-logo.svg"
        alt="Cabal"
        width={Math.round(h * LOGO_RATIO)}
        height={h}
        draggable={false}
        className="pf-brand-lockup block max-w-none shrink-0"
        style={{ margin: m }}
      />
      {showTagline ? (
        <span className="hidden truncate border-l border-pf-border pl-3 text-xs font-medium text-pf-muted sm:inline">Sistema de caja</span>
      ) : null}
    </span>
  );
}
