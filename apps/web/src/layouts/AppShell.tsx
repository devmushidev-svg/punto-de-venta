import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { SaleDocumentToolbarSetterContext } from "./SaleDocumentToolbarContext";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftRight,
  Search,
  BarChart3,
  Building2,
  ChevronDown,
  CircleHelp,
  ClipboardList,
  Cloud,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Home,
  Landmark,
  LayoutGrid,
  ListOrdered,
  Lock,
  LogOut,
  Menu,
  Package,
  PackageSearch,
  Plus,
  PlusCircle,
  Receipt,
  ScanSearch,
  SlidersHorizontal,
  Truck,
  User,
  UserCog,
  History,
  Printer,
  UserSquare,
  Users,
  Wallet,
  Warehouse,
  X,
} from "lucide-react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth, type UserInfo } from "../auth/AuthContext";
import { isSaleDocPath, isSaleDocumentPath } from "../lib/appUrl";
import { hasPermission, PERMISSION_KEYS, type PermissionKey } from "../lib/permissions";
import { BrandLockup } from "../components/BrandLogo";
import { Button } from "../components/ui";
import { OfflineBadge } from "../components/OfflineBadge";
import { OnboardingWizard } from "../components/OnboardingWizard";
import { AppAmbient } from "../components/AppAmbient";
import { getDesktop } from "../lib/desktop";
import { isScreenLockSaved, saveScreenLock, SCREEN_LOCK_KEY } from "../lib/screenLock";
import { ApiError, apiFetch } from "../api/client";

type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  admin?: boolean;
  permission?: PermissionKey;
  /** Si está definido, basta con uno de estos permisos (tiene prioridad sobre `permission`). */
  anyOfPermissions?: PermissionKey[];
  /** Administrador o cualquiera de estos permisos (p. ej. RH consulta). */
  adminOrAnyPermission?: PermissionKey[];
};

function canSeeNavItem(user: UserInfo | null | undefined, item: NavItem): boolean {
  if (item.adminOrAnyPermission?.length) {
    if (user?.role === "admin") return true;
    return item.adminOrAnyPermission.some((p) => hasPermission(user, p));
  }
  if (item.admin && user?.role !== "admin") return false;
  if (item.anyOfPermissions?.length) {
    return item.anyOfPermissions.some((p) => hasPermission(user, p));
  }
  if (item.permission && !hasPermission(user, item.permission)) return false;
  return true;
}

/** Valores de `general.salesWorkflow` (Settings → Apariencia). */
type SalesWorkflow = "mixed" | "preorder_focus" | "pos_focus";

function normalizeSalesWorkflow(v: unknown): SalesWorkflow {
  if (v === "preorder_focus" || v === "pos_focus" || v === "mixed") return v;
  return "mixed";
}

/** Acción global siempre disponible; se pinta como botón, no como enlace de lista. */
const NEW_SALE: NavItem = { to: "/venta", label: "Nueva venta", icon: PlusCircle, end: true };

/** Destinos de uso diario: siempre visibles en la barra superior. */
const PRIMARY_ITEMS: NavItem[] = [
  { to: "/", label: "Inicio", icon: Home, end: true },
  { to: "/ventas", label: "Ventas", icon: ListOrdered, end: true },
  { to: "/productos", label: "Productos", icon: Package },
  { to: "/caja", label: "Caja", icon: Wallet },
  { to: "/clientes", label: "Clientes", icon: Users },
];

type NavSectionDef = { id: string; label: string; items: NavItem[] };

const QUOTE_ITEMS: NavItem[] = [
  { to: "/cotizaciones", label: "Cotizaciones", icon: FileText },
  { to: "/ventas/preventas", label: "PreVentas", icon: ClipboardList },
];

/** Agrupado por tarea (qué quiere hacer la persona), no por tipo de documento. */
const SECTIONS: NavSectionDef[] = [
  {
    // El id se conserva: sectionsFor() reordena las cotizaciones de esta sección.
    id: "facturacion",
    label: "Vender",
    items: [
      { to: "/venta/tactil", label: "Venta táctil", icon: LayoutGrid },
      ...QUOTE_ITEMS,
      { to: "/cxc", label: "Cuentas por cobrar", icon: Landmark, permission: PERMISSION_KEYS.ACCOUNTS_RECEIVABLE },
    ],
  },
  {
    id: "compras",
    label: "Comprar e inventario",
    items: [
      {
        to: "/compras",
        label: "Compras",
        icon: Truck,
        anyOfPermissions: [PERMISSION_KEYS.PURCHASES_RECORD, PERMISSION_KEYS.PURCHASES_VIEW],
      },
      { to: "/pedidos-proveedor", label: "Pedidos a proveedor", icon: PackageSearch },
      { to: "/proveedores", label: "Proveedores", icon: Warehouse },
      { to: "/traslados", label: "Traslados", icon: ArrowLeftRight, permission: PERMISSION_KEYS.INVENTORY_TRANSFERS },
      { to: "/auditoria-inventario", label: "Auditoría de inventario", icon: ScanSearch, admin: true },
    ],
  },
  {
    id: "dinero",
    label: "Dinero",
    items: [
      { to: "/cxp", label: "Cuentas por pagar", icon: CreditCard, permission: PERMISSION_KEYS.ACCOUNTS_PAYABLE },
      { to: "/gastos", label: "Gastos", icon: Receipt, adminOrAnyPermission: [PERMISSION_KEYS.EXPENSES_VIEW, PERMISSION_KEYS.EXPENSES_RECORD] },
      { to: "/reportes", label: "Reportes", icon: BarChart3, permission: PERMISSION_KEYS.REPORTS_VIEW },
    ],
  },
  {
    id: "personal",
    label: "Personal",
    items: [
      { to: "/empleados", label: "Empleados", icon: UserSquare, admin: true },
      { to: "/planillas", label: "Planillas", icon: FileSpreadsheet, adminOrAnyPermission: [PERMISSION_KEYS.PAYROLL_VIEW] },
    ],
  },
  {
    id: "empresa",
    label: "Empresa",
    items: [
      { to: "/empresa", label: "Información empresa", icon: Building2 },
      { to: "/usuarios", label: "Usuarios y permisos", icon: UserCog, admin: true },
      { to: "/bitacora", label: "Bitácora", icon: History, admin: true },
      { to: "/configuracion", label: "Configuración", icon: SlidersHorizontal, admin: true },
      { to: "/ayuda", label: "Ayuda y preguntas", icon: CircleHelp },
    ],
  },
];

