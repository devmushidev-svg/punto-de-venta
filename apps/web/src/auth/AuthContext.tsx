import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { saveTrustedDevice, trustedDeviceFor } from "../lib/companyAccess";
import { apiFetch, clearSessionToken, getApiBase, getSessionToken, ME_CACHE_KEY, saveSessionToken, SESSION_KEY } from "../api/client";
import { saveRecentOperator } from "../lib/recentOperators";
import { saveScreenLock } from "../lib/screenLock";
import { cachedMeOnFailure } from "../lib/meCache";

export type UserInfo = {
  id: string;
  username: string;
  displayName: string;
  role: string;
  /** Permisos efectivos (P6); el admin no depende de esta lista en UI. */
  effectivePermissions?: string[];
};

export type OrgInfo = {
  id: string;
  slug: string;
  name: string;
  currencySymbol: string;
  country?: string;
  /** Solo al entrar: empresa recién creada que aún no pasó por el asistente de bienvenida. */
  onboardingPending?: boolean;
};

type LoginResponse = {
  token: string;
  onboardingPending?: boolean;
  trustedDevice?: string;
  user: UserInfo;
  organization: OrgInfo;
  branch?: BranchInfo;
  device?: DeviceInfo;
};

export type BranchInfo = { id: string; code: string; name: string };
export type DeviceInfo = { id: string; code: string; name: string; mode: string; invoiceSeries: string };

type MeResponse = { user: UserInfo; organization: OrgInfo; branch?: BranchInfo; device?: DeviceInfo };

type AuthState = {
  token: string | null;
  user: UserInfo | null;
  organization: OrgInfo | null;
  branch: BranchInfo | null;
  device: DeviceInfo | null;
  loading: boolean;
  login: (p: {
    organizationSlug?: string;
    organizationId?: string;
    username: string;
    password: string;
  }) => Promise<OrgInfo>;
  /** Entrada directa con la llave de un solo uso que entrega el alta de la empresa. */
  loginWithSetupToken: (setupToken: string) => Promise<OrgInfo>;
  logout: () => void;
  refreshMe: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(getSessionToken);
  const [user, setUser] = useState<UserInfo | null>(null);
  const [organization, setOrganization] = useState<OrgInfo | null>(null);
  const [branch, setBranch] = useState<BranchInfo | null>(null);
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    const t = getSessionToken();
    if (!t) {
      setToken(null);
      setUser(null);
      setOrganization(null);
      setBranch(null);
      setDevice(null);
      setLoading(false);
      return;
    }
    const applyMe = (me: MeResponse) => {
      setToken(t);
      setUser(me.user);
      setOrganization(me.organization);
      setBranch(me.branch ?? null);
      setDevice(me.device ?? null);
    };
    try {
      const me = await apiFetch<MeResponse>("/api/auth/me", { token: t });
      if (t !== getSessionToken()) return;
      try {
        localStorage.setItem(ME_CACHE_KEY, JSON.stringify({ token: t, me }));
      } catch {
        /* sin espacio: solo se pierde la copia */
      }
      setToken(t);
      setUser(me.user);
      setOrganization(me.organization);
      setBranch(me.branch ?? null);
      setDevice(me.device ?? null);
      saveRecentOperator({
        orgId: me.organization.id,
        orgSlug: me.organization.slug,
        orgName: me.organization.name,
        username: me.user.username,
        displayName: me.user.displayName,
        role: me.user.role,
      });
    } catch (e) {
      if (t !== getSessionToken()) return;
      // Sin internet o con el servidor caído se sigue con la copia; solo un 401/403 cierra la sesión.
      const cached = cachedMeOnFailure<MeResponse>(e, t, localStorage.getItem(ME_CACHE_KEY));
      if (cached) {
        applyMe(cached);
        return;
      }
      clearSessionToken();
      setToken(null);
      setUser(null);
      setOrganization(null);
      setBranch(null);
      setDevice(null);
    } finally {
      const current = getSessionToken();
      if (!current || current === t) setLoading(false);
    }
  }, []);

  useEffect(() => {
    localStorage.removeItem("pf_token");
    refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    function onPermStale() {
      setToken(null);
      setUser(null);
      setOrganization(null);
      setBranch(null);
      setDevice(null);
    }
    window.addEventListener("pf-auth-stale", onPermStale);
    function onSessionChanged(event: StorageEvent) {
      if (event.key === SESSION_KEY) {
        setLoading(true);
        void refreshMe();
      }
    }
    window.addEventListener("storage", onSessionChanged);
    return () => {
      window.removeEventListener("pf-auth-stale", onPermStale);
      window.removeEventListener("storage", onSessionChanged);
    };
  }, [refreshMe]);

  const applySession = useCallback(
    (res: LoginResponse, apiBase: string) => {
      saveSessionToken(res.token, apiBase);
      saveTrustedDevice(res.organization.slug, res.trustedDevice);
      // Quien entra con su clave no hereda la pantalla bloqueada del turno anterior.
      saveScreenLock(false);
      setToken(res.token);
      setUser(res.user);
      setOrganization(res.organization);
      setBranch(res.branch ?? null);
      setDevice(res.device ?? null);
      saveRecentOperator({
        orgId: res.organization.id,
        orgSlug: res.organization.slug,
        orgName: res.organization.name,
        username: res.user.username,
        displayName: res.user.displayName,
        role: res.user.role,
      });
      return { ...res.organization, onboardingPending: res.onboardingPending === true };
    },
    []
  );

  const login = useCallback(
    async (p: { organizationSlug?: string; organizationId?: string; username: string; password: string }) => {
      const apiBase = getApiBase();
      const res = await apiFetch<LoginResponse>("/auth/login", {
        method: "POST",
        token: null,
        body: JSON.stringify({
          organizationSlug: p.organizationSlug,
          organizationId: p.organizationId,
          username: p.username,
          password: p.password,
          trustedDevice: trustedDeviceFor(p.organizationSlug),
        }),
      });
      if (getApiBase() !== apiBase) throw new Error("La conexión cambió. Intenta iniciar sesión de nuevo.");
      return applySession(res, apiBase);
    },
    [applySession]
  );

  const loginWithSetupToken = useCallback(
    async (setupToken: string) => {
      const apiBase = getApiBase();
      const res = await apiFetch<LoginResponse>("/auth/setup-session", {
        method: "POST",
        token: null,
        body: JSON.stringify({ token: setupToken }),
      });
      return applySession(res, apiBase);
    },
    [applySession]
  );

  const logout = useCallback(() => {
    saveScreenLock(false);
    clearSessionToken();
    setToken(null);
    setUser(null);
    setOrganization(null);
    setBranch(null);
    setDevice(null);
  }, []);

  const value = useMemo(
    () => ({ token, user, organization, branch, device, loading, login, loginWithSetupToken, logout, refreshMe }),
    [token, user, organization, branch, device, loading, login, loginWithSetupToken, logout, refreshMe]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth outside provider");
  return ctx;
}
