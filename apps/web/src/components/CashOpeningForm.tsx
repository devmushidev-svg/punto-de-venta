import { ArrowRight, DoorOpen } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { apiFetch } from "../api/client";
import { formatMoney } from "../lib/format";
import { openCashSession } from "../lib/saleCashSessions";
import { Button, Field, Input } from "./ui";

type Props = {
  token: string;
  symbol: string;
  onOpened: () => void;
  className?: string;
};

export function CashOpeningForm({ token, symbol, onOpened, className = "space-y-3" }: Props) {
  const [fund, setFund] = useState("");
  const [remember, setRemember] = useState(false);
  const [suggestion, setSuggestion] = useState<number | null | undefined>(undefined);
  const [preferenceError, setPreferenceError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const amount = Number(fund);
  const valid = fund.trim() !== "" && Number.isFinite(amount) && amount >= 0 && Number(amount.toFixed(2)) === amount;

  useEffect(() => {
    let active = true;
    setPreferenceError(false);
    apiFetch<{ rememberedOpeningCash: number | null }>("/api/cash-sessions/opening-preference", { token })
      .then(({ rememberedOpeningCash }) => {
        if (!active) return;
        setSuggestion(rememberedOpeningCash);
        setRemember(rememberedOpeningCash !== null);
      })
      .catch(() => {
        if (active) setPreferenceError(true);
      });
    return () => { active = false; };
  }, [token, attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      await openCashSession(token, amount, suggestion === undefined ? undefined : remember);
      onOpened();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo abrir la caja.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className={className} onSubmit={submit}>
      <Field label={`Fondo inicial (${symbol})`}>
        <Input
          autoFocus
          className="!min-h-14 w-full text-right text-2xl font-bold tabular-nums"
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          placeholder="0.00"
          value={fund}
          onChange={(event) => setFund(event.target.value)}
          required
        />
      </Field>
      {typeof suggestion === "number" && (
        <Button variant="secondary" onClick={() => setFund(String(suggestion))}>
          Usar monto recordado · {formatMoney(symbol, suggestion)}
        </Button>
      )}
      {suggestion !== undefined ? (
        <label className="flex min-h-10 items-center gap-2 text-sm text-pf-text-secondary">
          <input className="size-4 accent-pf-primary" type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} />
          Recordar mi monto
        </label>
      ) : preferenceError ? (
        <div role="status" className="flex flex-wrap items-center gap-2 text-sm text-pf-muted">
          No se pudo cargar el monto recordado.
          <Button variant="ghost" onClick={() => setAttempt((previous) => previous + 1)}>Reintentar</Button>
        </div>
      ) : (
        <p role="status" className="text-sm text-pf-muted">Cargando el monto recordado…</p>
      )}
      {error && <p className="text-sm font-semibold text-pf-danger" role="alert">{error}</p>}
      <Button className="min-h-12 w-full rounded-xl text-base font-semibold" type="submit" disabled={!valid || busy}>
        <DoorOpen size={18} aria-hidden />
        {busy ? "Abriendo caja…" : "Abrir caja"}
        <ArrowRight size={18} aria-hidden />
      </Button>
    </form>
  );
}

export function SaleCashOpening({ error, retry, ...form }: Props & { error: string; retry: () => void }) {
  return (
    <section className="mx-auto w-full max-w-md space-y-4 rounded-2xl border border-pf-border bg-pf-surface-elevated p-6 shadow-[var(--pf-shadow-warm-sm)]">
      <div>
        <h2 className="text-lg font-semibold text-pf-text">{error ? "No se pudo verificar la caja" : "Abre tu caja para vender"}</h2>
        <p className="mt-1 text-sm text-pf-text-secondary">{error || "Cuenta el efectivo del cajón e indica con cuánto empieza tu turno."}</p>
      </div>
      {error ? <Button variant="secondary" onClick={retry}>Volver a verificar</Button> : <CashOpeningForm {...form} />}
    </section>
  );
}
