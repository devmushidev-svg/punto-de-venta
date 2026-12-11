import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useAuth } from "./auth/AuthContext";
import { SalesHubLayout } from "./layouts/SalesHubLayout";
import { hasPermission, PERMISSION_KEYS, type PermissionKey } from "./lib/permissions";
import { CreateCompanyPage } from "./pages/CreateCompanyPage";
import { LoginPage } from "./pages/LoginPage";
import { WelcomePage } from "./pages/WelcomePage";

const AppShell = lazy(() => import("./layouts/AppShell").then((m) => ({ default: m.AppShell })));
const HelpPage = lazy(() => import("./pages/HelpPage").then((m) => ({ default: m.HelpPage })));
const PublicHelpPage = lazy(() => import("./pages/PublicHelpPage").then((m) => ({ default: m.PublicHelpPage })));
const CompanyEntryPage = lazy(() => import("./pages/CompanyEntryPage").then((m) => ({ default: m.CompanyEntryPage })));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })));
const DashboardPage = lazy(() => import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage })));
const ProductsPage = lazy(() => import("./pages/ProductsPage").then((m) => ({ default: m.ProductsPage })));
const NewSalePage = lazy(() => import("./pages/NewSalePage").then((m) => ({ default: m.NewSalePage })));
const SaleProductSearchPage = lazy(() =>
  import("./pages/SaleProductSearchPage").then((m) => ({ default: m.SaleProductSearchPage }))
);
const TouchSalePage = lazy(() => import("./pages/TouchSalePage").then((m) => ({ default: m.TouchSalePage })));
const QuotesListPage = lazy(() => import("./pages/QuotesListPage").then((m) => ({ default: m.QuotesListPage })));
const NewQuotePage = lazy(() => import("./pages/NewQuotePage").then((m) => ({ default: m.NewQuotePage })));
const SupplierOrdersPage = lazy(() => import("./pages/SupplierOrdersPage").then((m) => ({ default: m.SupplierOrdersPage })));
const StockTransfersPage = lazy(() => import("./pages/StockTransfersPage").then((m) => ({ default: m.StockTransfersPage })));
const InventoryAuditPage = lazy(() => import("./pages/InventoryAuditPage").then((m) => ({ default: m.InventoryAuditPage })));
const ExpensesPage = lazy(() => import("./pages/ExpensesPage").then((m) => ({ default: m.ExpensesPage })));
const EmployeesPage = lazy(() => import("./pages/EmployeesPage").then((m) => ({ default: m.EmployeesPage })));
const PayrollPage = lazy(() => import("./pages/PayrollPage").then((m) => ({ default: m.PayrollPage })));
const SalesPage = lazy(() => import("./pages/SalesPage").then((m) => ({ default: m.SalesPage })));
const SaleTicketPage = lazy(() => import("./pages/SaleTicketPage").then((m) => ({ default: m.SaleTicketPage })));
const SaleComprobantePage = lazy(() => import("./pages/SaleComprobantePage").then((m) => ({ default: m.SaleComprobantePage })));
const CustomersPage = lazy(() => import("./pages/CustomersPage").then((m) => ({ default: m.CustomersPage })));
const PurchasesPage = lazy(() => import("./pages/PurchasesPage").then((m) => ({ default: m.PurchasesPage })));
const SuppliersPage = lazy(() => import("./pages/SuppliersPage").then((m) => ({ default: m.SuppliersPage })));
const CashPage = lazy(() => import("./pages/CashPage").then((m) => ({ default: m.CashPage })));
const AccountsReceivablePage = lazy(() =>
  import("./pages/AccountsReceivablePage").then((m) => ({ default: m.AccountsReceivablePage }))
);
const AccountsPayablePage = lazy(() =>
  import("./pages/AccountsPayablePage").then((m) => ({ default: m.AccountsPayablePage }))
);
const ReportsPage = lazy(() => import("./pages/ReportsPage").then((m) => ({ default: m.ReportsPage })));
const SettingsPage = lazy(() => import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const CompanyInfoPage = lazy(() => import("./pages/CompanyInfoPage").then((m) => ({ default: m.CompanyInfoPage })));
const UsersPage = lazy(() => import("./pages/UsersPage").then((m) => ({ default: m.UsersPage })));
const AuditPage = lazy(() => import("./pages/AuditPage").then((m) => ({ default: m.AuditPage })));
function RouteFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center text-sm text-pf-muted" aria-busy="true">
      Cargando vista…
    </div>
  );
}

function NewSaleRoute() {
  const location = useLocation();
  return <NewSalePage key={`${location.pathname}${location.search}`} />;
}

