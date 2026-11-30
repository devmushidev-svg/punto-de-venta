const test = require("node:test");
const assert = require("node:assert/strict");
const { ticketPageSize, buildPrintOptions, ticketWidth } = require("../printing");

test("ticket de 80 mm mide lo que mide el contenido, no una hoja carta", () => {
  // 600 px de contenido ≈ 158.75 mm + 10 mm de márgenes y corte
  assert.deepEqual(ticketPageSize(80, 600), { width: 80000, height: 169000 });
});

test("ticket corto no baja de 60 mm y uno enorme se limita a 3 m", () => {
  assert.equal(ticketPageSize(80, 10).height, 60000);
  assert.equal(ticketPageSize(80, 999999).height, 3000000);
});

test("solo 80 o 58 mm", () => {
  assert.equal(ticketWidth(58), 58);
  assert.equal(ticketWidth("58"), 58);
  assert.equal(ticketWidth(76), 80);
  assert.equal(ticketPageSize(58, 600).width, 58000);
});

test("opciones: silencioso, impresora elegida, carta en Letter", () => {
  const t = buildPrintOptions("ticket", { deviceName: "POS-80", pageSize: { width: 80000, height: 100000 } });
  assert.equal(t.silent, true);
  assert.equal(t.deviceName, "POS-80");
  assert.deepEqual(t.pageSize, { width: 80000, height: 100000 });
  const c = buildPrintOptions("carta", { deviceName: "" });
  assert.equal(c.pageSize, "Letter");
  assert.equal("deviceName" in c, false, "vacío = predeterminada de Windows");
});
