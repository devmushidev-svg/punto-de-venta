/**
 * Recuperar el acceso sin llamar a soporte:
 * - «No sé el enlace de mi empresa»: se envía al correo de la empresa.
 * - «Olvidé mi contraseña» (administradores): enlace de 30 min para poner una nueva.
 *
 * Los cajeros no tienen correo: su contraseña la cambia el administrador en Usuarios.
 * La respuesta nunca dice si el correo existe, para no revelar quién usa el sistema.
 */
import type { PrismaClient } from "@prisma/client";
import { signPasswordResetToken } from "./auth.js";
import { escapeHtml, sendMail } from "./mail.js";

export type RecoveryKind = "enlace" | "clave";

export function companyLink(appUrl: string, slug: string): string {
  return `${appUrl.replace(/\/$/, "")}/e/${encodeURIComponent(slug)}`;
}

export async function organizationsByEmail(prisma: PrismaClient, email: string) {
  const e = email.trim().toLowerCase();
  if (!e || !e.includes("@") || e.length > 200) return [];
  return prisma.organization.findMany({
    where: {
      OR: [{ email: { equals: e, mode: "insensitive" } }, { trial: { contactEmail: { equals: e, mode: "insensitive" } } }],
    },
    select: { id: true, slug: true, name: true },
    take: 10,
  });
}

export async function sendRecoveryEmail(
  prisma: PrismaClient,
  kind: RecoveryKind,
  email: string,
  appUrl: string,
): Promise<void> {
  const orgs = await organizationsByEmail(prisma, email);
  if (orgs.length === 0) return;

  if (kind === "enlace") {
    const lines = orgs.map((o) => ({ name: o.name, link: companyLink(appUrl, o.slug) }));
    await sendMail({
      to: email,
      subject: "El enlace de su empresa en MultiPOS",
      text: `Use este enlace para entrar a su empresa:\n\n${lines.map((l) => `${l.name}: ${l.link}`).join("\n")}\n\nGuárdelo en favoritos o instale la app desde ahí.`,
      html: `<p>Use este enlace para entrar a su empresa:</p><ul>${lines
        .map((l) => `<li><strong>${escapeHtml(l.name)}</strong>: <a href="${escapeHtml(l.link)}">${escapeHtml(l.link)}</a></li>`)
        .join("")}</ul><p>Guárdelo en favoritos o instale la app desde ahí.</p>`,
    });
    return;
  }

  const admins = await prisma.user.findMany({
    where: { organizationId: { in: orgs.map((o) => o.id) }, role: "admin", active: true },
    select: { id: true, username: true, passwordHash: true, organizationId: true },
    take: 10,
  });
  if (admins.length === 0) return;
  const base = appUrl.replace(/\/$/, "");
  const items = admins.map((u) => ({
    org: orgs.find((o) => o.id === u.organizationId)?.name ?? "",
    username: u.username,
    link: `${base}/restablecer#${signPasswordResetToken(u.id, u.passwordHash)}`,
  }));
  await sendMail({
    to: email,
    subject: "Cambiar su contraseña de MultiPOS",
    text: `Para poner una contraseña nueva abra el enlace (vale 30 minutos y una sola vez):\n\n${items
      .map((i) => `${i.org} · usuario ${i.username}: ${i.link}`)
      .join("\n")}\n\nSi usted no lo pidió, ignore este correo: su contraseña no cambia.`,
    html: `<p>Para poner una contraseña nueva abra el enlace (vale 30 minutos y una sola vez):</p><ul>${items
      .map((i) => `<li>${escapeHtml(i.org)} · usuario <strong>${escapeHtml(i.username)}</strong>: <a href="${escapeHtml(i.link)}">Cambiar contraseña</a></li>`)
      .join("")}</ul><p>Si usted no lo pidió, ignore este correo: su contraseña no cambia.</p>`,
  });
}