function Protected({ children }: { children: ReactNode }) {
  const { token, loading } = useAuth();
  useEffect(() => {
    if (!token) return;
    const warm = () => {
      void import("./pages/NewSalePage");
      void import("./pages/DashboardPage");
      void import("./pages/SalesPage");
      void import("./pages/ProductsPage");
      void import("./pages/CashPage");
      void import("./pages/CustomersPage");
      void import("./pages/SaleTicketPage");
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (typeof w.requestIdleCallback === "function") {
      const id = w.requestIdleCallback(warm, { timeout: 1500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = window.setTimeout(warm, 600);
    return () => window.clearTimeout(t);
  }, [token]);
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-pf-surface text-pf-muted">
        Cargando…
      </div>
    );
  }
  if (!token) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequirePermission({ permission, children }: { permission: PermissionKey; children: ReactNode }) {
  const { user } = useAuth();
  if (!hasPermission(user, permission)) return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role !== "admin") return <Navigate to="/" replace />;
  return <>{children}</>;
}

function RequireAnyPermission({ permissions, children }: { permissions: PermissionKey[]; children: ReactNode }) {
  const { user } = useAuth();
  const ok = permissions.some((p) => hasPermission(user, p));
  if (!ok) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/** Administrador o al menos uno de los permisos (p. ej. RH solo lectura). */
function RequireAdminOrAnyPermission({ permissions, children }: { permissions: PermissionKey[]; children: ReactNode }) {
  const { user } = useAuth();
  if (user?.role === "admin") return <>{children}</>;
  const ok = permissions.some((p) => hasPermission(user, p));
  if (!ok) return <Navigate to="/" replace />;
  return <>{children}</>;
}

export default function App() {
  return (
    <Routes>
      <Route path="/ayuda-publica" element={<Suspense fallback={<RouteFallback />}><PublicHelpPage /></Suspense>} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/crear-empresa" element={<CreateCompanyPage />} />
      <Route path="/bienvenida" element={<WelcomePage />} />
      <Route path="/e/:codigo" element={<Suspense fallback={<RouteFallback />}><CompanyEntryPage /></Suspense>} />
      <Route path="/restablecer" element={<Suspense fallback={<RouteFallback />}><ResetPasswordPage /></Suspense>} />
      <Route
        path="/"
        element={
          <Protected>
            <Suspense fallback={<RouteFallback />}>
              <AppShell />
            </Suspense>
          </Protected>
        }
      >
        <Route index element={<DashboardPage />} />
        <Route path="productos" element={<ProductsPage />} />
        <Route path="venta" element={<NewSaleRoute />} />
        <Route path="venta/buscar-producto" element={<SaleProductSearchPage />} />
        <Route
          path="ventas/:id/editar"
          element={
            <RequireAdmin>
              <NewSalePage />
            </RequireAdmin>
          }
        />
        <Route path="venta/tactil" element={<TouchSalePage />} />
        <Route path="venta/preventas" element={<Navigate to="/ventas/preventas" replace />} />
        <Route path="venta/preventas/nueva" element={<Navigate to="/ventas/preventas/nueva" replace />} />
        <Route path="cotizaciones" element={<QuotesListPage variant="full" />} />
        <Route path="cotizaciones/nueva" element={<NewQuotePage backTo="/cotizaciones" titleNew="Nueva cotización" />} />
        <Route
          path="cotizaciones/:quoteId/editar"
          element={<NewQuotePage backTo="/cotizaciones" titleNew="Nueva cotización" titleEdit="Editar cotización" />}
        />
        <Route path="pedidos-proveedor" element={<SupplierOrdersPage />} />
        <Route path="traslados" element={<StockTransfersPage />} />
        <Route path="ventas" element={<SalesPage />} />
        <Route path="ventas/preventas" element={<SalesHubLayout />}>
          <Route index element={<QuotesListPage variant="preventas" />} />
          <Route
            path="nueva"
            element={<NewQuotePage backTo="/ventas/preventas" titleNew="Nueva PreVenta" />}
          />
          <Route
            path=":quoteId/editar"
            element={
              <NewQuotePage backTo="/ventas/preventas" titleNew="Nueva PreVenta" titleEdit="Editar PreVenta" />
            }
          />
        </Route>
        <Route path="ventas/:id/comprobante" element={<SaleComprobantePage />} />
        <Route path="ventas/:id/ticket" element={<SaleTicketPage />} />
        <Route path="clientes" element={<CustomersPage />} />
        <Route
          path="compras"
          element={
            <RequireAnyPermission
              permissions={[PERMISSION_KEYS.PURCHASES_RECORD, PERMISSION_KEYS.PURCHASES_VIEW]}
            >
              <PurchasesPage />
            </RequireAnyPermission>
          }
        />
        <Route path="proveedores" element={<SuppliersPage />} />
        <Route path="caja" element={<CashPage />} />
        <Route
          path="cxc"
          element={
            <RequirePermission permission={PERMISSION_KEYS.ACCOUNTS_RECEIVABLE}>
              <AccountsReceivablePage />
            </RequirePermission>
          }
        />
        <Route
          path="cxp"
          element={
            <RequirePermission permission={PERMISSION_KEYS.ACCOUNTS_PAYABLE}>
              <AccountsPayablePage />
            </RequirePermission>
          }
        />
        <Route path="reportes" element={<ReportsPage />} />
        <Route path="auditoria-inventario" element={<InventoryAuditPage />} />
        <Route
          path="gastos"
          element={
            <RequireAdminOrAnyPermission permissions={[PERMISSION_KEYS.EXPENSES_VIEW]}>
              <ExpensesPage />
            </RequireAdminOrAnyPermission>
          }
        />
        <Route path="empleados" element={<EmployeesPage />} />
        <Route
          path="planillas"
          element={
            <RequireAdminOrAnyPermission permissions={[PERMISSION_KEYS.PAYROLL_VIEW]}>
              <PayrollPage />
            </RequireAdminOrAnyPermission>
          }
        />
        <Route path="configuracion" element={<SettingsPage />} />
        <Route path="ayuda" element={<HelpPage />} />
        <Route path="empresa" element={<CompanyInfoPage />} />
        <Route path="usuarios" element={<UsersPage />} />
        <Route path="bitacora" element={<AuditPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
