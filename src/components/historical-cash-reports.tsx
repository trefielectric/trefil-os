"use client";

import { useState } from "react";
import { csvCell, downloadFile } from "@/lib/export";
import {
  getHistoricalCashMonth,
  HISTORICAL_CASH_MONTHS,
  type HistoricalCashSnapshot,
} from "@/lib/historical-cash";

const cop = new Intl.NumberFormat("es-CO", {
  style: "currency",
  currency: "COP",
  maximumFractionDigits: 3,
});

function amountLabel(amount: number | null) {
  return amount === null ? "Sin dato" : cop.format(amount);
}

function cashCsv(rows: (string | number | null)[][]) {
  return "\uFEFF" + rows.map((row) => row.map((cell) => (
    typeof cell === "number" ? String(cell).replace(".", ",") : csvCell(cell ?? "")
  )).join(";")).join("\r\n");
}

export function HistoricalCashReports({
  snapshot,
  month,
}: {
  snapshot: HistoricalCashSnapshot;
  month: number;
}) {
  const [exporting, setExporting] = useState<"pdf" | "xlsx" | null>(null);
  const [exportError, setExportError] = useState("");
  const report = getHistoricalCashMonth(snapshot, month);
  const period = `2026-${String(month).padStart(2, "0")}`;
  const label = HISTORICAL_CASH_MONTHS[month - 1];
  const consolidated = report.documentedClosing ?? report.partialClosing;

  function downloadBalances() {
    const rows: (string | number | null)[][] = [
      ["Período", "Cuenta", "Saldo del libro COP", "Disponible en informe COP", "Estado"],
      ...report.balances.map((balance) => [
        period, balance.account, balance.book, balance.reported, balance.pending ?? "",
      ]),
    ];
    downloadFile(`Caja-historica-saldos-${period}.csv`, cashCsv(rows));
  }

  function downloadMovements() {
    const rows: (string | number | null)[][] = [
      ["Mes del libro", "Fecha original", "Cuenta", "Tipo", "Valor del libro COP", "Tercero", "Categoría", "Observación", "Archivo", "Hoja y celda", "Grupo del informe", "Categoría del informe", "Valor del informe COP", "Fecha del informe", "Resultado de revisión"],
      ...report.rows.map((row) => [
        period, row[1], row[2], row[3], row[4], row[5], row[6], row[7],
        snapshot.names[row[8]], row[9], row[10], row[11], row[12], row[13], row[14],
      ]),
    ];
    downloadFile(`Caja-historica-movimientos-${period}.csv`, cashCsv(rows));
  }

  async function downloadReport(format: "pdf" | "xlsx") {
    setExporting(format);
    setExportError("");
    try {
      const exports = await import("@/lib/historical-cash-export");
      const download = format === "pdf" ? exports.downloadHistoricalCashPdf : exports.downloadHistoricalCashExcel;
      await download(snapshot, month);
    } catch {
      setExportError(`No se pudo preparar el informe ${format === "pdf" ? "PDF" : "Excel"}.`);
    } finally {
      setExporting(null);
    }
  }

  return (
    <section aria-labelledby="historical-cash-report-title">
      <h2 id="historical-cash-report-title">Informe histórico de Caja · {label} de 2026</h2>
      <p>Consulta documental basada en los libros de Caja y sus referencias de revisión.</p>
      <div className="hub-actions">
        <button type="button" disabled={exporting !== null} onClick={() => void downloadReport("pdf")}>
          {exporting === "pdf" ? "Preparando PDF…" : "Descargar PDF"}
        </button>
        <button type="button" disabled={exporting !== null} onClick={() => void downloadReport("xlsx")}>
          {exporting === "xlsx" ? "Preparando Excel…" : "Descargar Excel"}
        </button>
        <button type="button" onClick={downloadBalances}>Descargar saldos CSV</button>
        <button type="button" onClick={downloadMovements}>Descargar movimientos CSV</button>
      </div>
      {exportError && <p role="alert">{exportError}</p>}
      <p>
        <strong>{report.movementCount.toLocaleString("es-CO")}</strong> movimientos con importe
        {" · "}{report.reviewOnlyCount.toLocaleString("es-CO")} referencias sin importe de libro
        {" · "}{report.dateReviewCount.toLocaleString("es-CO")} movimientos con fecha por revisar.
      </p>
      <p>
        Entradas en libros <strong>{amountLabel(report.bookInflows)}</strong>
        {" · "}Salidas en libros <strong>{amountLabel(report.bookOutflows)}</strong>.
        Se incluyen los movimientos con fecha válida en el mes del libro.
      </p>
      <div className="hub-table">
        <table>
          <caption>Saldos documentados de {label.toLowerCase()}</caption>
          <thead>
            <tr><th scope="col">Cuenta</th><th scope="col">Saldo del libro</th><th scope="col">Disponible en informe</th></tr>
          </thead>
          <tbody>
            {report.balances.map((balance) => (
              <tr key={balance.account}>
                <th scope="row">{balance.account}</th>
                <td>{balance.pending ?? amountLabel(balance.book)}</td>
                <td>{amountLabel(balance.reported)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr><th scope="row">{report.missingBalanceCount ? "Saldo parcial del libro" : "Saldo del libro"}</th><td>{amountLabel(consolidated)}</td><td>—</td></tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}
