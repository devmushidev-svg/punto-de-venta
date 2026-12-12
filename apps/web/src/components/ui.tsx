import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  forwardRef,
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";

export function Card({
  className = "",
  id,
  children,
}: {
  className?: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className={`pf-card-surface ${className}`}>
      {children}
    </div>
  );
}

export function Button({
  variant = "primary",
  className = "",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger" }) {
  const base =
    "inline-flex min-h-[44px] touch-manipulation items-center justify-center gap-2 rounded-lg border border-transparent px-4 py-2.5 text-sm font-semibold transition-[background-color,border-color,color,box-shadow,transform] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 disabled:pointer-events-none disabled:bg-[var(--pf-disabled-bg)] disabled:text-[var(--pf-disabled-ink)] disabled:border-[var(--pf-disabled-border)] disabled:shadow-none md:rounded-[var(--radius-pf)]";
  const styles = {
    primary: "pf-btn-primary-gradient focus-visible:outline-pf-primary",
    secondary: "pf-btn-secondary focus-visible:outline-pf-primary",
    ghost: "pf-btn-ghost focus-visible:outline-pf-primary",
    danger: "pf-btn-danger focus-visible:outline-pf-danger",
  };
  return (
    <button type="button" className={`${base} ${styles[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
  className = "",
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <div className={`pf-empty-state ${className}`}>
      {icon ? <div className="pf-empty-state-icon">{icon}</div> : null}
      <p className="text-sm font-semibold text-pf-text">{title}</p>
      {description ? <p className="mt-1 max-w-md text-sm text-pf-muted">{description}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function PaginationBar({
  page,
  pageSize,
  total,
  itemLabel,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  itemLabel: string;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const start = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(total, page * pageSize);
  return (
    <div className="pf-pagination-bar">
      <span className="min-w-0 truncate">
        {start}-{end} de {total} {itemLabel}
      </span>
      <div className="flex shrink-0 items-center gap-2">
        <span className="hidden text-pf-muted sm:inline">
          Página {page} de {totalPages}
        </span>
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 min-w-11 rounded-lg px-2 py-1.5 text-xs sm:min-h-0 sm:min-w-0"
          disabled={page <= 1}
          onClick={() => onPageChange(Math.max(1, page - 1))}
          aria-label="Página anterior"
        >
          <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          <span className="hidden sm:inline">Anterior</span>
        </Button>
        <Button
          type="button"
          variant="secondary"
          className="min-h-11 min-w-11 rounded-lg px-2 py-1.5 text-xs sm:min-h-0 sm:min-w-0"
          disabled={page >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, page + 1))}
          aria-label="Página siguiente"
        >
          <span className="hidden sm:inline">Siguiente</span>
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </Button>
      </div>
    </div>
  );
}

export function Field({
  label,
  labelAction,
  htmlFor,
  error,
  children,
  className = "",
  compact = false,
}: {
  label: string;
  /** Acción compacta alineada a la derecha de la etiqueta (p. ej. «+ Nuevo»). */
  labelAction?: ReactNode;
  htmlFor?: string;
  error?: string;
  children: ReactNode;
  className?: string;
  /** Encabezados densos (p. ej. nueva venta): menos altura entre etiqueta y control. */
  compact?: boolean;
}) {
  const labelCls = `block font-semibold text-pf-text-secondary ${compact ? "text-xs leading-tight" : "text-sm"}`;
  if (labelAction) {
    return (
      <div className={`block ${compact ? "space-y-0.5" : "space-y-1.5"} ${className}`}>
        <div className="flex items-center justify-between gap-2">
          {htmlFor ? (
            <label htmlFor={htmlFor} className={labelCls}>
              {label}
            </label>
          ) : (
            <span className={labelCls}>{label}</span>
          )}
          <div className="shrink-0">{labelAction}</div>
        </div>
        {children}
        {error ? <span className="text-sm text-pf-danger">{error}</span> : null}
      </div>
    );
  }
  return (
    <label className={`block ${compact ? "space-y-0.5" : "space-y-1.5"} ${className}`}>
      <span className={labelCls}>{label}</span>
      {children}
      {error ? <span className="text-sm text-pf-danger">{error}</span> : null}
    </label>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  function Input({ className = "", ...props }, ref) {
    return (
      <input
        ref={ref}
        className={`pf-control-surface min-h-[48px] px-3.5 py-2.5 md:min-h-[44px] md:rounded-[var(--radius-pf)] ${className}`}
        {...props}
      />
    );
  }
);

export function Textarea({ className = "", ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      rows={4}
      className={`pf-control-surface px-3.5 py-2.5 md:rounded-[var(--radius-pf)] ${className}`}
      {...props}
    />
  );
}

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  function Select({ className = "", ...props }, ref) {
    return (
      <select
        ref={ref}
        className={`pf-control-surface min-h-[48px] px-3.5 py-2.5 md:min-h-[44px] md:rounded-[var(--radius-pf)] ${className}`}
        {...props}
      />
    );
  }
);
Select.displayName = "Select";

export function Modal({
  open,
  title,
  onClose,
  children,
  footer,
  wide,
  maxWidthClass,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Pie fijo fuera del área con scroll (evita recortes con botones sticky). */
  footer?: ReactNode;
  wide?: boolean;
  /** Si se define, sustituye el ancho por defecto (p. ej. sm:max-w-5xl). */
  maxWidthClass?: string;
}) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onClose();
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      const panel = dialogRef.current;
      if (!panel) return;
      const active = document.activeElement;
      if (active instanceof HTMLElement && panel.contains(active) && active !== panel) return;
      const firstField = Array.from(
        panel.querySelectorAll<HTMLElement>(
          'input:not([type="hidden"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])'
        )
      ).find((el) => el.offsetParent !== null && el.tabIndex !== -1);
      if (firstField) {
        firstField.focus({ preventScroll: true });
        if (firstField instanceof HTMLInputElement && (firstField.type === "text" || firstField.type === "number" || firstField.type === "search")) {
          firstField.select();
        }
      }
    }, 35);
    return () => window.clearTimeout(timer);
  }, [open]);

  function handleModalKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.nativeEvent.isComposing) return;
    if (e.key !== "Enter") return;
    const panel = dialogRef.current;
    if (!panel) return;

    if (e.ctrlKey || e.metaKey) {
      const primaryBtn =
        panel.querySelector<HTMLButtonElement>('button[type="submit"]:not(:disabled)') ??
        panel.querySelector<HTMLButtonElement>("button.pf-btn-primary-gradient:not(:disabled)");
      if (primaryBtn) {
        e.preventDefault();
        primaryBtn.click();
      }
      return;
    }

    if (e.altKey) return;
    const rawTarget = e.target;
    const target =
      rawTarget instanceof HTMLOptionElement ? rawTarget.closest("select") : rawTarget;
    if (
      !(target instanceof HTMLInputElement) &&
      !(target instanceof HTMLSelectElement) &&
      !(target instanceof HTMLTextAreaElement)
    ) {
      return;
    }
    if (target instanceof HTMLTextAreaElement && e.shiftKey) return;
    if (target instanceof HTMLInputElement && (target.type === "checkbox" || target.type === "radio" || target.type === "file")) {
      return;
    }

    const fields = Array.from(
      panel.querySelectorAll<HTMLElement>(
        'input:not([type="hidden"]):not([type="file"]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])'
      )
    ).filter((el) => el.offsetParent !== null && el.tabIndex !== -1);

    const idx = fields.indexOf(target);
    if (idx < 0) return;

    e.preventDefault();
    e.stopPropagation();
    if (target instanceof HTMLSelectElement || target instanceof HTMLTextAreaElement) {
      target.blur();
    }

    const focusControl = (el: HTMLElement | null | undefined) => {
      if (!el) return;
      window.setTimeout(() => {
        el.focus();
        if (el instanceof HTMLInputElement && (el.type === "text" || el.type === "number")) {
          el.select();
        }
      }, 0);
    };

    if (e.shiftKey) {
      if (idx > 0) focusControl(fields[idx - 1]);
      return;
    }

    if (idx < fields.length - 1) {
      focusControl(fields[idx + 1]);
      return;
    }

    const primaryBtn =
      panel.querySelector<HTMLButtonElement>('button[type="submit"]:not(:disabled)') ??
      panel.querySelector<HTMLButtonElement>("button.pf-btn-primary-gradient:not(:disabled)");
    focusControl(primaryBtn);
  }

  if (!open) return null;
  const widthCls =
    maxWidthClass ?? (wide ? "sm:max-w-3xl" : "sm:max-w-md");
  // Portal al body: dentro del contenido quedaba por debajo del menú lateral en pantallas no muy anchas.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center p-0 sm:p-4">
      <button
        type="button"
        className="absolute inset-0 bg-gradient-to-t from-[var(--pf-modal-scrim-from)] via-[var(--pf-modal-scrim-via)] to-[var(--pf-modal-scrim-to)] backdrop-blur-md"
        aria-label="Cerrar"
        onClick={onClose}
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal
        aria-labelledby={titleId}
        onKeyDown={handleModalKeyDown}
        className={`relative z-10 max-h-[min(92dvh,calc(100dvh-2rem))] w-full rounded-t-3xl border border-[var(--pf-glass-border)] bg-[color:var(--pf-surface-overlay)] shadow-[var(--pf-shadow-warm-xl)] backdrop-blur-xl sm:rounded-2xl md:border-pf-border md:bg-pf-surface-elevated md:backdrop-blur-none md:shadow-xl ${
          footer ? "flex flex-col overflow-hidden" : "overflow-y-auto"
        } ${widthCls}`}
      >
        <div
          className={`${
            footer ? "shrink-0" : "sticky top-0 z-10"
          } flex items-center justify-between gap-3 border-b border-pf-border-soft bg-pf-surface-elevated px-4 py-2.5 sm:px-5`}
        >
          <h2 id={titleId} className="min-w-0 flex-1 break-words text-base font-semibold text-pf-text sm:text-lg">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-lg p-1.5 text-pf-text-soft hover:bg-pf-primary-soft hover:text-pf-text"
            aria-label="Cerrar diálogo"
          >
            ✕
          </button>
        </div>
        <div className={footer ? "min-h-0 flex-1 overflow-y-auto px-4 py-2.5 sm:px-5" : "p-4"}>{children}</div>
        {footer ? (
          <div className="shrink-0 border-t border-pf-border bg-pf-surface-elevated px-4 py-2.5 sm:px-5">
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
