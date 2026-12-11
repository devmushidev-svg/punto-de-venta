import { randomBytes } from "node:crypto";
import type { PrismaClient } from "@prisma/client";
import { hashPassword, normalizeUsername, signSetupToken } from "./auth.js";

export class TrialInputError extends Error {}

function text(value: unknown, label: string, max: number, required = true): string {
  if (value == null && !required) return "";
  if (typeof value !== "string") throw new TrialInputError(`Revisa el campo ${label}.`);
  const clean = value.trim();
  if ((required && !clean) || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) {
    throw new TrialInputError(`Revisa el campo ${label}.`);
  }
  return clean;
}

export async function createOrganizationTrial(db: PrismaClient, input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new TrialInputError("Completa los datos de la prueba.");
  }

  const body = input as Record<string, unknown>;
  const business = text(body.businessName, "nombre del negocio", 100);
  const city = text(body.city, "municipio", 80, false);
  const phone = text(body.phone, "teléfono", 30, false);
  const name = text(body.ownerName, "nombre de administrador", 100);
  const email = text(body.email, "correo electrónico", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) {
    throw new TrialInputError("Introduce un correo electrónico válido.");
  }

  const username = normalizeUsername(body.username);
  if (!username) throw new TrialInputError("Usa hasta 64 letras A–Z, números o . _ @ - para el usuario.");
  const password = body.password;
  if (typeof password !== "string" || password.trim().length < 3 || Buffer.byteLength(password) > 72) {
    throw new TrialInputError("La contraseña debe tener al menos 3 caracteres y ocupar hasta 72 bytes.");
  }
  const registerCount = body.registerCount;
  if (typeof registerCount !== "number" || !Number.isInteger(registerCount) || registerCount < 1 || registerCount > 3) {
    throw new TrialInputError("Elige entre una y tres cajas para la prueba.");
  }

  const settings = Number(process.env.TRIAL_DAYS);
  const days = Number.isInteger(settings) && settings >= 1 && settings <= 90 ? settings : 14;
  const expiresAt = new Date(Date.now() + days * 86400000);
  const base = business.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").slice(0, 36).replace(/^-+|-+$/g, "");
  const slug = `${base || "empresa"}-${randomBytes(6).toString("hex")}`;
  const branchCode = (process.env.BRANCH_CODE || "PRIN").trim().toUpperCase();
  const defaultDeviceCode = (process.env.DEVICE_CODE || "CAJA-01").trim().toUpperCase();
  const otherCodes = Array.from({ length: registerCount + 1 }, (_, index) =>
    `CAJA-${String(index + 1).padStart(2, "0")}`).filter(code => code !== defaultDeviceCode);
  const codes = [defaultDeviceCode, ...otherCodes.slice(0, registerCount - 1)];
  const passwordHash = await hashPassword(password);

  return db.$transaction(async (tx) => {
    const organization = await tx.organization.create({
      data: {
        slug, name: business, email, city: city || null, phone: phone || null,
        // La primera entrada lleva al asistente de bienvenida (negocio, usuarios, descarga).
        settings: { create: { generalJson: JSON.stringify({ onboardingPending: true }) } },
        trial: { create: { contactEmail: email, expiresAt, plan: registerCount > 1 ? "varias_cajas" : "una_caja" } },
      },
      select: { id: true, slug: true, name: true },
    });
    const branch = await tx.branch.create({
      data: { organizationId: organization.id, name: "Tienda principal", code: branchCode, isDefault: true },
      select: { id: true },
    });
    const admin = await tx.user.create({ data: {
      organizationId: organization.id, branchId: branch.id, displayName: name, username, passwordHash, role: "admin",
    }, select: { id: true } });
    await tx.device.createMany({
      data: codes.map((code, index) => ({
        organizationId: organization.id, branchId: branch.id, code, name: `Caja ${index + 1}`,
        mode: "CLOUD", invoiceSeries: code.replace(/[^A-Z0-9]/g, "").slice(-4) || "A",
      })),
    });
    return {
      organization: { name: organization.name, slug: organization.slug },
      expiresAt,
      registerCodes: codes,
      username,
      setupToken: signSetupToken(admin.id, organization.id, randomBytes(12).toString("hex")),
    };
  });
}
