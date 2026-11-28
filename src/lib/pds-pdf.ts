import {
  A4,
  INK,
  LIGHT,
  MARGIN,
  MUTED,
  createPdfDoc,
  newPage,
  rgbOf,
  text,
  wrap,
} from "./pdf";
import { compactRub, rub, yearsWord } from "./format";
import { PAYOUT_LABELS, PDS_RULES, cofinancingRate, simulatePds, type PdsScenario } from "./pds";

/** Отчёт по ПДС: то же оформление, что у калькулятора ИИС-3. */
export async function buildPdsPdf(scenario: PdsScenario): Promise<Blob> {
  const result = simulatePds(scenario);
  const ctx = await createPdfDoc();
  const { doc, regular, semibold, bold } = ctx;
  newPage(ctx);

  const width = A4.width - MARGIN * 2;
  const draw = (value: string, opts: Parameters<typeof text>[2] = {}) => text(ctx, value, opts);

  draw("ТРИИС", { size: 22, font: bold, gap: 2 });
  draw("Калькулятор ПДС", { size: 10, color: MUTED, gap: 14 });

  const rate = cofinancingRate(scenario.monthlyIncome);
  const params = [
    `${scenario.gender === "f" ? "женщина" : "мужчина"}, ${scenario.age} лет`,
    `доход ${rub(scenario.monthlyIncome)} в месяц`,
    `взнос ${rub(scenario.annualContribution)} в год, ${scenario.contributionYears} ${yearsWord(scenario.contributionYears)}`,
    `держим ${scenario.holdingYears} ${yearsWord(scenario.holdingYears)}`,
    `доходность ${scenario.returnPct}%`,
    `инфляция ${scenario.inflationPct}%`,
  ].join(" · ");
  for (const line of wrap(regular, params, 9, width)) {
    draw(line, { size: 9, color: MUTED, gap: 2 });
  }
  ctx.y -= 10;

  draw("На счёте к выплатам", { size: 9, color: MUTED, gap: 4 });
  draw(rub(result.capital), { size: 26, font: bold, gap: 4 });
  draw(`На руки в сегодняшних ценах — ${compactRub(result.netReal)}`, {
    size: 10,
    color: MUTED,
    gap: 16,
  });

  const stats: [string, string][] = [
    ["Господдержка", rub(result.cofinancing)],
    ["Вычет за срок", rub(result.refunds)],
    ["Налог при выплатах", rub(result.exitTax)],
    ["Выплата", scenario.payoutType === "lump" ? rub(result.payoutMonthly) : `${rub(Math.round(result.payoutMonthly))} в месяц`],
  ];
  for (const [label, value] of stats) {
    draw(`${label}: ${value}`, { size: 11, font: semibold, gap: 7 });
  }

  const notes = [
    `коэффициент софинансирования ${rate === 1 ? "1:1" : rate === 0.5 ? "1:2" : "1:4"}`,
    `вариант выплаты — ${PAYOUT_LABELS[scenario.payoutType]}`,
    `право на выплаты — ${result.payoutAge} лет или 15 лет договора`,
  ].join(" · ");
  for (const line of wrap(regular, notes, 9, width)) {
    draw(line, { size: 9, color: MUTED, gap: 2 });
  }
  ctx.y -= 12;

  // таблица по годам
  draw("Расчёт по годам", { size: 13, font: bold, gap: 10 });

  const columns = [
    { title: "Год", width: 44, align: "left" as const },
    { title: "Взнос", width: 86, align: "right" as const },
    { title: "Господдержка", width: 100, align: "right" as const },
    { title: "Вычет", width: 80, align: "right" as const },
    { title: "Доход", width: 90, align: "right" as const },
    { title: "Капитал", width: 110, align: "right" as const },
  ];

  const drawRow = (values: string[], options: { header?: boolean; total?: boolean } = {}) => {
    const font = options.header || options.total ? semibold : regular;
    const size = 9;
    if (ctx.y < MARGIN + 24) newPage(ctx);
    let x = MARGIN;
    for (let index = 0; index < columns.length; index += 1) {
      const column = columns[index];
      const value = values[index];
      const textWidth = font.widthOfTextAtSize(value, size);
      const offset = column.align === "right" ? column.width - textWidth : 0;
      ctx.page.drawText(value, {
        x: x + offset,
        y: ctx.y - size,
        size,
        font,
        color: rgbOf(options.header ? MUTED : INK),
      });
      x += column.width;
    }
    ctx.y -= size + 6;
    if (options.header) {
      ctx.page.drawLine({
        start: { x: MARGIN, y: ctx.y + 3 },
        end: { x: A4.width - MARGIN, y: ctx.y + 3 },
        thickness: 0.7,
        color: rgbOf(LIGHT),
      });
      ctx.y -= 4;
    }
  };

  drawRow(columns.map((column) => column.title), { header: true });
  for (const row of result.rows) {
    drawRow([
      String(row.year),
      rub(row.contribution),
      row.cofinancing > 0 ? rub(row.cofinancing) : "—",
      row.refund > 0 ? rub(row.refund) : "—",
      rub(row.growth),
      rub(row.capital),
    ]);
  }
  drawRow(
    [
      "Итого",
      rub(result.contributions),
      rub(result.cofinancing),
      rub(result.refunds),
      rub(result.profit - result.cofinancing),
      rub(result.capital),
    ],
    { total: true },
  );

  // сравнение с ИИС-3 на тех же взносах
  ctx.y -= 16;
  draw("Сравнение с ИИС-3", { size: 13, font: bold, gap: 8 });
  const contributions = Array.from({ length: scenario.holdingYears }, (_, index) =>
    index < scenario.contributionYears ? scenario.annualContribution : 0,
  );
  const { simulate } = await import("./calc");
  const iis = simulate("iis3", {
    annualContribution: scenario.annualContribution,
    contributionMode: "custom",
    contributions,
    years: scenario.holdingYears,
    returnPct: scenario.returnPct,
    inflationPct: scenario.inflationPct,
    officialIncome: scenario.monthlyIncome * 12,
    reinvestRefunds: scenario.reinvestRefunds,
    openDate: "2026-01-01",
    periodsPerYear: 1,
    manualRate: null,
  });
  draw(`ПДС: ${rub(result.net)} — деньги доступны через 15 лет или в ${result.payoutAge} лет`, {
    size: 10,
    gap: 5,
  });
  draw(`ИИС-3: ${rub(iis.net)} — счёт можно закрыть через ${iis.minHolding} ${yearsWord(iis.minHolding)}`, {
    size: 10,
    gap: 5,
  });
  draw(
    result.net >= iis.net
      ? `Разница ${rub(result.net - iis.net)} в пользу ПДС`
      : `Разница ${rub(iis.net - result.net)} в пользу ИИС-3`,
    { size: 10, color: MUTED, gap: 14 },
  );

  // гарантии и условия
  draw("Что учесть", { size: 13, font: bold, gap: 8 });
  const facts = [
    `софинансирование — до ${rub(PDS_RULES.cofinancingMax)} в год, десять лет, при взносах от ${rub(PDS_RULES.cofinancingMinContribution)} в год`,
    `вычет — с личных взносов до 400 000 ₽ в год, лимит общий с ИИС-3 и НПО`,
    `доход при выплатах освобождён от НДФЛ в пределах 30 млн ₽ при выплатах не раньше 10 лет`,
    `гарантия АСВ — 2,8 млн ₽, плюс софинансирование и переведённые накопления`,
    `при досрочном расторжении фонд удержит НДФЛ с дохода и с взносов, по которым получали вычет`,
  ];
  for (const fact of facts) {
    for (const line of wrap(regular, `— ${fact}`, 9, width)) {
      draw(line, { size: 9, color: MUTED, gap: 3 });
    }
  }

  ctx.y -= 10;
  for (const line of wrap(
    regular,
    "Правила 2026 года. Расчёт не учитывает комиссии фонда и индивидуальные условия договора. Не инвестиционная рекомендация",
    8,
    width,
  )) {
    draw(line, { size: 8, color: MUTED, gap: 4 });
  }

  const bytes = await doc.save({ useObjectStreams: false });
  return new Blob([bytes as unknown as BlobPart], { type: "application/pdf" });
}

export function downloadPdsPdf(scenario: PdsScenario) {
  buildPdsPdf(scenario).then((blob) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `triis-pds-${new Date().toISOString().slice(0, 10)}.pdf`;
    link.click();
    URL.revokeObjectURL(url);
  });
}