/**
 * Respeta `general.salesWorkflow`: con foco en preventa las cotizaciones suben al
 * inicio de Facturación; con foco en POS bajan al final.
 */
function sectionsFor(workflow: SalesWorkflow): NavSectionDef[] {
  if (workflow === "mixed") return SECTIONS;
  return SECTIONS.map((section) => {
    if (section.id !== "facturacion") return section;
    const quoteTargets = new Set(QUOTE_ITEMS.map((i) => i.to));
    const quotes = section.items.filter((i) => quoteTargets.has(i.to));
    const rest = section.items.filter((i) => !quoteTargets.has(i.to));
    return { ...section, items: workflow === "preorder_focus" ? [...quotes, ...rest] : [...rest, ...quotes] };
  });
}

/** Rutas de detalle que no son un destino de la barra lateral. */
const EXTRA_TITLES: { match: RegExp; title: string }[] = [
  { match: /^\/venta\/buscar-producto$/, title: "Buscar producto" },
  { match: /^\/ventas\/[^/]+\/editar$/, title: "Editar venta" },
  { match: /^\/ventas\/[^/]+\/comprobante$/, title: "Comprobante" },
  { match: /^\/ventas\/[^/]+\/ticket$/, title: "Ticket" },
  { match: /^\/cotizaciones\/nueva$/, title: "Nueva cotización" },
];

const ALL_ITEMS: NavItem[] = [NEW_SALE, ...PRIMARY_ITEMS, ...SECTIONS.flatMap((s) => s.items)];

function pageTitle(pathname: string): string {
  const extra = EXTRA_TITLES.find((e) => e.match.test(pathname));
  if (extra) return extra.title;
  const exact = ALL_ITEMS.find((i) => i.to === pathname);
  if (exact) return exact.label;
  const prefix = ALL_ITEMS.filter((i) => i.to !== "/" && pathname.startsWith(i.to)).sort(
    (a, b) => b.to.length - a.to.length,
  )[0];
  return prefix?.label ?? "Cabal";
}

type WorkspaceTab = {
  /** Clave estable para deduplicar (ruta base en módulos; ruta completa en /venta?tab=... y /ventas/:id/editar). */
  key: string;
  /** Ruta completa para navegar (incluye ?tab=...). */
  path: string;
  label: string;
};

const MAX_WORKSPACE_TABS = 8;

function workspaceTabsStorageKey(orgId?: string, userId?: string): string {
  return `pf-workspace-tabs:${orgId ?? "local"}:${userId ?? "user"}`;
}

function tabIconForPath(pathname: string): LucideIcon {
  if (/^\/ventas\/[^/]+\/editar$/.test(pathname)) return Receipt;
  if (/^\/ventas\/[^/]+\/(ticket|comprobante)$/.test(pathname)) return Printer;
  if (pathname === "/venta" || pathname === "/venta/buscar-producto") return Receipt;
  const exact = ALL_ITEMS.find((i) => i.to === pathname);
  if (exact) return exact.icon;
  const prefix = ALL_ITEMS.filter((i) => i.to !== "/" && pathname.startsWith(`${i.to}/`)).sort(
    (a, b) => b.to.length - a.to.length,
  )[0];
  return prefix?.icon ?? FileText;
}

function resolveTabDescriptor(
  pathname: string,
  search: string,
  existingTabs: WorkspaceTab[],
): WorkspaceTab | null {
  if (pathname !== "/venta") return null;
  const fullPath = `${pathname}${search}`;
  const existing = existingTabs.find((t) => t.key === fullPath);
  if (existing) return existing;
  const saleCount = existingTabs.filter((t) => isNewSaleTabPath(t.path)).length;
  return { key: fullPath, path: fullPath, label: `Venta ${saleCount + 1}` };
}

function readWorkspaceTabs(key: string): WorkspaceTab[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (t): t is WorkspaceTab =>
          Boolean(t) &&
          typeof t === "object" &&
          typeof (t as WorkspaceTab).key === "string" &&
          typeof (t as WorkspaceTab).path === "string" &&
          typeof (t as WorkspaceTab).label === "string" &&
          isNewSaleTabPath((t as WorkspaceTab).path),
      )
      .slice(-MAX_WORKSPACE_TABS);
  } catch {
    return [];
  }
}

