import { groupSaleTermOptions, type SaleTermOption } from "../lib/saleTerms";

/** Opciones agrupadas (Paga ahora / A crédito) para un <select> de forma de pago. */
export function SaleTermsOptions({ options, value }: { options: readonly SaleTermOption[]; value: string }) {
  return (
    <>
      {groupSaleTermOptions(options, value).map((group) => (
        <optgroup key={group.label} label={group.label}>
          {group.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
