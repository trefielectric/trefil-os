import { fromCents } from "@/lib/finance/money";
import { excelMoney } from "@/lib/cash-report-export";
import {
  amountCents, approved, cop, copCents, destinationLabels, formatDate, linePaymentStatus, periodLabels,
  periodRange, sumCents, type PayrollItem, type PayrollLine, type PayrollPayment, type PayrollPeriod,
} from "./ui-types";

const navy = "#1d3d6a";
const ink = "#243957";
const yellow = "#f8e62b";
const slate = "#526681";
const title = (period: PayrollPeriod) => `NOMINA-${period.starts_on}-${period.ends_on}`;
const pdfMoney = (value: string) => value.replaceAll("−", "-").replaceAll(" ", " ");

export async function downloadPayslip(period: PayrollPeriod, line: PayrollLine, items: PayrollItem[], payments: PayrollPayment[]) {
  if (!approved(period)) throw new Error("El comprobante se emite una vez aprobada la liquidación.");
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ format: "a4" });
  const reference = `${title(period)}-${line.id.slice(0, 8).toUpperCase()}`;
  doc.setProperties({ title: "Comprobante de nómina", author: "TrefiElectric", subject: reference });
  const header = () => {
    doc.setFillColor(navy);
    doc.rect(0, 0, 210, 27, "F");
    doc.setFillColor(yellow);
    doc.rect(0, 27, 210, 1.2, "F");
    doc.setTextColor("#ffffff");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.text("TREFIL OS", 14, 11);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.text("TREFIELECTRIC / NÓMINA", 14, 19);
    doc.text(reference, 196, 19, { align: "right" });
  };
  header();
  doc.setFont("helvetica", "bold");
  doc.setTextColor(ink);
  doc.setFontSize(19);
  doc.text("Comprobante de nómina", 14, 40);
  doc.setFontSize(10);
  doc.text("Liquidación aprobada", 14, 48);
  doc.setTextColor(slate);
  doc.text(linePaymentStatus(line, payments), 196, 48, { align: "right" });

  autoTable(doc, {
    startY: 53,
    margin: { left: 14, right: 14 },
    theme: "plain",
    styles: { fontSize: 9, cellPadding: 2.1, textColor: ink, fillColor: "#f2f5f8", overflow: "linebreak" },
    columnStyles: { 0: { cellWidth: 91 }, 1: { cellWidth: 91 } },
    body: [
      [line.employee_name, periodRange(period)],
      [`Documento: ${line.document_last_four ? `*** ${line.document_last_four}` : "Sin detalle"}  |  Área: ${line.department}`, `Días liquidados: ${line.paid_days}`],
      [`Cargo: ${line.position}  |  Salario mensual: ${pdfMoney(cop(line.salary_monthly))}`, `Aprobación: ${formatDate(period.approved_at)}`],
    ],
  });

  const detail = items.filter(row => row.line_id === line.id);
  const lastY = () => (doc as typeof doc & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  const sections = [
    { title: "Devengados", type: "earning", total: line.earnings, totalLabel: "Total devengado" },
    { title: "Descuentos y ajustes de empresa", type: "deduction", total: line.company_deductions, totalLabel: "Total descuentos empresa" },
    { title: "Descuentos externos · Fondetrefil", type: "fund", total: line.fund_deductions, totalLabel: "Total descuentos Fondetrefil" },
  ];
  for (const section of sections) {
    const body = detail.filter(row => row.category === section.type)
      .map(row => [row.label, pdfMoney(cop(row.amount))]);
    if (section.type === "deduction") body.push([section.totalLabel, pdfMoney(cop(section.total))]);
    const foot = [[
      section.type === "deduction" ? "Neto antes de Fondetrefil" : section.totalLabel,
      pdfMoney(cop(section.type === "deduction" ? line.net_before_fund : section.total)),
    ]];
    autoTable(doc, {
      startY: lastY() + 6,
      margin: { left: 14, right: 14, top: 35, bottom: 17 },
      head: [[section.title, "COP"]],
      body,
      foot,
      theme: "plain",
      showFoot: "lastPage",
      headStyles: { fillColor: navy, textColor: "#ffffff", fontStyle: "bold" },
      footStyles: { fillColor: "#edf2f7", textColor: ink, fontStyle: "bold" },
      styles: { fontSize: 9.5, cellPadding: 2.4, textColor: ink, overflow: "linebreak" },
      columnStyles: { 0: { cellWidth: 132 }, 1: { cellWidth: 50, halign: "right" } },
      rowPageBreak: "avoid",
      didParseCell: cell => {
        if (cell.column.index === 1) cell.cell.styles.halign = "right";
        if (section.type === "deduction" && cell.section === "body" && cell.row.index === body.length - 1) {
          cell.cell.styles.fontStyle = "bold";
        }
      },
      willDrawPage: () => { if (doc.getCurrentPageInfo().pageNumber > 1) header(); },
    });
  }

  let y = lastY() + 8;
  if (y > 250) {
    doc.addPage();
    header();
    y = 36;
  }
  doc.setFillColor(navy);
  doc.roundedRect(14, y, 182, 15, 2, 2, "F");
  doc.setTextColor("#ffffff");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.text("Neto a recibir por el colaborador", 18, y + 9);
  doc.setFontSize(15);
  doc.text(pdfMoney(cop(line.net_pay)), 192, y + 9.5, { align: "right" });
  doc.setTextColor(ink);
  doc.setFontSize(9);
  doc.text("Aprobación de nómina", 14, y + 24);
  doc.setFont("helvetica", "normal");
  doc.text(`Autorizado por ${period.approved_by_name ?? period.approved_by ?? "—"}  |  ID ${period.id}`, 14, y + 30, { maxWidth: 182 });
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setTextColor(slate);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.text(reference, 14, 287);
    doc.text(`Página ${page} de ${pageCount}`, 196, 287, { align: "right" });
  }
  doc.save(`${reference}.pdf`);
}

