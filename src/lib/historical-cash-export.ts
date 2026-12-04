import {
  getHistoricalCashMonth,
  HISTORICAL_CASH_MONTHS,
  type HistoricalCashSnapshot,
} from "./historical-cash";

const NAVY = "#1D3D6A";
const YELLOW = "#F8E62B";
const PAPER = "#F2F5F9";
const STATE = "En revisión";
const TITLE = "Informe histórico de Caja";
const BASIS = "Libros de Caja y referencias de los informes para conciliación.";
const BOOK_TOTAL_BASIS = "Movimientos del libro con fecha válida en el período.";
const MONEY_FORMAT = '#,##0.00########;[Red]-#,##0.00########;0.00';
const pdfNumber = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 10 });

type Rows = (string | number | null)[][];

const movementHeadings = [
  "Mes del libro", "Fecha original", "Cuenta", "Tipo", "Valor del libro COP",
  "Tercero", "Categoría", "Observación", "Archivo", "Hoja y celda",
  "Grupo del informe", "Categoría del informe", "Valor del informe COP", "Fecha del informe", "Resultado de revisión",
];

const balanceHeadings = ["Cuenta", "Saldo del libro COP", "Disponible en informe COP", "Observación"];

function cashReportData(snapshot: HistoricalCashSnapshot, month: number) {
  const report = getHistoricalCashMonth(snapshot, month);
  const period = `2026-${String(month).padStart(2, "0")}`;
  const label = `${HISTORICAL_CASH_MONTHS[month - 1]} de 2026`;
  const summary: Rows = [
    ["Movimientos con importe de libro", report.movementCount],
    ["Referencias sin importe de libro", report.reviewOnlyCount],
    ["Movimientos con fecha por revisar", report.dateReviewCount],
    ["Entradas en libros COP", report.bookInflows],
    ["Salidas en libros COP", report.bookOutflows],
    ["Cuentas con saldo pendiente", report.missingBalanceCount],
    [report.missingBalanceCount ? "Saldo parcial del libro COP" : "Saldo del libro COP",
      report.documentedClosing ?? report.partialClosing],
  ];
  const balances: Rows = report.balances.map(({ account, book, reported, pending }) => [
    account, book, reported, pending ?? "",
  ]);
  return { report, label, period, summary, balances };
}

export async function createHistoricalCashWorkbook(snapshot: HistoricalCashSnapshot, month: number) {
  const data = cashReportData(snapshot, month);
  const excel = await import("exceljs");
  const Workbook = excel.Workbook ?? excel.default.Workbook;
  const book = new Workbook();
  book.creator = "TrefiElectric";
  book.title = `${TITLE} - ${data.label}`;
  book.subject = STATE;

  const tables = [
    { name: "Resumen", headers: ["Concepto", "Valor"], rows: data.summary, widths: [55, 25], money: [] },
    { name: "Saldos", headers: balanceHeadings, rows: data.balances, widths: [39, 27, 27, 36], money: [2, 3] },
    {
      name: "Movimientos", headers: movementHeadings, money: [5, 13],
      widths: [15, 18, 32, 17, 24, 30, 29, 48, 44, 25, 29, 29, 24, 18, 43],
      rows: data.report.rows.map((row) => [
        data.period, row[1], row[2], row[3], row[4], row[5], row[6], row[7],
        snapshot.names[row[8]], row[9], row[10], row[11], row[12], row[13], row[14],
      ]),
    },
  ];

  for (const table of tables) {
    const sheet = book.addWorksheet(table.name, {
      views: [{ state: "frozen", ySplit: 5 }],
      pageSetup: { paperSize: 9, orientation: table.name === "Movimientos" ? "landscape" : "portrait",
        fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: "5:5" },
    });
    sheet.columns = table.widths.map((width) => ({ width }));
    for (const [index, line] of [
      `${TITLE} · ${table.name}`,
      `${data.label} · COP · ${STATE}`,
      "Las celdas vacías indican falta de dato.",
    ].entries()) {
      sheet.mergeCells(index + 1, 1, index + 1, table.headers.length);
      const cell = sheet.getCell(index + 1, 1);
      cell.value = line;
      cell.font = { name: "Arial", size: index === 0 ? 16 : 10, bold: index < 2,
        color: { argb: index === 0 ? "FFFFFFFF" : "FF1D3D6A" } };
      cell.alignment = { vertical: "middle" };
      sheet.getRow(index + 1).height = index === 0 ? 28 : 18;
      if (index === 0) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1D3D6A" } };
    }

    const header = sheet.getRow(5);
    header.values = table.headers;
    header.height = 26;
    header.font = { name: "Arial", size: 10, bold: true, color: { argb: "FF1D3D6A" } };
    header.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF8E62B" } };
    header.alignment = { vertical: "middle", wrapText: true };

    for (const [index, values] of table.rows.entries()) {
      const row = sheet.getRow(index + 6);
      row.values = values;
      row.font = { name: "Arial", size: 10 };
      row.alignment = { vertical: "top", wrapText: true };
      const lines = values.reduce<number>((longest, value, column) => {
        if (typeof value !== "string") return longest;
        const count = value.split("\n").reduce((height, part) => (
          height + Math.max(1, Math.ceil(part.length / (table.widths[column] - 4)))
        ), 0);
        return Math.max(longest, count);
      }, 1);
      row.height = Math.min(400, 14 * lines + 3);
      if (index % 2) row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF2F5F9" } };
      for (const column of table.money) row.getCell(column).numFmt = MONEY_FORMAT;
      if (table.name === "Resumen" && String(values[0]).includes("COP")) row.getCell(2).numFmt = MONEY_FORMAT;
    }

    if (table.name !== "Resumen") sheet.autoFilter = {
      from: { row: 5, column: 1 },
      to: { row: 5 + table.rows.length, column: table.headers.length },
    };
    sheet.headerFooter.oddFooter = `&L${STATE}&R Página &P de &N`;
    if (table.name === "Resumen") {
      sheet.mergeCells("A14:B14");
      sheet.mergeCells("A15:B15");
      sheet.getCell("A14").value = BASIS;
      sheet.getCell("A15").value = BOOK_TOTAL_BASIS;
      for (const index of [14, 15]) {
        sheet.getRow(index).height = 19;
        sheet.getRow(index).font = { name: "Arial", size: 10, color: { argb: "FF465A76" } };
      }
    }
  }
  return book;
}

