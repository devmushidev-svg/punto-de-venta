import type { Prisma, PrismaClient } from "@prisma/client";

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null;
}

/** Borra todos los datos de negocio de la organización (no borra la fila Organization). */
export async function wipeOrganizationData(tx: Prisma.TransactionClient, orgId: string): Promise<void> {
  await tx.payrollLineDeduction.deleteMany({
    where: { line: { period: { organizationId: orgId } } },
  });
  await tx.payrollLine.deleteMany({ where: { period: { organizationId: orgId } } });
  await tx.payrollPeriod.deleteMany({ where: { organizationId: orgId } });

  // Conteos de inventario y adelantos apuntan a productos, empleados y usuarios: sin borrarlos
  // antes, restaurar fallaba en cualquier empresa que hubiera hecho un conteo.
  await tx.inventoryAudit.deleteMany({ where: { organizationId: orgId } });
  await tx.employeeAdvance.deleteMany({ where: { organizationId: orgId } });
  await tx.receivablePayment.deleteMany({ where: { organizationId: orgId } });
  await tx.payablePayment.deleteMany({ where: { organizationId: orgId } });
  await tx.sale.deleteMany({ where: { organizationId: orgId } });
  await tx.purchase.deleteMany({ where: { organizationId: orgId } });
  await tx.quote.deleteMany({ where: { organizationId: orgId } });
  await tx.supplierOrder.deleteMany({ where: { organizationId: orgId } });
  await tx.stockTransfer.deleteMany({ where: { organizationId: orgId } });
  await tx.stockAdjustment.deleteMany({ where: { organizationId: orgId } });

  await tx.expense.deleteMany({ where: { organizationId: orgId } });
  await tx.cashSession.deleteMany({ where: { organizationId: orgId } });

  await tx.productKitLine.deleteMany({
    where: { OR: [{ kitProduct: { organizationId: orgId } }, { component: { organizationId: orgId } }] },
  });
  await tx.productStock.deleteMany({ where: { organizationId: orgId } });
  await tx.product.deleteMany({ where: { organizationId: orgId } });
  await tx.customer.deleteMany({ where: { organizationId: orgId } });
  await tx.supplier.deleteMany({ where: { organizationId: orgId } });
  await tx.stockLocation.deleteMany({ where: { organizationId: orgId } });

  await tx.expenseCategory.deleteMany({ where: { book: { organizationId: orgId } } });
  await tx.expenseBook.deleteMany({ where: { organizationId: orgId } });
  await tx.employee.deleteMany({ where: { organizationId: orgId } });
  await tx.user.deleteMany({ where: { organizationId: orgId } });
  await tx.organizationSettings.deleteMany({ where: { organizationId: orgId } });
}

function d(raw: unknown): Date {
  return new Date(String(raw));
}

const str = (v: unknown): string | null => (v != null ? String(v) : null);
const rows = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isRecord) : []);

/** Ids de una lista del respaldo: lo que una fila puede referenciar dentro de la misma empresa. */
function idsOf(list: unknown): Set<string> {
  return new Set(rows(list).map((r) => String(r.id)));
}

/** Una referencia fuera del respaldo uniría datos con otra empresa: se rechaza el archivo. */
function ownRef(ids: Set<string>, raw: unknown): string {
  const id = String(raw);
  if (!ids.has(id)) throw new Error("INVALID_BACKUP");
  return id;
}

/** Filas hijas (líneas) con el id de su documento. */
function children(parents: Record<string, unknown>[], key: string, parentKey: string): Record<string, unknown>[] {
  return parents.flatMap((p) => rows(p[key]).map((c): Record<string, unknown> => ({ ...c, [parentKey]: String(p.id) })));
}

/** Sucursal o caja opcional: se conserva si sigue existiendo en la empresa (no se borran al restaurar). */
function optRef(ids: Set<string>, raw: unknown): string | null {
  return raw != null && ids.has(String(raw)) ? String(raw) : null;
}

const BATCH = 1000;
/** Insertar de mil en mil: fila por fila, 10 000 ventas pasaban del tiempo máximo de la restauración. */
async function inBatches<T>(list: T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < list.length; i += BATCH) await insert(list.slice(i, i + BATCH));
}

