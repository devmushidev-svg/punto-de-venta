import { afterEach, describe, expect, it, vi } from "vitest";
import { passwordFingerprint, signPasswordResetToken, verifyPasswordResetToken, verifyToken } from "../src/lib/auth.js";
import { companyLink } from "../src/lib/accessRecovery.js";
import { mailEnabled, sendMail } from "../src/lib/mail.js";

describe("recuperación de acceso", () => {
  afterEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.MAIL_FROM;
    vi.unstubAllGlobals();
  });

  it("el enlace de la empresa es <app>/e/<código>", () => {
    expect(companyLink("https://pos.ejemplo.com/", "mi-negocio")).toBe("https://pos.ejemplo.com/e/mi-negocio");
  });

  it("el enlace para cambiar contraseña deja de servir cuando la contraseña cambia", () => {
    const token = signPasswordResetToken("user_1", "$2a$hash-viejo");
    const parsed = verifyPasswordResetToken(token);
    expect(parsed?.userId).toBe("user_1");
    expect(parsed?.fingerprint).toBe(passwordFingerprint("$2a$hash-viejo"));
    expect(parsed?.fingerprint).not.toBe(passwordFingerprint("$2a$hash-nuevo"));
  });

  it("un enlace de cambio de contraseña no sirve como sesión, ni una sesión como enlace", () => {
    const token = signPasswordResetToken("user_1", "$2a$hash");
    expect(() => verifyToken(token)).toThrow();
    expect(verifyPasswordResetToken("no-es-un-token")).toBeNull();
  });

  it("sin RESEND_API_KEY no se envía nada", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(mailEnabled()).toBe(false);
    expect(await sendMail({ to: "a@b.com", subject: "x", text: "x", html: "x" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("con el remitente de prueba de Resend no promete correos que no llegarían", () => {
    process.env.RESEND_API_KEY = "re_prueba";
    process.env.MAIL_FROM = "Punto de Venta <onboarding@resend.dev>";
    expect(mailEnabled()).toBe(false);
    process.env.MAIL_FROM = "onboarding@resend.dev";
    expect(mailEnabled()).toBe(false);
    process.env.MAIL_FROM = "MultiPOS <acceso@resend.dev.mitienda.com>";
    expect(mailEnabled()).toBe(true);
  });

  it("con Resend configurado envía al correo indicado", async () => {
    process.env.RESEND_API_KEY = "re_prueba";
    process.env.MAIL_FROM = "MultiPOS <hola@ejemplo.com>";
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    expect(await sendMail({ to: "dueno@ejemplo.com", subject: "s", text: "t", html: "<p>t</p>" })).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.resend.com/emails");
    expect(JSON.parse(init.body)).toMatchObject({ to: ["dueno@ejemplo.com"], from: "MultiPOS <hola@ejemplo.com>" });
  });
});