function pdfValue(value: string | number | null): string {
  if (value === null) return "Sin dato";
  return typeof value === "number" ? pdfNumber.format(value) : value;
}

export async function createHistoricalCashPdf(snapshot: HistoricalCashSnapshot, month: number) {
  const data = cashReportData(snapshot, month);
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const width = doc.internal.pageSize.getWidth();
  const height = doc.internal.pageSize.getHeight();
  const margin = { top: 41, right: 12, bottom: 16, left: 12 };
  doc.setProperties({ title: `${TITLE} - ${data.label}`, subject: STATE, author: "TrefiElectric" });

  function pageHeader(section: string) {
    doc.setFillColor(NAVY);
    doc.rect(0, 0, width, 26, "F");
    doc.setFillColor(YELLOW);
    doc.rect(0, 26, width, 1.5, "F");
    doc.setTextColor("#FFFFFF");
    doc.setFont("helvetica", "bold").setFontSize(17);
    doc.text(TITLE, margin.left, 11.5);
    doc.setFont("helvetica", "normal").setFontSize(9);
    doc.text(`TrefiElectric · ${data.label} · COP`, margin.left, 20);
    doc.setFont("helvetica", "bold").setFontSize(10);
    doc.text(STATE, width - margin.right, 14, { align: "right" });
    doc.setTextColor(NAVY).setFontSize(11);
    doc.text(section, margin.left, 36);
  }

  const tableStyle = {
    margin,
    styles: { font: "helvetica", fontSize: 8, cellPadding: 2, overflow: "linebreak" as const, textColor: "#223249" },
    headStyles: { fillColor: NAVY, textColor: "#FFFFFF" },
    alternateRowStyles: { fillColor: PAPER },
    rowPageBreak: "avoid" as const,
  };
  autoTable(doc, {
    ...tableStyle,
    startY: 41,
    head: [["Concepto", "Valor"]],
    body: data.summary.map((row) => row.map(pdfValue)),
    willDrawPage: () => pageHeader("Resumen del período"),
  });

  const summaryEnd = (doc as typeof doc & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  let balancesY = summaryEnd + 19;
  if (balancesY > height - 60) {
    doc.addPage();
    pageHeader("Saldos por cuenta");
    balancesY = 41;
  } else {
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor("#465A76");
    doc.text(BOOK_TOTAL_BASIS, margin.left, summaryEnd + 6);
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(NAVY);
    doc.text("Saldos por cuenta", margin.left, balancesY - 4);
  }
  autoTable(doc, {
    ...tableStyle,
    startY: balancesY,
    head: [balanceHeadings],
    body: data.balances.map((row) => row.map(pdfValue)),
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" } },
    willDrawPage: ({ pageNumber }) => {
      if (pageNumber > 1) pageHeader("Saldos por cuenta");
    },
  });

  doc.addPage();
  autoTable(doc, {
    ...tableStyle,
    startY: 41,
    head: [["Fecha original", "Cuenta y tipo", "Tercero, categoría y observación", "Valor del libro COP",
      "Valor y referencia del informe", "Archivo, hoja y celda", "Resultado de revisión"]],
    body: data.report.rows.length ? data.report.rows.map((row) => [
      row[1] || "Sin fecha",
      [row[2], row[3]].filter(Boolean).join("\n"),
      [row[5], row[6], row[7]].filter(Boolean).join("\n"),
      pdfValue(row[4]),
      [pdfValue(row[12]), row[13], row[10], row[11]].filter(Boolean).join("\n"),
      [snapshot.names[row[8]], row[9]].join("\n"),
      row[14],
    ]) : [[{ content: "Sin movimientos ni referencias en este período.", colSpan: 7 }]],
    columnStyles: {
      0: { cellWidth: 22 }, 1: { cellWidth: 32 }, 2: { cellWidth: 60 },
      3: { cellWidth: 31, halign: "right" }, 4: { cellWidth: 37 },
      5: { cellWidth: 52 }, 6: { cellWidth: width - margin.left - margin.right - 234 },
    },
    willDrawPage: () => pageHeader("Movimientos y referencias del período"),
  });

  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page).setFont("helvetica", "normal").setFontSize(7).setTextColor("#465A76");
    doc.text(BASIS, margin.left, height - 6);
    doc.text(`Página ${page} de ${pageCount}`, width - margin.right, height - 6, { align: "right" });
  }
  return doc;
}

function filename(month: number, extension: "pdf" | "xlsx") {
  return `Caja-historica-2026-${String(month).padStart(2, "0")}.${extension}`;
}

export async function downloadHistoricalCashPdf(snapshot: HistoricalCashSnapshot, month: number) {
  const doc = await createHistoricalCashPdf(snapshot, month);
  doc.save(filename(month, "pdf"));
}

export async function downloadHistoricalCashExcel(snapshot: HistoricalCashSnapshot, month: number) {
  const book = await createHistoricalCashWorkbook(snapshot, month);
  const buffer = await book.xlsx.writeBuffer();
  const blob = new Blob([new Uint8Array(buffer)], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename(month, "xlsx");
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