export async function downloadPayrollConsolidated(period: PayrollPeriod, lines: PayrollLine[], payments: PayrollPayment[]) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", format: "a4" });
  const columns: ((line: PayrollLine) => string | number)[] = [
    line => line.earnings, line => line.company_deductions, line => line.net_before_fund,
    line => line.fund_deductions, line => line.net_pay, line => line.business_cost,
  ];
  const totals = columns.map(field => pdfMoney(copCents(sumCents(lines, field))));
  doc.setProperties({ title: "Consolidado de nómina", author: "TrefiElectric", subject: title(period) });
  autoTable(doc, {
    startY: 38,
    margin: { top: 38, left: 12, right: 12, bottom: 16 },
    head: [["Colaborador", "Departamento / cargo", "Devengado", "Deducciones empresa", "Neto antes del fondo", "Fondetrefil", "Neto final", "Costo empresa", "Pago al colaborador"]],
    body: lines.map(line => [line.employee_name, `${line.department} / ${line.position}`, ...columns.map(field => pdfMoney(cop(field(line)))), approved(period) ? linePaymentStatus(line, payments) : "Sin aprobar"]),
    foot: [["Total consultado", "", ...totals, ""]],
    showFoot: "lastPage",
    styles: { fontSize: 8.2, textColor: ink, cellPadding: 2.5, overflow: "linebreak" },
    headStyles: { fillColor: navy, textColor: "#ffffff" },
    footStyles: { fillColor: "#edf2f7", textColor: ink, fontStyle: "bold" },
    rowPageBreak: "avoid",
    willDrawPage: () => {
      doc.setFillColor(navy);
      doc.rect(0, 0, 297, 25, "F");
      doc.setFillColor(yellow);
      doc.rect(0, 25, 297, 1.2, "F");
      doc.setFont("helvetica", "bold");
      doc.setFontSize(16);
      doc.setTextColor("#ffffff");
      doc.text("TREFIL OS / Consolidado de nómina", 12, 11);
      doc.setFontSize(9.5);
      doc.setFont("helvetica", "normal");
      doc.text(`${periodRange(period)}   |   ${periodLabels[period.status]}   |   COP`, 12, 19);
    },
    didDrawPage: page => {
      doc.setTextColor(slate);
      doc.setFontSize(8);
      doc.text(title(period), 12, 201);
      doc.text(`Página ${page.pageNumber}`, 285, 201, { align: "right" });
    },
  });
  doc.save(`${title(period)}-CONSOLIDADO.pdf`);
}

