import assert from "node:assert/strict";
import test from "node:test";
import {
  getHistoricalCashMonth,
  hasHistoricalCashBookDate,
  validateHistoricalCashSnapshot,
  type HistoricalCashRow,
  type HistoricalCashSnapshot,
} from "../src/lib/historical-cash";

function workbookRow(month: number, date: string, amount: number | null, cell: string): HistoricalCashRow {
  return [month, date, "Caja", "Entrada", amount, "", "", "", "book", cell, "", "", null, "", ""];
}

function fixture(): HistoricalCashSnapshot {
  return {
    version: 1,
    accounts: ["Caja", "Billetera"],
    names: { book: "Libro de prueba.xlsx" },
    rows: [
      workbookRow(1, "2026-01-31", 15, "Caja!E3"),
      workbookRow(11, "2026-11-01", -4, "Caja!E4"),
      workbookRow(11, "2026-10-31", 7, "Caja!E5"),
      workbookRow(11, "", null, "Caja!E6"),
    ],
    tot: Array.from({ length: 11 }, (_, i) => i === 10 ? [11, 15.125, null] : [i + 1, 6.875, -2.125]),
    reports: Array.from({ length: 11 }, (_, i) => i === 10 ? [null, null] : [7, 3]),
    pending: { "11": { Billetera: "Pendiente de adjuntar" } },
  };
}

test("the historical month counts book rows independently of report references and date exceptions", () => {
  const snapshot = validateHistoricalCashSnapshot(fixture());
  const november = getHistoricalCashMonth(snapshot, 11);

  assert.equal(november.rows.length, 3);
  assert.equal(november.movementCount, 2);
  assert.equal(november.reviewOnlyCount, 1);
  assert.equal(november.dateReviewCount, 1);
  assert.equal(november.bookInflows, -4);
  assert.equal(november.bookOutflows, null);
  assert.equal(november.rows[0][4], -4);
  assert.equal(november.documentedClosing, null);
  assert.equal(november.partialClosing, 15.125);
  assert.equal(november.missingBalanceCount, 1);
  assert.deepEqual(november.balances[1], {
    account: "Billetera", book: null, reported: null, pending: "Pendiente de adjuntar",
  });

  const january = getHistoricalCashMonth(snapshot, 1);
  assert.equal(january.documentedClosing, 4.75);
  assert.equal(january.bookInflows, 15);
  assert.equal(january.partialClosing, null);
  assert.equal(january.balances[1].reported, 3);
  assert.throws(() => getHistoricalCashMonth(snapshot, 12), /enero a noviembre/);
});

test("zero closing balances stay known and wholly missing balances are never shown as zero", () => {
  const snapshot = fixture();
  snapshot.tot[9] = [10, 0, 0];
  snapshot.tot[10] = [11, null, null];

  assert.equal(getHistoricalCashMonth(snapshot, 10).documentedClosing, 0);
  const missing = getHistoricalCashMonth(snapshot, 11);
  assert.equal(missing.documentedClosing, null);
  assert.equal(missing.partialClosing, null);
  assert.equal(missing.missingBalanceCount, 2);
});

test("the historical snapshot validates row evidence and monthly balances before use", () => {
  assert.equal(hasHistoricalCashBookDate(workbookRow(2, "2026-02-29", 5, "Caja!E9")), false);
  assert.equal(hasHistoricalCashBookDate(workbookRow(2, "2026-02-28", 5, "Caja!E9")), true);
  assert.throws(() => validateHistoricalCashSnapshot(null), /no está disponible/);
  assert.throws(() => validateHistoricalCashSnapshot({ ...fixture(), version: 2 }), /formato/);
  assert.throws(() => validateHistoricalCashSnapshot({ ...fixture(), names: {} }), /formato/);
  assert.throws(() => validateHistoricalCashSnapshot({ ...fixture(), rows: [[1, "2026-01-01"]] }), /formato/);
  assert.throws(() => validateHistoricalCashSnapshot({ ...fixture(), reports: [[99]] }), /formato/);
});