/** Restaura desde JSON de exportación (misma org, mismos ids). Requiere `passwordHash` en usuarios del backup. */
export async function restoreOrganizationFromBackupPayload(
  tx: Prisma.TransactionClient,
  orgId: string,
  payload: Record<string, unknown>
): Promise<void> {
  const orgRaw = payload.organization;
  if (!isRecord(orgRaw) || String(orgRaw.id) !== orgId) throw new Error("BACKUP_ORG_MISMATCH");
  const branchIds = new Set((await tx.branch.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((b) => b.id));
  const deviceIds = new Set((await tx.device.findMany({ where: { organizationId: orgId }, select: { id: true } })).map((x) => x.id));

  await tx.organization.update({
    where: { id: orgId },
    data: {
      slug: String(orgRaw.slug ?? "org"),
      name: String(orgRaw.name ?? "Empresa"),
      slogan: orgRaw.slogan != null ? String(orgRaw.slogan) : null,
      taxId: orgRaw.taxId != null ? String(orgRaw.taxId) : null,
      phone: orgRaw.phone != null ? String(orgRaw.phone) : null,
      email: orgRaw.email != null ? String(orgRaw.email) : null,
      website: orgRaw.website != null ? String(orgRaw.website) : null,
      address: orgRaw.address != null ? String(orgRaw.address) : null,
      city: orgRaw.city != null ? String(orgRaw.city) : null,
      department: orgRaw.department != null ? String(orgRaw.department) : null,
      zip: orgRaw.zip != null ? String(orgRaw.zip) : null,
      recoveryEmail: orgRaw.recoveryEmail != null ? String(orgRaw.recoveryEmail) : null,
      country: String(orgRaw.country ?? "HN"),
      currency: String(orgRaw.currency ?? "HNL"),
      currencySymbol: String(orgRaw.currencySymbol ?? "L"),
      language: String(orgRaw.language ?? "es"),
      logoUrl: orgRaw.logoUrl != null ? String(orgRaw.logoUrl) : null,
      taxIdType: orgRaw.taxIdType != null ? String(orgRaw.taxIdType) : "RTN",
    },
  });

  const settings = payload.settings;
  if (isRecord(settings)) {
    await tx.organizationSettings.create({
      data: {
        organizationId: orgId,
        generalJson: typeof settings.generalJson === "string" ? settings.generalJson : "{}",
        invoiceJson: typeof settings.invoiceJson === "string" ? settings.invoiceJson : "{}",
      },
    });
  } else {
    await tx.organizationSettings.create({ data: { organizationId: orgId } });
  }

  const users = Array.isArray(payload.users) ? payload.users : [];
  for (const u of users) {
    if (!isRecord(u)) continue;
    const passwordHash = u.passwordHash != null ? String(u.passwordHash) : "";
    if (!passwordHash) throw new Error("BACKUP_MISSING_PASSWORD_HASH");
    await tx.user.create({
      data: {
        id: String(u.id),
        organizationId: orgId,
        username: String(u.username).toUpperCase(),
        displayName: String(u.displayName ?? u.username),
        role: String(u.role ?? "cajero"),
        active: u.active !== false,
        passwordHash,
        permissionsJson: typeof u.permissionsJson === "string" ? u.permissionsJson : JSON.stringify(u.permissionsJson ?? {}),
        permissionsRev: Math.trunc(Number(u.permissionsRev)) || 0,
        rememberedOpeningCash: typeof u.rememberedOpeningCash === "number" && Number.isFinite(u.rememberedOpeningCash) &&
          u.rememberedOpeningCash >= 0 ? u.rememberedOpeningCash : null,
        createdAt: u.createdAt ? d(u.createdAt) : undefined,
      },
    });
  }

  const locs = Array.isArray(payload.stockLocations) ? payload.stockLocations : [];
  for (const r of locs) {
    if (!isRecord(r)) continue;
    await tx.stockLocation.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        code: String(r.code ?? ""),
        name: String(r.name ?? ""),
        active: r.active !== false,
        sortOrder: Math.trunc(Number(r.sortOrder)) || 0,
      },
    });
  }

  const sups = Array.isArray(payload.suppliers) ? payload.suppliers : [];
  for (const r of sups) {
    if (!isRecord(r)) continue;
    await tx.supplier.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        active: r.active !== false,
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        name: String(r.name ?? ""),
        phone: r.phone != null ? String(r.phone) : null,
        email: r.email != null ? String(r.email) : null,
        taxId: r.taxId != null ? String(r.taxId) : null,
        address: r.address != null ? String(r.address) : null,
      },
    });
  }

  const custs = Array.isArray(payload.customers) ? payload.customers : [];
  for (const r of custs) {
    if (!isRecord(r)) continue;
    await tx.customer.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        active: r.active !== false,
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        code: String(r.code ?? "0"),
        name: String(r.name ?? ""),
        address: r.address != null ? String(r.address) : null,
        phone: r.phone != null ? String(r.phone) : null,
        taxId: r.taxId != null ? String(r.taxId) : null,
        notes: r.notes != null ? String(r.notes) : null,
        defaultPriceTier: r.defaultPriceTier != null ? Math.trunc(Number(r.defaultPriceTier)) || null : null,
      },
    });
  }

  const products = Array.isArray(payload.products) ? payload.products : [];
  for (const r of products) {
    if (!isRecord(r)) continue;
    const supplierId = r.supplierId != null ? String(r.supplierId) : null;
    await tx.product.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        branchId: optRef(branchIds, r.branchId),
        originDeviceId: optRef(deviceIds, r.originDeviceId),
        sku: String(r.sku ?? ""),
        name: String(r.name ?? ""),
        description: r.description != null ? String(r.description) : null,
        unit: String(r.unit ?? "UND"),
        price: Number(r.price) || 0,
        price2: r.price2 != null ? Number(r.price2) : null,
        price3: r.price3 != null ? Number(r.price3) : null,
        price4: r.price4 != null ? Number(r.price4) : null,
        volumePricesJson: typeof r.volumePricesJson === "string" ? r.volumePricesJson : JSON.stringify(r.volumePricesJson ?? []),
        cost: Number(r.cost) || 0,
        taxPercent: Number(r.taxPercent) || 0,
        taxName: String(r.taxName ?? "ISV"),
        stock: Number(r.stock) || 0,
        minStock: Number(r.minStock) || 0,
        lotCode: r.lotCode != null ? String(r.lotCode) : null,
        expiresAt: r.expiresAt ? d(r.expiresAt) : null,
        category: r.category != null ? String(r.category) : null,
        barcode: r.barcode != null ? String(r.barcode) : null,
        quickCode: r.quickCode != null ? String(r.quickCode) : null,
        location: r.location != null ? String(r.location) : null,
        brand: r.brand != null ? String(r.brand) : null,
        imageUrl: r.imageUrl != null ? String(r.imageUrl) : null,
        productType: String(r.productType ?? "PRODUCTO"),
        esGranel: Boolean(r.esGranel),
        printOnKitchenOrder: r.printOnKitchenOrder !== false,
        supplierId,
        active: r.active !== false,
      },
    });
  }

  for (const r of products) {
    if (!isRecord(r)) continue;
    const kitLines = r.kitLines;
    if (!Array.isArray(kitLines)) continue;
    for (const kl of kitLines) {
      if (!isRecord(kl)) continue;
      await tx.productKitLine.create({
        data: {
          id: String(kl.id),
          kitProductId: String(kl.kitProductId ?? r.id),
          componentProductId: String(kl.componentProductId),
          qty: Number(kl.qty) || 0,
        },
      });
    }
  }

  const pStocks = Array.isArray(payload.productStocks) ? payload.productStocks : [];
  for (const r of pStocks) {
    if (!isRecord(r)) continue;
    await tx.productStock.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        productId: String(r.productId),
        locationId: String(r.locationId),
        qty: Number(r.qty) || 0,
      },
    });
  }

  const books = Array.isArray(payload.expenseBooks) ? payload.expenseBooks : [];
  for (const b of books) {
    if (!isRecord(b)) continue;
    const book = await tx.expenseBook.create({
      data: {
        id: String(b.id),
        organizationId: orgId,
        name: String(b.name ?? ""),
        sortOrder: Math.trunc(Number(b.sortOrder)) || 0,
      },
    });
    const cats = b.categories;
    if (Array.isArray(cats)) {
      for (const c of cats) {
        if (!isRecord(c)) continue;
        await tx.expenseCategory.create({
          data: {
            id: String(c.id),
            bookId: book.id,
            name: String(c.name ?? ""),
            sortOrder: Math.trunc(Number(c.sortOrder)) || 0,
          },
        });
      }
    }
  }

  const emps = Array.isArray(payload.employees) ? payload.employees : [];
  for (const r of emps) {
    if (!isRecord(r)) continue;
    await tx.employee.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        employeeCode: r.employeeCode != null ? String(r.employeeCode) : null,
        name: String(r.name ?? ""),
        idDocument: r.idDocument != null ? String(r.idDocument) : null,
        phone: r.phone != null ? String(r.phone) : null,
        email: r.email != null ? String(r.email) : null,
        position: r.position != null ? String(r.position) : null,
        hireDate: r.hireDate ? d(r.hireDate) : null,
        active: r.active !== false,
        notes: r.notes != null ? String(r.notes) : null,
      },
    });
  }

  const payrollPeriods = Array.isArray(payload.payrollPeriods) ? payload.payrollPeriods : [];
  for (const per of payrollPeriods) {
    if (!isRecord(per)) continue;
    const period = await tx.payrollPeriod.create({
      data: {
        id: String(per.id),
        organizationId: orgId,
        createdAt: per.createdAt ? d(per.createdAt) : undefined,
        userId: String(per.userId),
        year: Math.trunc(Number(per.year)) || new Date().getFullYear(),
        month: Math.trunc(Number(per.month)) || 1,
        status: String(per.status ?? "BORRADOR"),
        notes: per.notes != null ? String(per.notes) : null,
      },
    });
    const lines = per.lines;
    if (Array.isArray(lines)) {
      for (const ln of lines) {
        if (!isRecord(ln)) continue;
        const line = await tx.payrollLine.create({
          data: {
            id: String(ln.id),
            periodId: period.id,
            employeeId: String(ln.employeeId),
            gross: Number(ln.gross) || 0,
            deductions: Number(ln.deductions) || 0,
            net: Number(ln.net) || 0,
            notes: ln.notes != null ? String(ln.notes) : null,
          },
        });
        const deds = ln.deductionItems;
        if (Array.isArray(deds)) {
          for (const di of deds) {
            if (!isRecord(di)) continue;
            await tx.payrollLineDeduction.create({
              data: {
                id: String(di.id),
                lineId: line.id,
                concept: String(di.concept ?? ""),
                amount: Number(di.amount) || 0,
                sortOrder: Math.trunc(Number(di.sortOrder)) || 0,
              },
            });
          }
        }
      }
    }
  }

  const sessions = Array.isArray(payload.cashSessions) ? payload.cashSessions : [];
  for (const r of sessions) {
    if (!isRecord(r)) continue;
    await tx.cashSession.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        userId: String(r.userId),
        openedAt: d(r.openedAt),
        closedAt: r.closedAt ? d(r.closedAt) : null,
        openingCash: Number(r.openingCash) || 0,
        closingCash: r.closingCash != null ? Number(r.closingCash) : null,
        expectedCash: r.expectedCash != null ? Number(r.expectedCash) : null,
        notes: r.notes != null ? String(r.notes) : null,
      },
    });
  }

  const movements = Array.isArray(payload.cashMovements) ? payload.cashMovements : [];
  for (const r of movements) {
    if (!isRecord(r)) continue;
    await tx.cashMovement.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        linkedExpenseId: str(r.linkedExpenseId),
        sessionId: String(r.sessionId),
        userId: String(r.userId),
        category: String(r.category ?? "GASTO"),
        amount: Number(r.amount) || 0,
        hasVoucher: Boolean(r.hasVoucher),
        note: r.note != null ? String(r.note) : null,
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
      },
    });
  }

  const userIds = idsOf(payload.users);
  const productIds = idsOf(payload.products);
  const saleIds = idsOf(payload.sales);
  const sales = rows(payload.sales);
  await inBatches(sales, (chunk) =>
    tx.sale.createMany({
      data: chunk.map((s) => ({
        id: String(s.id),
        organizationId: orgId,
        customerId: str(s.customerId),
        userId: ownRef(userIds, s.userId),
        branchId: optRef(branchIds, s.branchId),
        deviceId: optRef(deviceIds, s.deviceId),
        originDeviceId: optRef(deviceIds, s.originDeviceId),
        invoiceNumber: str(s.invoiceNumber),
        clientRef: str(s.clientRef),
        cashSessionId: str(s.cashSessionId),
        deletedAt: s.deletedAt ? d(s.deletedAt) : null,
        deletedById: str(s.deletedById),
        deletedReason: str(s.deletedReason),
        sellerName: str(s.sellerName),
        paymentReference: str(s.paymentReference),
        amountTendered: s.amountTendered != null ? Number(s.amountTendered) || 0 : null,
        taxExempt: Boolean(s.taxExempt),
        exemptOrderNumber: str(s.exemptOrderNumber),
        exemptConstancyNumber: str(s.exemptConstancyNumber),
        exemptSagNumber: str(s.exemptSagNumber),
        terms: String(s.terms ?? "CONTADO"),
        status: String(s.status ?? "COMPLETADA"),
        notes: str(s.notes),
        priceTier: Math.trunc(Number(s.priceTier)) || 1,
        subtotal: Number(s.subtotal) || 0,
        tax: Number(s.tax) || 0,
        discount: Number(s.discount) || 0,
        total: Number(s.total) || 0,
        paid: Number(s.paid) || 0,
        saleDate: d(s.saleDate),
        dueDate: s.dueDate ? d(s.dueDate) : null,
        createdAt: s.createdAt ? d(s.createdAt) : undefined,
      })),
    })
  );
  const saleLines = children(sales, "lines", "saleId");
  await inBatches(saleLines, (chunk) =>
    tx.saleLine.createMany({
      data: chunk.map((l) => ({
        id: String(l.id),
        saleId: String(l.saleId),
        productId: ownRef(productIds, l.productId),
        qty: Number(l.qty) || 0,
        unitPrice: Number(l.unitPrice) || 0,
        // Sin el costo, la ganancia de cada venta quedaba en cero después de restaurar.
        unitCost: l.unitCost != null ? Number(l.unitCost) || 0 : null,
        discountPercent: Number(l.discountPercent) || 0,
        taxPercent: Number(l.taxPercent) || 0,
        lineTotal: Number(l.lineTotal) || 0,
      })),
    })
  );
  const surcharges = children(sales, "receivableSurcharges", "saleId");
  await inBatches(surcharges, (chunk) =>
    tx.receivableSurcharge.createMany({
      data: chunk.map((x) => ({
        id: String(x.id),
        saleId: String(x.saleId),
        amount: Number(x.amount) || 0,
        note: str(x.note),
        userId: ownRef(userIds, x.userId),
        createdAt: x.createdAt ? d(x.createdAt) : undefined,
      })),
    })
  );

  const purchases = Array.isArray(payload.purchases) ? payload.purchases : [];
  for (const s of purchases) {
    if (!isRecord(s)) continue;
    const lines = Array.isArray(s.lines) ? s.lines : [];
    const surcharges = Array.isArray(s.payableSurcharges) ? s.payableSurcharges : [];
    await tx.purchase.create({
      data: {
        id: String(s.id),
        organizationId: orgId,
        status: String(s.status ?? "RECIBIDA"),
        notes: str(s.notes),
        createdAt: s.createdAt ? d(s.createdAt) : undefined,
        supplierId: s.supplierId != null ? String(s.supplierId) : null,
        userId: String(s.userId),
        reference: s.reference != null ? String(s.reference) : null,
        terms: String(s.terms ?? "CONTADO"),
        subtotal: Number(s.subtotal) || 0,
        tax: Number(s.tax) || 0,
        total: Number(s.total) || 0,
        paid: Number(s.paid) || 0,
        purchaseDate: d(s.purchaseDate),
        lines: {
          create: lines
            .filter(isRecord)
            .map((l) => ({
              id: String(l.id),
              productId: String(l.productId),
              qty: Number(l.qty) || 0,
              unitCost: Number(l.unitCost) || 0,
              taxPercent: Number(l.taxPercent) || 0,
              lineTotal: Number(l.lineTotal) || 0,
            })),
        },
        payableSurcharges:
          surcharges.length > 0
            ? {
                create: surcharges.filter(isRecord).map((x) => ({
                  id: String(x.id),
                  amount: Number(x.amount) || 0,
                  note: x.note != null ? String(x.note) : null,
                  userId: String(x.userId),
                  createdAt: x.createdAt ? d(x.createdAt) : undefined,
                })),
              }
            : undefined,
      },
    });
  }

  const quotes = Array.isArray(payload.quotes) ? payload.quotes : [];
  for (const s of quotes) {
    if (!isRecord(s)) continue;
    const lines = Array.isArray(s.lines) ? s.lines : [];
    await tx.quote.create({
      data: {
        id: String(s.id),
        organizationId: orgId,
        createdAt: s.createdAt ? d(s.createdAt) : undefined,
        customerId: s.customerId != null ? String(s.customerId) : null,
        userId: String(s.userId),
        quoteNumber: s.quoteNumber != null ? String(s.quoteNumber) : null,
        status: String(s.status ?? "BORRADOR"),
        validUntil: s.validUntil ? d(s.validUntil) : null,
        subtotal: Number(s.subtotal) || 0,
        tax: Number(s.tax) || 0,
        total: Number(s.total) || 0,
        notes: s.notes != null ? String(s.notes) : null,
        serviceLabel: s.serviceLabel != null ? String(s.serviceLabel) : null,
        lines: {
          create: lines
            .filter(isRecord)
            .map((l) => ({
              id: String(l.id),
              productId: String(l.productId),
              qty: Number(l.qty) || 0,
              unitPrice: Number(l.unitPrice) || 0,
              taxPercent: Number(l.taxPercent) || 0,
              lineTotal: Number(l.lineTotal) || 0,
            })),
        },
      },
    });
  }

  const orders = Array.isArray(payload.orders) ? payload.orders : [];
  for (const s of orders) {
    if (!isRecord(s)) continue;
    const lines = Array.isArray(s.lines) ? s.lines : [];
    await tx.supplierOrder.create({
      data: {
        id: String(s.id),
        organizationId: orgId,
        createdAt: s.createdAt ? d(s.createdAt) : undefined,
        supplierId: s.supplierId != null ? String(s.supplierId) : null,
        userId: String(s.userId),
        orderNumber: s.orderNumber != null ? String(s.orderNumber) : null,
        status: String(s.status ?? "PENDIENTE"),
        expectedDate: s.expectedDate ? d(s.expectedDate) : null,
        notes: s.notes != null ? String(s.notes) : null,
        lines: {
          create: lines
            .filter(isRecord)
            .map((l) => ({
              id: String(l.id),
              productId: String(l.productId),
              qty: Number(l.qty) || 0,
              unitPrice: l.unitPrice != null ? Number(l.unitPrice) : null,
              notes: l.notes != null ? String(l.notes) : null,
            })),
        },
      },
    });
  }

  const transfers = Array.isArray(payload.stockTransfers) ? payload.stockTransfers : [];
  for (const s of transfers) {
    if (!isRecord(s)) continue;
    const lines = Array.isArray(s.lines) ? s.lines : [];
    await tx.stockTransfer.create({
      data: {
        id: String(s.id),
        organizationId: orgId,
        createdAt: s.createdAt ? d(s.createdAt) : undefined,
        userId: String(s.userId),
        transferNumber: s.transferNumber != null ? String(s.transferNumber) : null,
        fromLocationId: String(s.fromLocationId),
        toLocationId: String(s.toLocationId),
        status: String(s.status ?? "BORRADOR"),
        notes: s.notes != null ? String(s.notes) : null,
        sentAt: s.sentAt ? d(s.sentAt) : null,
        receivedAt: s.receivedAt ? d(s.receivedAt) : null,
        lines: {
          create: lines
            .filter(isRecord)
            .map((l) => ({
              id: String(l.id),
              productId: String(l.productId),
              qty: Number(l.qty) || 0,
            })),
        },
      },
    });
  }

  const adjs = Array.isArray(payload.stockAdjustments) ? payload.stockAdjustments : [];
  for (const s of adjs) {
    if (!isRecord(s)) continue;
    const lines = Array.isArray(s.lines) ? s.lines : [];
    await tx.stockAdjustment.create({
      data: {
        id: String(s.id),
        organizationId: orgId,
        createdAt: s.createdAt ? d(s.createdAt) : undefined,
        userId: String(s.userId),
        adjustmentNumber: s.adjustmentNumber != null ? String(s.adjustmentNumber) : null,
        reason: String(s.reason ?? ""),
        notes: s.notes != null ? String(s.notes) : null,
        lines: {
          create: lines
            .filter(isRecord)
            .map((l) => ({
              id: String(l.id),
              productId: String(l.productId),
              qtyDelta: Number(l.qtyDelta) || 0,
            })),
        },
      },
    });
  }

  const exps = Array.isArray(payload.expenses) ? payload.expenses : [];
  for (const r of exps) {
    if (!isRecord(r)) continue;
    await tx.expense.create({
      data: {
        id: String(r.id),
        organizationId: orgId,
        paymentMethod: String(r.paymentMethod ?? "EFECTIVO"),
        fromCashMovement: Boolean(r.fromCashMovement),
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        userId: String(r.userId),
        bookId: r.bookId != null ? String(r.bookId) : null,
        categoryId: r.categoryId != null ? String(r.categoryId) : null,
        category: String(r.category ?? ""),
        amount: Number(r.amount) || 0,
        expenseDate: r.expenseDate ? d(r.expenseDate) : new Date(),
        notes: r.notes != null ? String(r.notes) : null,
      },
    });
  }

  // Antes no venían en el respaldo: restaurar borraba los abonos de clientes y proveedores,
  // los conteos de inventario y los adelantos de empleados.
  const payment = (r: Record<string, unknown>) => ({
    id: String(r.id),
    organizationId: orgId,
    userId: ownRef(userIds, r.userId),
    cashSessionId: str(r.cashSessionId),
    cashMovementId: str(r.cashMovementId),
    receiptNumber: str(r.receiptNumber),
    amount: Number(r.amount) || 0,
    paymentMethod: String(r.paymentMethod ?? "EFECTIVO"),
    reference: str(r.reference),
    bankName: str(r.bankName),
    checkNumber: str(r.checkNumber),
    notes: str(r.notes),
    paymentDate: d(r.paymentDate),
    createdAt: r.createdAt ? d(r.createdAt) : undefined,
  });
  await inBatches(rows(payload.receivablePayments), (chunk) =>
    tx.receivablePayment.createMany({ data: chunk.map((r) => ({ ...payment(r), saleId: ownRef(saleIds, r.saleId) })) })
  );
  const purchaseIds = idsOf(payload.purchases);
  await inBatches(rows(payload.payablePayments), (chunk) =>
    tx.payablePayment.createMany({ data: chunk.map((r) => ({ ...payment(r), purchaseId: ownRef(purchaseIds, r.purchaseId) })) })
  );

  const audits = rows(payload.inventoryAudits);
  await inBatches(audits, (chunk) =>
    tx.inventoryAudit.createMany({
      data: chunk.map((r) => ({
        id: String(r.id),
        organizationId: orgId,
        userId: ownRef(userIds, r.userId),
        auditNumber: str(r.auditNumber),
        title: String(r.title ?? "Conteo"),
        categoryFilter: str(r.categoryFilter),
        status: String(r.status ?? "EN_PROCESO"),
        notes: str(r.notes),
        adjustmentId: str(r.adjustmentId),
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
        finalizedAt: r.finalizedAt ? d(r.finalizedAt) : null,
      })),
    })
  );
  const auditLines = children(audits, "lines", "auditId");
  await inBatches(auditLines, (chunk) =>
    tx.inventoryAuditLine.createMany({
      data: chunk.map((l) => ({
        id: String(l.id),
        auditId: String(l.auditId),
        productId: ownRef(productIds, l.productId),
        systemStock: Number(l.systemStock) || 0,
        countedStock: l.countedStock != null ? Number(l.countedStock) || 0 : null,
        unitCost: Number(l.unitCost) || 0,
        notes: str(l.notes),
      })),
    })
  );

  const employeeIds = idsOf(payload.employees);
  const periodIds = idsOf(payload.payrollPeriods);
  await inBatches(rows(payload.employeeAdvances), (chunk) =>
    tx.employeeAdvance.createMany({
      data: chunk.map((r) => ({
        id: String(r.id),
        organizationId: orgId,
        employeeId: ownRef(employeeIds, r.employeeId),
        userId: ownRef(userIds, r.userId),
        cashMovementId: str(r.cashMovementId),
        amount: Number(r.amount) || 0,
        paymentMethod: String(r.paymentMethod ?? "EFECTIVO"),
        status: String(r.status ?? "PENDIENTE"),
        payrollPeriodId: r.payrollPeriodId != null ? ownRef(periodIds, r.payrollPeriodId) : null,
        notes: str(r.notes),
        advanceDate: d(r.advanceDate),
        createdAt: r.createdAt ? d(r.createdAt) : undefined,
      })),
    })
  );
}

export async function replaceFullOrganizationFromBackup(
  prisma: PrismaClient,
  orgId: string,
  payload: unknown
): Promise<void> {
  if (!isRecord(payload)) throw new Error("INVALID_BACKUP");
  await prisma.$transaction(
    async (tx) => {
      await wipeOrganizationData(tx, orgId);
      await restoreOrganizationFromBackupPayload(tx, orgId, payload);
    },
    { maxWait: 30_000, timeout: 120_000 }
  );
}