/** Minúsculas y sin tildes: "auditoria" encuentra "Auditoría". */
function normalizeForSearch(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

function MoreNavMenu({
  salesWorkflow,
  openTabKeys,
}: {
  salesWorkflow: SalesWorkflow;
  openTabKeys: Set<string>;
}) {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);
  const [panelTop, setPanelTop] = useState(64);
  const ref = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const sections = sectionsFor(salesWorkflow)
    .map((s) => ({ ...s, items: s.items.filter((i) => canSeeNavItem(user, i)) }))
    .filter((s) => s.items.length > 0);

  // "Buscar pantalla": busca en todo el menú (también Inicio, Ventas, Productos…), sin importar tildes.
  const normalized = normalizeForSearch(query);
  const results = normalized
    ? [NEW_SALE, ...PRIMARY_ITEMS, ...sections.flatMap((s) => s.items)].filter(
        (item, idx, all) =>
          canSeeNavItem(user, item) &&
          all.findIndex((other) => other.to === item.to) === idx &&
          normalizeForSearch(item.label).includes(normalized),
      )
    : [];

  function openMenu() {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect) setPanelTop(Math.round(rect.bottom + 8));
    setQuery("");
    setHighlight(0);
    setOpen(true);
  }

  function goTo(to: string) {
    setOpen(false);
    navigate(to);
  }

  const anyActive = sections.some((s) =>
    s.items.some((i) => location.pathname === i.to || (i.to !== "/" && location.pathname.startsWith(`${i.to}/`))),
  );

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (sections.length === 0) return null;

  return (
    <div className="relative" ref={ref}>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => (open ? setOpen(false) : openMenu())}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`inline-flex min-h-9 items-center gap-1 rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
          anyActive || open
            ? "bg-pf-primary-soft text-[color:var(--pf-sidebar-active-ink)]"
            : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
        }`}
      >
        <span>Más</span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} strokeWidth={2} aria-hidden />
      </button>

      {open ? (
        <div
          role="menu"
          style={{ top: panelTop }}
          className="pf-menu-panel fixed left-1/2 z-50 flex max-h-[calc(100vh-5rem)] w-[min(96vw,62rem)] -translate-x-1/2 flex-col gap-4 overflow-y-auto p-5"
        >
          <label className="flex min-h-[46px] items-center gap-2.5 rounded-[10px] border-2 border-pf-primary bg-pf-surface-elevated px-3.5">
            <Search className="h-[18px] w-[18px] shrink-0 text-pf-text-secondary" strokeWidth={2} aria-hidden />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlight(0);
              }}
              onKeyDown={(e) => {
                if (!results.length) return;
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setHighlight((h) => Math.min(h + 1, results.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setHighlight((h) => Math.max(h - 1, 0));
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  goTo(results[highlight]!.to);
                }
              }}
              placeholder="Buscar pantalla: gastos, compras, planillas…"
              aria-label="Buscar pantalla"
              className="min-w-0 flex-1 border-0 bg-transparent text-[15px] text-pf-text outline-none placeholder:text-pf-text-tertiary"
            />
          </label>

          {normalized ? (
            results.length ? (
              <div className="flex flex-col gap-0.5">
                {results.map((item, idx) => (
                  <button
                    key={item.to}
                    type="button"
                    role="menuitem"
                    onMouseEnter={() => setHighlight(idx)}
                    onClick={() => goTo(item.to)}
                    className={`flex min-h-11 items-center rounded-lg px-2 text-left text-sm font-semibold transition-colors ${
                      idx === highlight ? "bg-pf-primary-soft text-[color:var(--pf-sidebar-active-ink)]" : "text-pf-text hover:bg-pf-surface"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            ) : (
              <p className="px-2 py-3 text-sm text-pf-text-secondary">No hay pantallas con «{query.trim()}».</p>
            )
          ) : (
            <div className="grid grid-cols-2 gap-[18px] sm:grid-cols-3 lg:grid-cols-5">
              {sections.map((section) => (
                <div key={section.id} className="flex min-w-0 flex-col gap-0.5">
                  <p className="mb-1.5 border-b-2 border-pf-primary-soft px-2 pb-2 text-xs font-extrabold text-pf-primary">
                    {section.label}
                  </p>
                  {section.items.map((item) => {
                    const isOpen = openTabKeys.has(item.to);
                    return (
                      <NavLink
                        key={item.to}
                        to={item.to}
                        end={item.end ?? false}
                        role="menuitem"
                        onClick={() => setOpen(false)}
                        className={({ isActive }) =>
                          `flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-semibold transition-colors ${
                            isActive
                              ? "bg-pf-primary-soft text-[color:var(--pf-sidebar-active-ink)]"
                              : "text-pf-text hover:bg-pf-surface hover:text-pf-primary"
                          }`
                        }
                      >
                        <span className="min-w-0 flex-1">{item.label}</span>
                        {isOpen ? (
                          <span
                            className="h-2 w-2 shrink-0 rounded-full bg-pf-primary"
                            title="Venta abierta"
                            aria-label="Venta abierta"
                          />
                        ) : null}
                      </NavLink>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-pf-surface-muted pt-3.5 text-[13px] text-pf-text-secondary">
            <span>Cada usuario ve solo lo que sus permisos le dejan abrir.</span>
            <button
              type="button"
              onClick={() => goTo("/venta")}
              className="inline-flex min-h-11 items-center px-2 font-bold text-pf-primary hover:underline"
            >
              ← Volver a la venta
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SidebarLink({
  item,
  expanded,
  onNavigate,
}: {
  item: NavItem;
  expanded: boolean;
  onNavigate?: () => void;
}) {
  const { user } = useAuth();
  if (!canSeeNavItem(user, item)) return null;
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end ?? false}
      onClick={onNavigate}
      title={expanded ? undefined : item.label}
      className={({ isActive }) =>
        `flex min-h-10 items-center gap-3 rounded-lg text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
          expanded ? "px-3 py-2" : "justify-center px-2 py-2"
        } ${isActive ? "pf-sidebar-item-active" : "pf-sidebar-item-idle"}`
      }
    >
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.9} aria-hidden />
      {expanded ? <span className="min-w-0 truncate">{item.label}</span> : <span className="sr-only">{item.label}</span>}
    </NavLink>
  );
}

function SidebarNav({
  expanded,
  salesWorkflow,
  onNavigate,
  onSaleDoc,
  onNewSale,
}: {
  expanded: boolean;
  salesWorkflow: SalesWorkflow;
  onNavigate?: () => void;
  onSaleDoc: boolean;
  onNewSale: () => void;
}) {
  const { user } = useAuth();
  const sections = sectionsFor(salesWorkflow)
    .map((s) => ({ ...s, items: s.items.filter((i) => canSeeNavItem(user, i)) }))
    .filter((s) => s.items.length > 0);

  return (
    <nav className="flex flex-col gap-5" aria-label="Navegación principal">
      <button
        type="button"
        onClick={() => {
          onNewSale();
          onNavigate?.();
        }}
        title={expanded ? undefined : NEW_SALE.label}
        aria-current={onSaleDoc ? "page" : undefined}
        className={`flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
          expanded ? "justify-start" : "justify-center px-2"
        } ${
          onSaleDoc
            ? "bg-pf-primary-soft text-[color:var(--pf-sidebar-active-ink)] shadow-[inset_0_0_0_1px_var(--pf-primary-mid)]"
            : "bg-pf-primary text-[color:var(--pf-primary-foreground)] hover:bg-pf-primary-hover"
        }`}
      >
        <PlusCircle className="h-[18px] w-[18px] shrink-0" strokeWidth={2} aria-hidden />
        {expanded ? <span className="truncate">{NEW_SALE.label}</span> : <span className="sr-only">{NEW_SALE.label}</span>}
      </button>

      <div className="flex flex-col gap-0.5">
        {PRIMARY_ITEMS.map((item) => (
          <SidebarLink key={item.to} item={item} expanded={expanded} onNavigate={onNavigate} />
        ))}
      </div>

      {sections.map((section) => (
        <div key={section.id} className="flex flex-col gap-0.5">
          {expanded ? (
            <p className="pf-sidebar-section-label mb-1 px-3 text-[11px] font-semibold">
              {section.label}
            </p>
          ) : (
            <div className="mx-auto mb-1 h-px w-6 bg-[color:var(--pf-sidebar-border)]" aria-hidden />
          )}
          {section.items.map((item) => (
            <SidebarLink key={item.to} item={item} expanded={expanded} onNavigate={onNavigate} />
          ))}
        </div>
      ))}
    </nav>
  );
}

function UserMenu({ onLock, onLogout, buildVersion }: { onLock: () => void; onLogout: () => void; buildVersion: string }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label="Abrir menú de usuario"
        title="Menú de usuario"
        className="flex min-h-11 items-center gap-2 rounded-lg border border-pf-border px-2.5 py-1.5 text-sm font-medium text-pf-text-secondary md:min-h-9 transition-colors hover:bg-pf-surface focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)]"
      >
        <User className="h-4 w-4 shrink-0 text-pf-muted" strokeWidth={1.9} aria-hidden />
        <span className="hidden max-w-[120px] truncate lg:inline">{user?.displayName ?? "Usuario"}</span>
      </button>
      {open ? (
        <div role="menu" className="pf-menu-panel absolute right-0 top-[calc(100%+0.375rem)] z-40 w-56 p-1.5">
          <div className="border-b border-pf-border px-2.5 pb-2 pt-1.5">
            <p className="truncate text-sm font-semibold text-pf-text">{user?.displayName ?? "Usuario"}</p>
            <p className="truncate text-xs text-pf-muted">{user?.username}</p>
          </div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLock();
            }}
            className="pf-menu-item mt-1 flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm"
          >
            <Lock className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
            Bloquear pantalla
          </button>
          {getDesktop() ? (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                void getDesktop()?.openPrinterSettings();
              }}
              className="pf-menu-item flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm"
            >
              <Printer className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
              Impresoras de esta PC
            </button>
          ) : null}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className="pf-menu-item flex min-h-10 w-full items-center gap-2.5 rounded-md px-2.5 text-sm"
          >
            <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
            Cerrar sesión
          </button>
          {buildVersion ? (
            <p className="border-t border-pf-border px-2.5 pb-1 pt-2 font-mono text-[10px] text-pf-muted">{buildVersion}</p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** Pestaña unificada de módulo o documento abierto en la franja superior. */
function WorkspaceTabPill({
  tab,
  active,
  canClose,
  onOpen,
  onClose,
}: {
  tab: WorkspaceTab;
  active: boolean;
  canClose: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const pathname = tab.path.split("?")[0];
  const Icon = tabIconForPath(pathname);
  return (
    <div
      role="tab"
      aria-selected={active}
      className={`group relative inline-flex h-8 shrink-0 items-center rounded-t-lg border border-b-0 text-xs transition-colors ${
        active
          ? "border-pf-border bg-pf-surface-elevated font-bold text-pf-text shadow-[inset_0_2px_0_0_var(--pf-primary)]"
          : "border-transparent bg-transparent font-medium text-pf-text-secondary hover:border-pf-border/70 hover:bg-white/65 hover:text-pf-text"
      }`}
    >
      <button
        type="button"
        onClick={onOpen}
        title={tab.label}
        className="inline-flex h-full max-w-[11rem] items-center gap-1.5 truncate px-2.5 leading-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[color:var(--pf-primary-mid)]"
      >
        <Icon
          className={`h-3.5 w-3.5 shrink-0 ${active ? "text-pf-primary-hover" : "text-pf-text-tertiary"}`}
          strokeWidth={2}
          aria-hidden
        />
        <span className="truncate">{tab.label}</span>
      </button>
      {canClose ? (
        <button
          type="button"
          onClick={onClose}
          title={`Cerrar ${tab.label}`}
          aria-label={`Cerrar ${tab.label}`}
          className={`mr-1 flex h-5 w-5 shrink-0 items-center justify-center rounded transition-colors ${
            active
              ? "text-pf-text-tertiary hover:bg-pf-surface-muted hover:text-pf-text"
              : "text-pf-text-tertiary/70 hover:bg-black/10 hover:text-pf-text"
          }`}
        >
          <X className="h-3 w-3 shrink-0" strokeWidth={2.2} aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

function isNewSaleTabPath(path: string): boolean {
  return path === "/venta" || path.startsWith("/venta?");
}

function makeNewSaleTabPath(): string {
  const id =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  return `/venta?tab=${id}`;
}

function saleDraftStorageKeyFor(path: string): string | null {
  if (!path.startsWith("/venta")) return null;
  const query = path.split("?")[1] ?? "";
  const tab = new URLSearchParams(query).get("tab") || "default";
  return `pf-sale-draft:${tab}`;
}

export function AppShell({ children }: { children?: ReactNode }) {
  const { token, user, organization, branch, device, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [screenLocked, setScreenLockedState] = useState(isScreenLockSaved);
  const setScreenLocked = useCallback((locked: boolean) => {
    saveScreenLock(locked);
    setScreenLockedState(locked);
  }, []);
  useEffect(() => {
    // Bloquear en una pestaña bloquea las demás de esta computadora.
    const onStorage = (e: StorageEvent) => {
      if (e.key === SCREEN_LOCK_KEY) setScreenLockedState(e.newValue !== null);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const lockBoxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!screenLocked) return;
    // Con la pantalla bloqueada, los atajos de la venta (F4, F5, F8…) seguían funcionando detrás.
    const swallow = (e: KeyboardEvent) => {
      const box = lockBoxRef.current;
      if (box && e.target instanceof Node && box.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      box?.querySelector("input")?.focus();
    };
    window.addEventListener("keydown", swallow, true);
    return () => window.removeEventListener("keydown", swallow, true);
  }, [screenLocked]);
  const [lockPw, setLockPw] = useState("");
  const [lockErr, setLockErr] = useState("");
  const [lockBusy, setLockBusy] = useState(false);
  const buildVersion = import.meta.env.VITE_APP_BUILD?.trim() || "";
  const [saleToolbarSlot, setSaleToolbarSlot] = useState<ReactNode>(null);
  const [newSaleConfirmOpen, setNewSaleConfirmOpen] = useState(false);
  const [salesWorkflow, setSalesWorkflow] = useState<SalesWorkflow>("mixed");
  const [autoLockMinutes, setAutoLockMinutes] = useState(0);
  const lastActivityRef = useRef(Date.now());
  const tabsStorageKey = workspaceTabsStorageKey(organization?.id, user?.id);
  const [workspaceTabs, setWorkspaceTabs] = useState<WorkspaceTab[]>(() => readWorkspaceTabs(tabsStorageKey));
  const [syncStatus, setSyncStatus] = useState<{
    pendingEvents: number;
    failedEvents: number;
    cloudConfigured: boolean;
    mode: string;
  } | null>(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: "instant" as ScrollBehavior });
  }, [location.pathname]);

  useEffect(() => {
    function onGlobalSpeedKey(e: KeyboardEvent) {
      if (screenLocked) return;
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const routes: Record<string, string> = {
          "1": "/venta",
          "2": "/",
          "3": "/ventas",
          "4": "/productos",
          "5": "/caja",
          "6": "/clientes",
        };
        const dest = routes[e.key];
        if (dest) {
          e.preventDefault();
          navigate(dest);
          return;
        }
      }
      if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        if (t && t.closest("input, textarea, select, [contenteditable=true]")) return;
        const search = document.querySelector<HTMLInputElement>(
          'main input[type="search"], main input[id*="search"], main input[placeholder*="Buscar"], main input[placeholder*="Código"], main input[placeholder*="Cliente"]',
        );
        if (search && !search.disabled) {
          e.preventDefault();
          search.focus();
          search.select();
        }
      }
    }
    window.addEventListener("keydown", onGlobalSpeedKey);
    return () => window.removeEventListener("keydown", onGlobalSpeedKey);
  }, [navigate, screenLocked]);

  useEffect(() => {
    if (!token) {
      setSyncStatus(null);
      return;
    }
    let cancelled = false;
    const loadSync = () => {
      apiFetch<{ pendingEvents: number; failedEvents: number; cloudConfigured: boolean; mode: string }>(
        "/api/sync/status",
        { token },
      )
        .then((s) => {
          if (!cancelled) setSyncStatus(s);
        })
        .catch(() => {
          if (!cancelled) setSyncStatus(null);
        });
    };
    loadSync();
    const id = window.setInterval(loadSync, 30000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, [token]);

  useEffect(() => {
    if (!token) return;
    const loadShellSettings = () => {
      apiFetch<{ general?: { salesWorkflow?: unknown; posBehavior?: { autoLockMinutes?: unknown } } }>("/api/settings", { token })
        .then((s) => {
          setSalesWorkflow(normalizeSalesWorkflow(s.general?.salesWorkflow));
          const mins = Number(s.general?.posBehavior?.autoLockMinutes);
          setAutoLockMinutes(Number.isFinite(mins) && mins > 0 ? Math.min(240, Math.round(mins)) : 0);
        })
        .catch(() => {
          setSalesWorkflow("mixed");
          setAutoLockMinutes(0);
        });
    };
    loadShellSettings();
    window.addEventListener("pf-settings-saved", loadShellSettings);
    return () => window.removeEventListener("pf-settings-saved", loadShellSettings);
  }, [token]);

  useEffect(() => {
    if (!token || autoLockMinutes <= 0 || screenLocked) return;
    lastActivityRef.current = Date.now();
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    const events: (keyof WindowEventMap)[] = ["pointerdown", "keydown", "mousemove", "touchstart", "wheel"];
    for (const ev of events) window.addEventListener(ev, bump, { passive: true });
    const limitMs = autoLockMinutes * 60_000;
    const id = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= limitMs) {
        setScreenLocked(true);
        setLockPw("");
        setLockErr("");
      }
    }, 15_000);
    return () => {
      for (const ev of events) window.removeEventListener(ev, bump);
      window.clearInterval(id);
    };
  }, [token, autoLockMinutes, screenLocked]);

  useEffect(() => {
    setWorkspaceTabs(readWorkspaceTabs(tabsStorageKey));
  }, [tabsStorageKey]);

  const saveWorkspaceTabs = (next: WorkspaceTab[]) => {
    try {
      localStorage.setItem(tabsStorageKey, JSON.stringify(next));
    } catch {
      /* sin almacenamiento disponible */
    }
  };

  useEffect(() => {
    setWorkspaceTabs((prev) => {
      const desc = resolveTabDescriptor(location.pathname, location.search, prev);
      if (!desc) return prev;
      const existingIdx = prev.findIndex((t) => t.key === desc.key);
      if (existingIdx >= 0) {
        const cur = prev[existingIdx];
        if (cur.path === desc.path && cur.label === desc.label) return prev;
        const updated = [...prev];
        updated[existingIdx] = desc;
        saveWorkspaceTabs(updated);
        return updated;
      }
      const next = [...prev, desc];
      const trimmed = next.length > MAX_WORKSPACE_TABS ? next.slice(next.length - MAX_WORKSPACE_TABS) : next;
      saveWorkspaceTabs(trimmed);
      return trimmed;
    });
  }, [location.pathname, location.search, tabsStorageKey]);

  function closeWorkspaceTab(tab: WorkspaceTab, index: number) {
    if (isNewSaleTabPath(tab.path)) {
      const storageKey = saleDraftStorageKeyFor(tab.path);
      if (storageKey) {
        try {
          sessionStorage.removeItem(storageKey);
        } catch {
          /* sin almacenamiento disponible */
        }
      }
    }
    const remaining = workspaceTabs.filter((t) => t.key !== tab.key);
    setWorkspaceTabs(remaining);
    saveWorkspaceTabs(remaining);
    const activeKey = resolveTabDescriptor(location.pathname, location.search, workspaceTabs)?.key;
    if (tab.key === activeKey) {
      const fallback = remaining[index - 1] ?? remaining[index] ?? remaining[0];
      navigate(fallback?.path ?? "/");
    }
  }

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const saleDoc = isSaleDocumentPath(location.pathname);
  const onSaleDoc = isSaleDocPath(location.pathname) && location.pathname !== "/venta/tactil";
  const currentPath = `${location.pathname}${location.search}`;
  const activeTabKey = resolveTabDescriptor(location.pathname, location.search, workspaceTabs)?.key ?? "";
  const openTabKeys = new Set(workspaceTabs.map((t) => t.key));
  const activeNewSalePath =
    workspaceTabs.find((tab) => tab.path === currentPath && isNewSaleTabPath(tab.path))?.path ??
    workspaceTabs.find((tab) => isNewSaleTabPath(tab.path))?.path ??
    null;

  useEffect(() => {
    if (!saleDoc) setSaleToolbarSlot(null);
  }, [saleDoc]);

  const hideChromeForPrint = /^\/ventas\/[^/]+\/comprobante$/.test(location.pathname);
  /** Documento de venta: menos margen lateral para dejar el ancho a los productos. */
  const saleDocWideLayout = onSaleDoc && !hideChromeForPrint;
  const title = pageTitle(location.pathname);

  async function unlockScreen() {
    if (!token) return;
    setLockErr("");
    setLockBusy(true);
    try {
      const r = await apiFetch<{ ok: boolean }>("/api/auth/verify-password", {
        method: "POST",
        body: JSON.stringify({ password: lockPw }),
        token,
      });
      if (r.ok) {
        setScreenLocked(false);
        setLockPw("");
      } else {
        setLockErr("Contraseña incorrecta.");
      }
    } catch (e) {
      // El servidor responde 401 (o 400 si va vacía) a una clave que no es la del usuario.
      if (e instanceof ApiError && e.status === 429) setLockErr(e.message);
      else setLockErr(e instanceof ApiError && (e.status === 401 || e.status === 400) ? "Contraseña incorrecta." : "No se pudo verificar.");
    } finally {
      setLockBusy(false);
    }
  }

  function doLogout() {
    logout();
    navigate("/login");
  }

  function openNewSale() {
    if (activeNewSalePath) {
      setNewSaleConfirmOpen(true);
      return;
    }
    navigate(NEW_SALE.to);
  }

  function redirectToActiveSale() {
    if (activeNewSalePath) navigate(activeNewSalePath);
    setNewSaleConfirmOpen(false);
  }

  function createAnotherSale() {
    navigate(makeNewSaleTabPath());
    setNewSaleConfirmOpen(false);
  }

  const syncLabel = syncStatus?.cloudConfigured
    ? syncStatus.failedEvents > 0
      ? `${syncStatus.failedEvents} error sync`
      : syncStatus.pendingEvents > 0
        ? `${syncStatus.pendingEvents} pendientes en nube`
        : "Nube lista"
    : null;
  const syncInk = syncStatus?.failedEvents
    ? "text-pf-danger"
    : syncStatus?.pendingEvents
      ? "text-pf-warning"
      : "text-pf-success";

  const hasSaleToolbar = Boolean(saleDoc && saleToolbarSlot && !hideChromeForPrint);

  return (
    <SaleDocumentToolbarSetterContext.Provider value={setSaleToolbarSlot}>
      <div className={`relative isolate flex min-h-screen min-h-dvh flex-col${hideChromeForPrint ? " print:bg-white" : ""}`}>
        {hideChromeForPrint ? null : <AppAmbient className="print:hidden" />}

        <div className="relative z-10 flex min-w-0 flex-1 flex-col">
          {/* Barra superior única de navegación */}
          <header
            className={`pf-app-shell-header sticky top-0 z-20 print:hidden${hideChromeForPrint ? " print:hidden" : ""}`}
          >
            <div className="mx-auto flex h-14 max-w-[90rem] items-center gap-2 px-3 md:gap-3 md:px-5">
              <button
                type="button"
                className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-pf-control-border text-pf-text transition-colors hover:bg-pf-surface md:hidden"
                onClick={() => setMenuOpen(true)}
                aria-expanded={menuOpen}
                aria-controls="mobile-navigation"
                aria-label="Abrir menú principal"
              >
                <Menu className="h-5 w-5 shrink-0" strokeWidth={1.9} aria-hidden />
              </button>

              <NavLink
                to="/"
                className="flex shrink-0 items-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-pf-primary focus-visible:ring-offset-2"
                aria-label="Ir al inicio"
              >
                <BrandLockup size={26} />
              </NavLink>

              <span className="truncate border-l border-pf-border pl-3 text-sm font-bold text-pf-text md:hidden">{title}</span>

              <nav className="hidden min-w-0 flex-1 items-center gap-1 md:flex" aria-label="Navegación principal">
                <button
                  type="button"
                  onClick={openNewSale}
                  title="Nueva venta (Alt+1)"
                  aria-current={onSaleDoc ? "page" : undefined}
                  className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                    onSaleDoc
                      ? "bg-pf-primary-soft text-[color:var(--pf-sidebar-active-ink)] shadow-[inset_0_0_0_1px_var(--pf-primary-mid)]"
                      : "bg-pf-primary text-[color:var(--pf-primary-foreground)] hover:bg-pf-primary-hover"
                  }`}
                >
                  <PlusCircle className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                  <span>Vender</span>
                </button>

                {PRIMARY_ITEMS.filter((item) => canSeeNavItem(user, item)).map((item, idx) => (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.end ?? false}
                    title={`${item.label} (Alt+${idx + 2})`}
                    className={({ isActive }) =>
                      `inline-flex min-h-9 shrink-0 items-center rounded-lg px-2.5 text-sm font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[color:var(--pf-primary-mid)] ${
                        isActive
                          ? "bg-pf-primary-soft text-[color:var(--pf-sidebar-active-ink)] shadow-[inset_0_-2px_0_var(--pf-primary)]"
                          : "text-pf-text-secondary hover:bg-pf-surface hover:text-pf-text"
                      }`
                    }
                  >
                    {item.label}
                  </NavLink>
                ))}

                <MoreNavMenu salesWorkflow={salesWorkflow} openTabKeys={openTabKeys} />
              </nav>

              <div className="ml-auto flex min-w-0 shrink-0 items-center gap-2">
                <div
                  className="hidden min-w-0 items-center gap-1.5 text-xs font-medium text-pf-text-tertiary xl:flex"
                  title={`${organization?.name ?? ""} · ${branch?.name ?? "Sucursal local"} / ${device?.name ?? "Dispositivo local"}`}
                >
                  <Building2 className="h-3.5 w-3.5 shrink-0 text-pf-muted" strokeWidth={1.9} aria-hidden />
                  <span className="hidden max-w-[140px] truncate 2xl:inline">{organization?.name}</span>
                  <span className="hidden text-pf-border-strong 2xl:inline" aria-hidden>
                    ·
                  </span>
                  <span className="max-w-[96px] truncate">
                    {branch?.code ?? "LOCAL"}/{device?.code ?? "CAJA"}
                  </span>
                </div>
                {syncLabel ? (
                  <span
                    className={`hidden items-center gap-1.5 text-xs font-semibold 2xl:inline-flex ${syncInk}`}
                    title={`Estado de sincronización: ${syncLabel}`}
                  >
                    <Cloud className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} aria-hidden />
                    {syncLabel}
                  </span>
                ) : null}
                <OfflineBadge />
                <UserMenu onLock={() => { setScreenLocked(true); setLockPw(""); setLockErr(""); }} onLogout={doLogout} buildVersion={buildVersion} />
              </div>
            </div>

            {/* Franja de pestañas: solo aparece cuando hay 2+ ventas abiertas en paralelo */}
            {!hideChromeForPrint && location.pathname === "/venta" && workspaceTabs.length > 1 ? (
              <div className="border-t border-pf-border bg-pf-surface-muted/85 print:hidden">
                <div
                  role="tablist"
                  aria-label="Ventas simultáneas"
                  className="mx-auto flex max-w-[90rem] items-end gap-1 overflow-x-auto px-3 pt-1.5 [scrollbar-width:none] md:px-5"
                >
                  {workspaceTabs.map((tab, index) => (
                    <WorkspaceTabPill
                      key={tab.key}
                      tab={tab}
                      active={tab.key === activeTabKey}
                      canClose={workspaceTabs.length > 1}
                      onOpen={() => navigate(tab.path)}
                      onClose={() => closeWorkspaceTab(tab, index)}
                    />
                  ))}
                  <button
                    type="button"
                    onClick={createAnotherSale}
                    title="Abrir otra venta simultánea"
                    aria-label="Abrir otra venta simultánea"
                    className="mb-1 ml-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-pf-text-tertiary transition-colors hover:bg-white/75 hover:text-pf-text"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden />
                  </button>
                </div>
              </div>
            ) : null}

            {hasSaleToolbar ? (
              <div className="border-t border-pf-border bg-pf-surface-elevated print:hidden">
                <div className="mx-auto max-w-[90rem] overflow-x-auto overscroll-x-contain [scrollbar-width:none]">
                  <div
                    className="pf-document-toolbar-actions flex min-h-11 flex-row items-center gap-1.5 px-3 py-1 md:px-5"
                    role="toolbar"
                    aria-label="Acciones del documento"
                  >
                    {saleToolbarSlot}
                  </div>
                </div>
              </div>
            ) : null}
          </header>

          <main
            className={`mx-auto w-full max-w-[90rem] min-w-0 flex-1 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:py-5 md:pb-8 ${
              hideChromeForPrint
                ? "px-4 md:px-6 print:bg-white print:p-4 md:print:px-8"
                : saleDocWideLayout
                  ? "px-2 sm:px-3 md:px-5"
                  : "px-3 sm:px-4 md:px-5"
            }`}
          >
            {children ?? <Outlet />}
          </main>
        </div>

        {/* Menú móvil */}
        {menuOpen ? (
          <div className="fixed inset-0 z-40 md:hidden">
            <button
              type="button"
              className="pf-mobile-menu-scrim absolute inset-0"
              aria-label="Cerrar menú"
              onClick={() => setMenuOpen(false)}
            />
            <aside
              id="mobile-navigation"
              role="dialog"
              aria-modal="true"
              aria-label="Menú principal"
              className="pf-sidebar-shell absolute left-0 top-0 flex h-full w-[min(86vw,17rem)] flex-col pt-[env(safe-area-inset-top)]"
            >
              <div className="flex h-14 shrink-0 items-center justify-between border-b border-[color:var(--pf-sidebar-border)] px-3">
                <BrandLockup size={28} />
                <button
                  type="button"
                  className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-pf-border text-pf-text-secondary"
                  onClick={() => setMenuOpen(false)}
                  aria-label="Cerrar"
                >
                  <X className="h-5 w-5" strokeWidth={1.9} aria-hidden />
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3">
                <SidebarNav expanded salesWorkflow={salesWorkflow} onNavigate={() => setMenuOpen(false)} onSaleDoc={onSaleDoc} onNewSale={openNewSale} />
              </div>
              <div className="shrink-0 space-y-2 border-t border-[color:var(--pf-sidebar-border)] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <p className="truncate text-xs text-pf-muted">{user?.displayName}</p>
                <Button variant="secondary" className="w-full" onClick={doLogout}>
                  <LogOut className="h-4 w-4 shrink-0" strokeWidth={1.9} aria-hidden />
                  Salir
                </Button>
              </div>
            </aside>
          </div>
        ) : null}

        {screenLocked ? (
          <div className="fixed inset-0 z-[100] flex items-center justify-center bg-[color:var(--pf-modal-scrim-from)] px-4 backdrop-blur-sm print:hidden">
            <div
              ref={lockBoxRef}
              role="dialog"
              aria-modal="true"
              aria-label="Pantalla bloqueada"
              className="w-full max-w-sm rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface-elevated p-6 shadow-[var(--pf-shadow-warm-xl)]"
            >
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-pf-primary-soft text-pf-primary-hover">
                <Lock className="h-5 w-5" strokeWidth={2} aria-hidden />
              </div>
              <p className="text-center text-base font-semibold text-pf-text">Pantalla bloqueada</p>
              <p className="mt-1 text-center text-xs text-pf-muted">
                {user?.displayName ? `${user.displayName} · ` : ""}Ingrese su contraseña para continuar.
              </p>
              <input
                type="password"
                autoFocus
                autoComplete="current-password"
                className="mt-4 w-full rounded-lg border border-pf-border bg-pf-surface-elevated px-3 py-2.5 text-sm text-pf-text"
                placeholder="Contraseña"
                value={lockPw}
                onChange={(e) => setLockPw(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void unlockScreen();
                }}
              />
              {lockErr ? <p className="mt-2 text-center text-xs font-medium text-pf-danger">{lockErr}</p> : null}
              <Button type="button" className="mt-4 w-full min-h-11" disabled={lockBusy} onClick={() => void unlockScreen()}>
                {lockBusy ? "Verificando…" : "Desbloquear"}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setScreenLocked(false);
                  doLogout();
                }}
                className="mt-3 block w-full text-center text-xs font-medium text-pf-muted transition hover:text-pf-text"
              >
                Cerrar sesión / cambiar de usuario
              </button>
            </div>
          </div>
        ) : null}

        {newSaleConfirmOpen ? (
          <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[color:var(--pf-modal-scrim-from)] px-4 print:hidden">
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="new-sale-confirm-title"
              className="w-full max-w-md rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface-elevated p-5 shadow-[var(--pf-shadow-warm-xl)]"
            >
              <p id="new-sale-confirm-title" className="text-base font-semibold text-pf-text">
                Ya existe una venta activa
              </p>
              <p className="mt-2 text-sm leading-6 text-pf-muted">
                ¿Quieres redirigirte a esta venta o crear una nueva?
              </p>
              <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                <Button type="button" variant="secondary" className="min-h-11" onClick={redirectToActiveSale}>
                  Ir a venta activa
                </Button>
                <Button type="button" className="min-h-11" onClick={createAnotherSale}>
                  Crear nueva
                </Button>
              </div>
            </div>
          </div>
        ) : null}
        {!hideChromeForPrint ? <OnboardingWizard /> : null}
      </div>
    </SaleDocumentToolbarSetterContext.Provider>
  );
}
