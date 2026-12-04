import assert from "node:assert/strict";
import test from "node:test";
import { createHistoricalCashPdf, createHistoricalCashWorkbook } from "../src/lib/historical-cash-export";
import type { HistoricalCashSnapshot } from "../src/lib/historical-cash";

const source = "Libro de prueba.xlsx";
const fixture: HistoricalCashSnapshot = {
  version: 1,
  accounts: ["Caja", "Billetera"],
  names: { book: source },
  rows: [
    [1, "2026-01-09", "Caja", "Entrada", 1, "Enero", "", "", "book", "Hoja!A2", "", "", 1, "2026-01-09", ""],
    [11, "2026-11-04", "Caja", "Salida", -12.12345, "=NO_ES_FORMULA()", "Servicio", "", "book", "Hoja!A3", "", "", null, "", "Solo en libro"],
    [11, "", "Billetera", "", null, "", "", "", "book", "Hoja!A4", "", "", 0, "2026-11-05", "Solo en informe"],
  ],
  tot: Array.from({ length: 11 }, (_, index) => [index + 1, 51.125, null]),
  reports: Array.from({ length: 11 }, () => [0, null]),
  pending: { 11: { Billetera: "Pendiente de adjuntar" } },
};

test("the saved historical workbook preserves selected-period values, missing amounts and source cells", async () => {
  const excel = await import("exceljs");
  const workbook = await createHistoricalCashWorkbook(fixture, 11);
  const saved = new excel.default.Workbook();
  await saved.xlsx.load(await workbook.xlsx.writeBuffer());

  const report = saved.getWorksheet("Resumen")!;
  const balances = saved.getWorksheet("Saldos")!;
  const rows = saved.getWorksheet("Movimientos")!;
  assert.equal(report.getCell("A2").value, "Noviembre de 2026 · COP · En revisión");
  assert.equal(report.getCell("A12").value, "Saldo parcial del libro COP");
  assert.equal(report.getCell("B12").value, 51.125);
  assert.equal(balances.getCell("C6").value, 0);
  assert.equal(balances.getCell("B7").value, null);
  assert.equal(balances.getCell("D7").value, "Pendiente de adjuntar");
  assert.equal(rows.getCell("A6").value, "2026-11");
  assert.equal(rows.getCell("E6").value, -12.12345);
  assert.equal(rows.getCell("F6").value, "=NO_ES_FORMULA()");
  assert.equal(rows.getCell("I6").value, source);
  assert.equal(rows.getCell("J6").value, "Hoja!A3");
  assert.equal(rows.getCell("M6").value, null);
  assert.equal(rows.getCell("E7").value, null);
  assert.equal(rows.getCell("M7").value, 0);
  assert.equal(rows.rowCount, 7);
});

test("the historical PDF includes a summary and a movement appendix for the selected month", async () => {
  const pdf = await createHistoricalCashPdf(fixture, 11);
  assert.equal(pdf.getNumberOfPages(), 2);
  const serialized = pdf.output();
  assert.match(serialized, /^%PDF-/);
  assert.match(serialized, /Hoja!A3/);
  assert.match(serialized, /Hoja!A4/);
  assert.doesNotMatch(serialized, /Hoja!A2/);
  assert.match(serialized, /Saldo parcial del libro COP/);
  assert.match(serialized, /Sin dato/);
});