export async function downloadPayrollAccounting(period: PayrollPeriod, lines: PayrollLine[], items: PayrollItem[], payments: PayrollPayment[], mode: "cash" | "obligations") {
  if (mode === "cash" && !approved(period)) throw new Error("Aprueba la liquidación para generar la distribución de Caja.");
  const module = await import("exceljs");
  const Workbook = module.Workbook ?? module.default.Workbook;
  const workbook = new Workbook();
  workbook.creator = "Trefil OS";
  const sheet = workbook.addWorksheet(mode === "cash" ? "Distribución" : "Obligaciones");
  const salaryRows = lines.flatMap(line => [
    { line, destination: "employee", label: "Pago al colaborador", amount: line.net_pay, itemId: undefined },
    { line, destination: "fund", label: "Transferencia a Fondetrefil", amount: line.fund_deductions, itemId: undefined },
  ] as const);
  const obligations = items.filter(item => item.category === "obligation");
  const obligationRows = lines.flatMap(line => obligations.filter(item => item.line_id === line.id)
    .map(item => ({ line, destination: "obligation" as const, label: item.label, amount: item.amount, itemId: item.id })));
  const dueRows = mode === "cash" ? [...salaryRows, ...obligationRows] : obligationRows;
  const representedLines = new Set(lines.map(line => line.id));
  const references = payments.filter(payment => payment.period_id === period.id && representedLines.has(payment.line_id));
  const getPaid = (row: typeof dueRows[number]) => sumCents(references.filter(payment =>
    !payment.reversed && payment.line_id === row.line.id && payment.destination === row.destination &&
    (row.itemId == null || payment.item_id === row.itemId)), payment => payment.amount);
  const cashNumber = (cents: bigint) => excelMoney(fromCents(cents));
  const headers = ["Colaborador", "Departamento", "Cargo", "Destino o concepto", mode === "cash" ? "Autorizado COP" : "Causado COP", "Pagado en Caja COP", "Saldo COP"];
  sheet.addRow([`${mode === "cash" ? "Distribución administrativa para Caja" : "Obligaciones de ley"} | ${periodRange(period)}`]);
  sheet.mergeCells(1, 1, 1, headers.length);
  sheet.addRow([periodLabels[period.status]]);
  sheet.addRow(headers);
  for (const row of dueRows) {
    const authorized = amountCents(row.amount);
    if (authorized === 0n) continue;
    const paid = getPaid(row);
    sheet.addRow([row.line.employee_name, row.line.department, row.line.position, row.label, cashNumber(authorized), cashNumber(paid), cashNumber(authorized - paid)]);
  }
  sheet.columns = [30, 22, 22, 34, 18, 22, 18].map(width => ({ width }));
  for (const column of [5, 6, 7]) sheet.getColumn(column).numFmt = '"$" #,##0.00';
  sheet.autoFilter = "A3:G3";
  styleHeading(sheet.getRow(1));
  styleHeading(sheet.getRow(3));
  sheet.views = [{ state: "frozen", ySplit: 3 }];
  if (mode === "cash") {
    const control = workbook.addWorksheet("Control de nómina");
    control.addRow(["Colaborador", "Neto antes del fondo", "Pago al colaborador", "Fondetrefil", "Diferencia de asignación"]);
    for (const line of lines) {
      const net = amountCents(line.net_before_fund);
      const employee = amountCents(line.net_pay);
      const fund = amountCents(line.fund_deductions);
      control.addRow([line.employee_name, cashNumber(net), cashNumber(employee), cashNumber(fund), cashNumber(net - employee - fund)]);
    }
    control.columns = [32, 24, 24, 22, 27].map(width => ({ width }));
    for (const column of [2, 3, 4, 5]) control.getColumn(column).numFmt = '"$" #,##0.00';
    styleHeading(control.getRow(1));
    control.autoFilter = "A1:E1";
    const movements = workbook.addWorksheet("Movimientos de Caja");
    movements.addRow(["Colaborador relacionado", "Destino", "Referencia", "Fecha", "Valor COP", "Conciliación", "ID de Caja"]);
    const names = new Map(lines.map(line => [line.id, line.employee_name]));
    references.forEach(row => movements.addRow([
      names.get(row.line_id) ?? "", destinationLabels[row.destination], row.reference, row.paid_on,
      cashNumber(amountCents(row.amount)), row.reversed ? "Reversado" : row.reconciled ? "Conciliado" : "Pendiente", row.cash_transaction_id,
    ]));
    styleHeading(movements.getRow(1));
    movements.columns = [30, 23, 25, 16, 18, 19, 40].map(width => ({ width }));
    movements.getColumn(5).numFmt = '"$" #,##0.00';
    movements.autoFilter = "A1:G1";
  }
  const bytes = await workbook.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${title(period)}-${mode === "cash" ? "CAJA" : "OBLIGACIONES"}.xlsx`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function styleHeading(row: import("exceljs").Row) {
  row.font = { name: "Arial", bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D3D6A" } };
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 22;
}
