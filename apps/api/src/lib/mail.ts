/**
 * Envío de correos con Resend (https://resend.com), solo si están RESEND_API_KEY y MAIL_FROM.
 * Sin ellas, mailEnabled() es false y la app ofrece otras salidas (pedírselo al administrador).
 */
export function mailEnabled(): boolean {
  const from = process.env.MAIL_FROM?.trim() ?? "";
  // El remitente de prueba de Resend (@resend.dev) solo entrega al dueño de la cuenta de
  // Resend: a cualquier otro le diríamos «se lo enviamos» y nunca le llegaría. Hasta que
  // haya un dominio verificado se ofrecen las otras salidas (pedírselo al administrador).
  if (/@resend\.dev>?$/i.test(from)) return false;
  return Boolean(process.env.RESEND_API_KEY?.trim() && from);
}

export async function sendMail(msg: { to: string; subject: string; text: string; html: string }): Promise<boolean> {
  if (!mailEnabled()) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from: process.env.MAIL_FROM!.trim(), to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) console.error("[mail] Resend respondió", res.status);
    return res.ok;
  } catch (err) {
    console.error("[mail] no se pudo enviar", err);
    return false;
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
}
