/**
 * Cliente con el que arranca cada venta: el «Consumidor final» de la empresa, si existe.
 * Si no existe (las empresas creadas desde la página de prueba no lo traen), la venta queda
 * sin cliente, que la API ya trata como consumidor final. Nunca se toma el primer cliente de
 * la lista: así una venta nueva no queda cargada a un cliente que nadie eligió.
 */
export function defaultSaleCustomer<T extends { name: string }>(list: readonly T[]): T | undefined {
  return list.find((customer) => /consumidor/i.test(customer.name));
}
