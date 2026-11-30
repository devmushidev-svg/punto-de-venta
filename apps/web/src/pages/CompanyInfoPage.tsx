import { Save } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { PageHero } from "../components/PageHero";
import { apiFetch, apiUrl } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, Field, Input, Select, Textarea } from "../components/ui";

export type OrganizationFull = {
  id: string;
  slug: string;
  name: string;
  slogan: string | null;
  taxIdType: string | null;
  taxId: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  department: string | null;
  zip: string | null;
  recoveryEmail: string | null;
  country: string;
  currency: string;
  currencySymbol: string;
  language: string;
  logoUrl: string | null;
};

const empty: OrganizationFull = {
  id: "",
  slug: "",
  name: "",
  slogan: null,
  taxIdType: "RTN",
  taxId: null,
  phone: null,
  email: null,
  website: null,
  address: null,
  city: null,
  department: null,
  zip: null,
  recoveryEmail: null,
  country: "HN",
  currency: "HNL",
  currencySymbol: "L",
  language: "es",
  logoUrl: null,
};

const TAX_ID_TYPES = ["RTN", "RUC", "NIT", "Otro"] as const;

const COUNTRY_OPTIONS = [
  { code: "HN", label: "Honduras" },
  { code: "GT", label: "Guatemala" },
  { code: "SV", label: "El Salvador" },
  { code: "NI", label: "Nicaragua" },
  { code: "CR", label: "Costa Rica" },
  { code: "PA", label: "Panamá" },
  { code: "US", label: "Estados Unidos" },
] as const;

const LANG_OPTIONS = [
  { code: "es", label: "Español" },
  { code: "en", label: "English" },
] as const;

/**
 * Achica el logo en el navegador antes de subirlo (máx. 600×300 px).
 * Así una foto de celular de varios MB queda en unas decenas de KB. PNG para
 * conservar el fondo transparente; si aun así pesa mucho, JPEG con fondo blanco.
 */
async function shrinkLogo(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 600 / bitmap.width, 300 / bitmap.height);
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo preparar la imagen");
  ctx.drawImage(bitmap, 0, 0, w, h);
  const toBlob = (type: string, quality?: number) =>
    new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo preparar la imagen"))), type, quality),
    );
  const png = await toBlob("image/png");
  if (png.size <= 150 * 1024) return png;
  ctx.globalCompositeOperation = "destination-over";
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  return toBlob("image/jpeg", 0.85);
}

function logoPreviewSrc(url: string | null | undefined): string {
  const u = (url ?? "").trim();
  if (!u) return "";
  if (u.startsWith("/")) return apiUrl(u);
  return u;
}

function mergeOrg(o: OrganizationFull): OrganizationFull {
  return {
    ...empty,
    ...o,
    taxIdType: o.taxIdType ?? "RTN",
    country: o.country || "HN",
    currency: o.currency || "HNL",
    currencySymbol: o.currencySymbol || "L",
    language: o.language || "es",
  };
}

