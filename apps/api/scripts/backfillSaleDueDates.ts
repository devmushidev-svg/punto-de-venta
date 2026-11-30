import { PrismaClient } from "@prisma/client";
import { saleDueDate } from "../src/lib/saleTerms.js";

const prisma = new PrismaClient();

try {
  const sales = await prisma.sale.findMany({
    where: { dueDate: null, terms: { in: ["15 DIAS", "30 DIAS", "45 DIAS", "60 DIAS"] } },
    select: { id: true, terms: true, saleDate: true },
  });
  let updated = 0;
  for (const sale of sales) {
    const dueDate = saleDueDate(sale.terms, sale.saleDate);
    if (!dueDate) continue;
    const result = await prisma.sale.updateMany({
      where: { id: sale.id, dueDate: null },
      data: { dueDate },
    });
    updated += result.count;
  }
  console.log(`Vencimientos actualizados: ${updated}`);
} finally {
  await prisma.$disconnect();
}
