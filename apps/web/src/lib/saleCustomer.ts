import type { Customer } from "../types";

/** "Consumidor final" (o variantes) es un cliente compartido: nunca se modifica desde una venta. */
export function isGenericCustomerName(name: string | null | undefined): boolean {
  return /^consumidor(\s+final)?$/i.test((name ?? "").trim());
}

export type SaleCustomerInput = {
  customerId: string;
  name: string;
  taxId: string;
  phone: string;
  address: string;
};

export type SaleCustomerAction =
  | { kind: "use"; customerId: string | null }
  | { kind: "patch"; customerId: string; data: { name: string; taxId: string | null; phone: string | null; address: string | null } }
  | { kind: "create"; data: { name: string; taxId?: string; phone?: string; address?: string } };

const clean = (v: string | null | undefined) => (v ?? "").trim();

/**
 * Decide qué hacer con los datos del comprador al guardar una venta, sin pisar registros compartidos:
 * - Cliente genérico con otro nombre escrito: se reutiliza o se crea un cliente con ese nombre.
 * - Cliente genérico sin otro nombre: se usa tal cual (sin PATCH, aunque se haya escrito RTN o teléfono).
 * - Cliente real con otro nombre escrito: es otro comprador (se reutiliza o se crea), no se renombra.
 * - Cliente real con RTN/teléfono/dirección cambiados: se actualiza ese cliente.
 * - Sin cliente pero con nombre escrito: se reutiliza uno con el mismo nombre o se crea.
 */
export function planSaleCustomer(input: SaleCustomerInput, list: Customer[]): SaleCustomerAction {
  const name = clean(input.name);
  const taxId = clean(input.taxId);
  const phone = clean(input.phone);
  const address = clean(input.address);
  const selected = input.customerId ? list.find((c) => c.id === input.customerId) : undefined;
  const generic = list.find((c) => isGenericCustomerName(c.name));

  const createData = () => ({
    name,
    ...(taxId ? { taxId } : {}),
    ...(phone ? { phone } : {}),
    ...(address ? { address } : {}),
  });

  /** Comprador identificado solo por el nombre escrito: se reutiliza un cliente con ese nombre o se crea. */
  const byTypedName = (): SaleCustomerAction => {
    if (!name || isGenericCustomerName(name)) return { kind: "use", customerId: generic?.id ?? null };
    const sameName = list.find((c) => c.name.trim().toLowerCase() === name.toLowerCase());
    if (sameName) return { kind: "use", customerId: sameName.id };
    return { kind: "create", data: createData() };
  };

  if (input.customerId) {
    if (!selected) return { kind: "use", customerId: input.customerId };
    const typedOtherName = !!name && name.toLowerCase() !== selected.name.trim().toLowerCase();
    // Otro nombre = otro comprador: nunca se renombra el cliente elegido.
    if (typedOtherName) return byTypedName();
    // Cliente genérico: se usa tal cual, jamás se modifica.
    if (isGenericCustomerName(selected.name)) return { kind: "use", customerId: selected.id };
    const changed =
      taxId !== clean(selected.taxId) ||
      phone !== clean(selected.phone) ||
      address !== clean(selected.address);
    if (!changed) return { kind: "use", customerId: selected.id };
    return {
      kind: "patch",
      customerId: selected.id,
      data: { name: selected.name, taxId: taxId || null, phone: phone || null, address: address || null },
    };
  }

  return byTypedName();
}