export function CompanyInfoPage() {
  const { token, user, refreshMe } = useAuth();
  const admin = user?.role === "admin";
  const [org, setOrg] = useState<OrganizationFull | null>(null);
  const [form, setForm] = useState<OrganizationFull>(empty);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoUploading, setLogoUploading] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const preview = useMemo(() => {
    const locale = form.language === "en" ? "en-HN" : "es-HN";
    const dateStr = new Date().toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });
    let moneyStr = "";
    try {
      moneyStr = new Intl.NumberFormat(locale, {
        style: "currency",
        currency: form.currency || "HNL",
        minimumFractionDigits: 2,
      }).format(1000);
    } catch {
      moneyStr = `${form.currencySymbol} 1,000.00`;
    }
    return { dateStr, moneyStr };
  }, [form.language, form.currency, form.currencySymbol]);

  useEffect(() => {
    if (!token) return;
    setLoading(true);
    apiFetch<OrganizationFull>("/api/organizations/current", { token })
      .then((o) => {
        const m = mergeOrg(o as OrganizationFull);
        setOrg(m);
        setForm(m);
      })
      .catch(() => setOrg(null))
      .finally(() => setLoading(false));
  }, [token]);

  async function uploadLogoFile(file: File | null) {
    if (!token || !admin || !file) return;
    setErr("");
    setMsg("");
    setLogoUploading(true);
    try {
      if (!file.type.startsWith("image/")) throw new Error("Elija una imagen (PNG, JPEG o WebP)");
      const fd = new FormData();
      const small = await shrinkLogo(file);
      fd.append("file", small, small.type === "image/png" ? "logo.png" : "logo.jpg");
      const data = await apiFetch<{ logoUrl?: string | null }>("/api/org/logo", { method: "POST", body: fd, token });
      if (data.logoUrl != null) setForm((f) => ({ ...f, logoUrl: data.logoUrl ?? null }));
      setMsg("Logo subido correctamente.");
      await refreshMe();
      const updated = await apiFetch<OrganizationFull>("/api/organizations/current", { token });
      setForm(mergeOrg(updated as OrganizationFull));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo subir el logo");
    } finally {
      setLogoUploading(false);
    }
  }

  async function removeLogo() {
    if (!token || !admin) return;
    setErr("");
    setMsg("");
    setLogoUploading(true);
    try {
      await apiFetch("/api/organizations/current", { method: "PATCH", body: JSON.stringify({ logoUrl: "" }), token });
      setForm((f) => ({ ...f, logoUrl: null }));
      setMsg("Logo quitado.");
      await refreshMe();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo quitar el logo");
    } finally {
      setLogoUploading(false);
    }
  }

  async function save() {
    if (!token || !admin) return;
    setErr("");
    setMsg("");
    setSaving(true);
    try {
      await apiFetch("/api/organizations/current", {
        method: "PATCH",
        token,
        body: JSON.stringify({
          name: form.name,
          slogan: form.slogan || "",
          taxIdType: form.taxIdType || "RTN",
          taxId: form.taxId || "",
          phone: form.phone || "",
          email: form.email || "",
          website: form.website || "",
          address: form.address || "",
          city: form.city || "",
          department: form.department || "",
          zip: form.zip || "",
          recoveryEmail: form.recoveryEmail || "",
          country: form.country,
          currency: form.currency,
          currencySymbol: form.currencySymbol,
          language: form.language,
          logoUrl: form.logoUrl || "",
        }),
      });
      setMsg("Cambios guardados.");
      await refreshMe();
      const updated = await apiFetch<OrganizationFull>("/api/organizations/current", { token });
      const m = mergeOrg(updated as OrganizationFull);
      setOrg(m);
      setForm(m);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <p className="rounded-2xl border border-white/50 bg-white/70 px-4 py-6 text-center font-medium text-pf-muted">
        Cargando información de la empresa…
      </p>
    );
  }
  if (!org) {
    return (
      <p className="rounded-2xl border border-pf-danger-soft bg-pf-danger-soft/90 px-4 py-4 text-center font-medium text-pf-danger">
        No se pudo cargar la empresa.
      </p>
    );
  }

  const ro = !admin;

  return (
    <div className="max-w-5xl space-y-6 pf-safe-page">
      <PageHero title={"Información de la empresa"}>
        <p className="pf-page-lead">
          Datos fiscales, contacto, logo y moneda; se usan en tickets y documentos.
        </p>
        {!admin ? (
          <p className="mt-3 rounded-2xl border border-pf-warning-soft bg-pf-warning-soft px-3 py-2.5 text-sm font-medium text-pf-warning shadow-sm">
            Solo los administradores pueden editar.
          </p>
        ) : null}
      </PageHero>

      <Card className="p-5 shadow-lg md:p-6">
        <div className="grid gap-8 lg:grid-cols-2 lg:gap-10">
          <div className="space-y-8">
            <section>
              <h2 className="text-sm font-semibold text-pf-muted mb-3">Datos generales</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Nombre de la empresa" className="sm:col-span-2">
                  <Input
                    value={form.name}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                  />
                </Field>
                <Field label="Eslogan" className="sm:col-span-2">
                  <Input
                    value={form.slogan ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, slogan: e.target.value }))}
                  />
                </Field>
                {/* Datos fiscales aparte: antes "Número" junto a "Teléfono" se confundía con el celular. */}
                <div className="sm:col-span-2 rounded-[var(--radius-pf)] border border-pf-border bg-pf-surface p-3">
                  <p className="mb-2 text-xs font-semibold text-pf-text-secondary">Datos fiscales (salen en las facturas)</p>
                  <div className="grid gap-3 sm:grid-cols-[96px_1fr]">
                    <Field label="Tipo">
                      <Select
                        value={form.taxIdType ?? "RTN"}
                        disabled={ro}
                        onChange={(e) => setForm((f) => ({ ...f, taxIdType: e.target.value }))}
                      >
                        {TAX_ID_TYPES.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </Select>
                    </Field>
                    <Field label={(form.taxIdType ?? "RTN") === "RTN" ? "RTN de la empresa" : `Número de ${form.taxIdType === "Otro" ? "registro" : form.taxIdType}`}>
                      <Input
                        value={form.taxId ?? ""}
                        disabled={ro}
                        inputMode={(form.taxIdType ?? "RTN") === "RTN" ? "numeric" : undefined}
                        onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))}
                        placeholder={(form.taxIdType ?? "RTN") === "RTN" ? "Ej. 08011990123456" : ""}
                      />
                    </Field>
                    {(form.taxIdType ?? "RTN") === "RTN" ? (
                      <p className="text-xs text-pf-muted sm:col-start-2 -mt-2">14 dígitos, sin guiones. No es el teléfono.</p>
                    ) : null}
                  </div>
                </div>
                <p className="sm:col-span-2 -mb-1 mt-1 text-xs font-semibold text-pf-text-secondary">Contacto</p>
                <Field label="Teléfono o celular">
                  <Input
                    type="tel"
                    value={form.phone ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="Ej. 9999-9999"
                  />
                </Field>
                <Field label="Correo electrónico">
                  <Input
                    type="email"
                    value={form.email ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                  />
                </Field>
                <Field label="Sitio web" className="sm:col-span-2">
                  <Input
                    value={form.website ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
                  />
                </Field>
              </div>
            </section>

            <section>
              <h2 className="text-sm font-semibold text-pf-muted mb-3">Dirección fiscal</h2>
              <Field label="Dirección">
                <Textarea
                  value={form.address ?? ""}
                  disabled={ro}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  rows={3}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-3 mt-3">
                <Field label="Ciudad">
                  <Input
                    value={form.city ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                  />
                </Field>
                <Field label="Departamento">
                  <Input
                    value={form.department ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
                  />
                </Field>
                <Field label="Código postal">
                  <Input
                    value={form.zip ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, zip: e.target.value }))}
                  />
                </Field>
              </div>
            </section>

            <section>
              <h2 className="text-sm font-semibold text-pf-muted mb-3">Correo de recuperación</h2>
              <Field label="Correo para recuperación de acceso">
                <Input
                  type="email"
                  value={form.recoveryEmail ?? ""}
                  disabled={ro}
                  onChange={(e) => setForm((f) => ({ ...f, recoveryEmail: e.target.value }))}
                />
              </Field>
            </section>
          </div>

          <div className="space-y-8">
            <section>
              <h2 className="text-sm font-semibold text-pf-muted mb-3">Logo</h2>
              <p className="text-xs text-pf-muted mb-2">
                PNG, JPEG o WebP. Se ajusta de tamaño solo; queda mejor con fondo transparente. Sale en el comprobante y en el PDF.
              </p>
              {admin ? (
                <Field label="Subir imagen" className="mb-3">
                  <Input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={logoUploading}
                    className="text-sm"
                    onChange={(e) => void uploadLogoFile(e.target.files?.[0] ?? null)}
                  />
                </Field>
              ) : null}
              {/* Un logo subido se guarda incrustado (data:image…): no tiene sentido mostrar ese texto. */}
              {form.logoUrl?.startsWith("data:") ? null : (
                <Field label="O pegue la dirección web de una imagen (opcional)">
                  <Input
                    value={form.logoUrl ?? ""}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, logoUrl: e.target.value }))}
                    placeholder="https://…"
                  />
                </Field>
              )}
              <div className="mt-3 flex min-h-[120px] items-center justify-center rounded-[var(--radius-pf)] border-2 border-dashed border-pf-border bg-pf-surface p-4">
                {form.logoUrl ? (
                  <img
                    src={logoPreviewSrc(form.logoUrl)}
                    alt=""
                    className="max-h-28 max-w-full object-contain"
                  />
                ) : (
                  <span className="text-sm text-pf-muted">Vista previa del logo</span>
                )}
              </div>
              {admin && form.logoUrl ? (
                <Button type="button" variant="ghost" className="mt-2 text-sm" disabled={logoUploading} onClick={() => void removeLogo()}>
                  Quitar logo
                </Button>
              ) : null}
            </section>

            <section className="rounded-2xl border border-pf-warning-soft/40 bg-pf-primary-soft p-4 shadow-md">
              <h2 className="mb-3 text-sm font-semibold text-pf-text">Idioma / formato de fecha y moneda</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Idioma">
                  <Select
                    value={form.language}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, language: e.target.value }))}
                  >
                    {LANG_OPTIONS.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="País">
                  <Select
                    value={form.country}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, country: e.target.value }))}
                  >
                    {COUNTRY_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Moneda (código ISO)">
                  <Input
                    value={form.currency}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, currency: e.target.value }))}
                  />
                </Field>
                <Field label="Símbolo">
                  <Input
                    value={form.currencySymbol}
                    disabled={ro}
                    onChange={(e) => setForm((f) => ({ ...f, currencySymbol: e.target.value }))}
                  />
                </Field>
              </div>
              <div className="mt-4 rounded-lg bg-white/80 border border-pf-border px-3 py-2 text-sm space-y-1">
                <p>
                  <span className="text-pf-muted">FECHA: </span>
                  <strong>{preview.dateStr}</strong>
                </p>
                <p>
                  <span className="text-pf-muted">MONEDA: </span>
                  <strong>{preview.moneyStr}</strong>
                </p>
              </div>
            </section>
          </div>
        </div>

        {err ? (
          <p className="mt-6 rounded-xl border border-pf-danger-soft bg-pf-danger-soft/80 px-3 py-2 text-sm font-medium text-pf-danger">{err}</p>
        ) : null}
        {msg ? (
          <p className="mt-6 rounded-xl border border-pf-success-soft bg-pf-success-soft/80 px-3 py-2 text-sm font-medium text-pf-success">{msg}</p>
        ) : null}

        {admin ? (
          <div className="mt-6 flex justify-end border-t border-pf-border/80 pt-6">
            <Button type="button" className="min-h-[52px] w-full shadow-lg sm:w-auto sm:min-h-11" onClick={save} disabled={saving}>
              <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
