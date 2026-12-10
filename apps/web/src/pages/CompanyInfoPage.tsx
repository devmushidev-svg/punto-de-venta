import { Save, Trash2, Upload } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { apiFetch, apiUrl } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { CompanyAccessCard } from "../components/CompanyAccessCard";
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
  const logoFileInputRef = useRef<HTMLInputElement>(null);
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
    <div className="mx-auto max-w-6xl space-y-5 pf-safe-page">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-pf-text">Información de la empresa</h1>
          <p className="mt-1 text-sm text-pf-text-tertiary">
            Datos fiscales, contacto, logotipo y moneda utilizados en tickets, facturas y comprobantes PDF.
          </p>
        </div>
        {admin ? (
          <Button type="button" className="min-h-10 shrink-0" onClick={save} disabled={saving}>
            <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
            {saving ? "Guardando…" : "Guardar cambios"}
          </Button>
        ) : null}
      </div>

      {!admin ? (
        <p className="rounded-2xl border border-pf-warning-soft bg-pf-warning-soft px-4 py-3 text-sm font-medium text-pf-warning">
          Solo los administradores pueden editar la información de la empresa.
        </p>
      ) : null}

      {admin && form.slug ? <CompanyAccessCard slug={form.slug} companyName={form.name} /> : null}

      {err ? (
        <p className="rounded-2xl border border-pf-danger-soft bg-pf-danger-soft px-4 py-3 text-sm font-medium text-pf-danger">{err}</p>
      ) : null}
      {msg ? (
        <p className="rounded-2xl border border-pf-success-soft bg-pf-success-soft px-4 py-3 text-sm font-medium text-pf-success">{msg}</p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <div className="space-y-5">
          <Card className="space-y-4 rounded-2xl p-5">
            <h2 className="text-base font-semibold text-pf-text">Datos generales y fiscales</h2>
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
                  placeholder="Opcional"
                />
              </Field>
              <div className="sm:col-span-2 rounded-xl border border-pf-border bg-pf-surface/55 p-3.5">
                <p className="mb-2.5 text-xs font-semibold text-pf-text-secondary">Datos fiscales (aparecen en facturas y tickets)</p>
                <div className="grid gap-3 sm:grid-cols-[104px_1fr]">
                  <Field label="Tipo" compact>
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
                  <Field
                    compact
                    label={(form.taxIdType ?? "RTN") === "RTN" ? "RTN de la empresa" : `Número de ${form.taxIdType === "Otro" ? "registro" : form.taxIdType}`}
                  >
                    <Input
                      value={form.taxId ?? ""}
                      disabled={ro}
                      inputMode={(form.taxIdType ?? "RTN") === "RTN" ? "numeric" : undefined}
                      onChange={(e) => setForm((f) => ({ ...f, taxId: e.target.value }))}
                      placeholder={(form.taxIdType ?? "RTN") === "RTN" ? "Ej. 08011990123456" : ""}
                    />
                  </Field>
                </div>
                {(form.taxIdType ?? "RTN") === "RTN" ? (
                  <p className="mt-2 text-xs text-pf-muted">14 dígitos sin guiones (distinto al teléfono).</p>
                ) : null}
              </div>
            </div>
          </Card>

          <Card className="space-y-4 rounded-2xl p-5">
            <h2 className="text-base font-semibold text-pf-text">Contacto y dirección fiscal</h2>
            <div className="grid gap-3 sm:grid-cols-2">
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
              <Field label="Sitio web">
                <Input
                  value={form.website ?? ""}
                  disabled={ro}
                  onChange={(e) => setForm((f) => ({ ...f, website: e.target.value }))}
                  placeholder="https://…"
                />
              </Field>
              <Field label="Correo de recuperación">
                <Input
                  type="email"
                  value={form.recoveryEmail ?? ""}
                  disabled={ro}
                  onChange={(e) => setForm((f) => ({ ...f, recoveryEmail: e.target.value }))}
                />
              </Field>
              <Field label="Dirección" className="sm:col-span-2">
                <Textarea
                  value={form.address ?? ""}
                  disabled={ro}
                  onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
                  rows={2}
                />
              </Field>
              <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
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
            </div>
          </Card>
        </div>

        <div className="space-y-5">
          <Card className="space-y-4 rounded-2xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-pf-text">Logotipo</h2>
                <p className="mt-0.5 text-xs text-pf-text-tertiary">
                  PNG, JPEG o WebP. Aparece en comprobantes y PDF.
                </p>
              </div>
              {admin ? (
                <>
                  <input
                    ref={logoFileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={logoUploading}
                    className="hidden"
                    onChange={(e) => {
                      void uploadLogoFile(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    className="min-h-9 shrink-0 text-xs"
                    disabled={logoUploading}
                    onClick={() => logoFileInputRef.current?.click()}
                  >
                    <Upload className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                    {logoUploading ? "Subiendo…" : "Subir imagen"}
                  </Button>
                </>
              ) : null}
            </div>

            <div className="flex min-h-[124px] items-center justify-center rounded-xl border-2 border-dashed border-pf-border bg-pf-surface/50 p-4">
              {form.logoUrl ? (
                <img
                  src={logoPreviewSrc(form.logoUrl)}
                  alt=""
                  className="max-h-28 max-w-full object-contain"
                />
              ) : (
                <span className="text-sm text-pf-muted">Vista previa del logotipo</span>
              )}
            </div>

            {form.logoUrl?.startsWith("data:") ? null : (
              <Field label="O pegue la dirección web de una imagen (opcional)" compact>
                <Input
                  value={form.logoUrl ?? ""}
                  disabled={ro}
                  onChange={(e) => setForm((f) => ({ ...f, logoUrl: e.target.value }))}
                  placeholder="https://…"
                />
              </Field>
            )}

            {admin && form.logoUrl ? (
              <Button
                type="button"
                variant="ghost"
                className="min-h-9 text-xs !text-pf-danger hover:bg-pf-danger-soft"
                disabled={logoUploading}
                onClick={() => void removeLogo()}
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                Quitar logotipo
              </Button>
            ) : null}
          </Card>

          <Card className="space-y-4 rounded-2xl p-5">
            <h2 className="text-base font-semibold text-pf-text">Idioma, fecha y moneda</h2>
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
              <Field label="Moneda (ISO)">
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
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pf-border bg-pf-surface/55 px-4 py-3 text-sm">
              <span>
                <span className="text-xs font-semibold uppercase tracking-[0.04em] text-pf-muted">Fecha: </span>
                <strong className="text-pf-text">{preview.dateStr}</strong>
              </span>
              <span>
                <span className="text-xs font-semibold uppercase tracking-[0.04em] text-pf-muted">Moneda: </span>
                <strong className="tabular-nums text-pf-text">{preview.moneyStr}</strong>
              </span>
            </div>
          </Card>

          {admin ? (
            <div className="flex justify-end">
              <Button type="button" className="min-h-11 w-full rounded-xl sm:w-auto" onClick={save} disabled={saving}>
                <Save className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
                {saving ? "Guardando…" : "Guardar cambios"}
              </Button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
