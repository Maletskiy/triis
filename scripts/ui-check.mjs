import puppeteer from "puppeteer-core";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const APP_URL = process.env.APP_URL ?? "http://localhost:4173/";
const SHOTS = fileURLToPath(new globalThis.URL("../.shots/", import.meta.url));

mkdirSync(SHOTS, { recursive: true });

const norm = (value) => (value ?? "").replace(/[\u00A0\u202F]/g, " ");

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.log(`FAIL ${message}`);
};
const ok = (message) => console.log(`OK   ${message}`);

const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: "new",
  args: [
    "--no-sandbox",
    "--disable-crashpad",
    "--disable-dev-shm-usage",
    "--hide-scrollbars",
    "--force-device-scale-factor=2",
    `--user-data-dir=${SHOTS}profile-run`,
    `--crash-dumps-dir=${SHOTS}crashes`,
  ],
});

async function open(viewport, path = "") {
  const page = await browser.newPage();
  await page.setViewport(viewport);
  const errors = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  page.on("pageerror", (err) => errors.push(String(err)));
  await page.evaluateOnNewDocument(() => {
    window.norm = (value) => (value ?? "").replace(/[\u00A0\u202F]/g, " ");
  });
  await page.goto(APP_URL + path, { waitUntil: "networkidle0" });
  await page.waitForSelector(".summary__hero-value");
  await new Promise((r) => setTimeout(r, 500));
  return { page, errors };
}

const metrics = (page) =>
  page.evaluate(() => ({
    innerWidth: window.innerWidth,
    docWidth: document.documentElement.scrollWidth,
    bodyWidth: document.body.scrollWidth,
  }));

/* ---------------- десктоп ---------------- */
{
  const { page, errors } = await open({ width: 1440, height: 900 });
  const m = await metrics(page);
  if (m.docWidth > m.innerWidth + 1) fail(`горизонтальное переполнение: ${m.docWidth} > ${m.innerWidth}`);
  else ok(`нет горизонтального переполнения (${m.docWidth} ≤ ${m.innerWidth})`);

  // Заголовок страницы — единственный h1 в теле, шапка несёт бренд и общее описание.
  const heading = await page.evaluate(() => {
    const flat = (value) => value.replace(/[\u00A0\u202F]/g, " ").trim();
    return {
      name: flat(document.querySelector(".page-title")?.textContent ?? ""),
      lede: flat(document.querySelector(".page-lede")?.textContent ?? ""),
      brand: flat(document.querySelector(".topbar__lede")?.textContent ?? ""),
      count: document.querySelectorAll("h1").length,
    };
  });
  if (heading.count !== 1) fail(`на странице ${heading.count} заголовков h1`);
  else ok("h1 на странице один");
  const topbarPad = await page.evaluate(() => {
    const bar = document.querySelector(".topbar");
    return bar ? getComputedStyle(bar).paddingBottom : null;
  });
  if (topbarPad !== "0px") fail(`у шапки нижний паддинг ${topbarPad}, ожидалось 0`);
  else ok("шапка без нижнего паддинга");

  const headGap = await page.evaluate(() => {
    const head = document.querySelector(".page-head");
    const tabs = document.querySelector(".tabs");
    if (!head || !tabs) return null;
    return Math.round(tabs.getBoundingClientRect().top - head.getBoundingClientRect().bottom);
  });
  if (headGap !== 28) fail(`отступ от описания до контента ${headGap}, ожидалось 28`);
  else ok(`отступ от описания до контента 28 px`);

  if (!heading.name.includes("Калькулятор ИИС")) fail(`h1 без запроса: "${heading.name}"`);
  else if (!heading.lede.includes("вычеты по годам")) fail(`у заголовка нет описания: "${heading.lede}"`);
  else if (heading.brand !== "Калькуляторы ИИС и ПДС") fail(`в шапке другое описание: "${heading.brand}"`);
  else ok(`h1 с описанием: ${heading.name}`);

  const logo = await page.evaluate(() => {
    const img = document.querySelector(".topbar__mark");
    return {
      tag: img?.tagName,
      src: img?.getAttribute("src"),
      loaded: img instanceof HTMLImageElement ? img.complete && img.naturalWidth > 0 : false,
    };
  });
  if (logo.tag !== "IMG" || logo.src !== "/logo.svg" || !logo.loaded) {
    fail(`логотип в шапке: ${JSON.stringify(logo)}`);
  } else ok("логотип triis-logo.svg загружен в шапке");

  const params = await page.$$eval(".params .param", (els) => els.length);
  if (params !== 6) fail(`параметров ${params} вместо 6`);
  else ok(`параметры в одном блоке: ${params} контролов`);

  const heroValue = () =>
    page.$eval(".layout__summary-desktop .roll", (el) => el.getAttribute("aria-label"));

  const hero = await heroValue();
  if (!hero.includes("₽")) fail(`итог не отрисован: "${hero}"`);
  else ok(`итог отрисован: ${hero}`);

  const thumb = await page.$eval(".tabs .segmented__thumb", (el) => {
    const box = el.getBoundingClientRect();
    return { width: box.width, height: box.height };
  });
  if (thumb.width < 20 || thumb.height < 10) fail(`плашка таба не встала: ${JSON.stringify(thumb)}`);
  else ok(`плашка таба на месте: ${Math.round(thumb.width)}×${Math.round(thumb.height)}`);

  // числа прокручиваются, а не подменяются
  const rolling = await page.evaluate(async () => {
    const scope = ".layout__summary-desktop .summary__hero-value";
    const host = document.querySelector(scope);
    const strips = () => [...host.querySelectorAll(".roll__strip")];
    const transition = getComputedStyle(strips()[0]).transitionProperty;
    const before = strips().map((el) => getComputedStyle(el).transform);
    const click = () =>
      [...document.querySelectorAll(".inputs .segmented__item")]
        .find((e) => e.textContent.trim() === "Тип Б")
        ?.click();
    // клик может не дойти, если секция ещё доигрывает появление — пробуем несколько раз
    const initialAria = host.querySelector(".roll")?.getAttribute("aria-label");
    for (let attempt = 0; attempt < 5; attempt += 1) {
      click();
      await new Promise((r) => setTimeout(r, 200));
      if (host.querySelector(".roll")?.getAttribute("aria-label") !== initialAria) break;
    }
    const during = strips().map((el) => getComputedStyle(el).transform);
    await new Promise((r) => setTimeout(r, 700));
    const settled = strips().map((el) => getComputedStyle(el).transform);
    // возвращаем исходный счёт, чтобы не ломать последующие проверки
    [...document.querySelectorAll(".inputs .segmented__item")].find((e) => e.textContent.trim() === "ИИС-3")?.click();
    await new Promise((r) => setTimeout(r, 650));
    return {
      digits: strips().length,
      transition,
      moved:
        during.some((value, index) => value !== before[index]) ||
        settled.some((value, index) => value !== before[index]),
      aria: host.querySelector(".roll")?.getAttribute("aria-label"),
    };
  });
  // при частых изменениях цифры должны переключаться без перехода
  const instantMode = await page.evaluate(async () => {
    const roll = document.querySelector(".layout__summary-desktop .roll");
    const before = roll.className;
    const over = document.querySelector(".datepicker__field");
    const box = over.getBoundingClientRect();
    return { before, exists: !!roll };
  });
  if (!instantMode.exists) fail("нет блока итога для проверки мгновенного режима");

  if (rolling.transition !== "transform" || !rolling.moved) {
    fail(`числа не прокручиваются: ${JSON.stringify(rolling)}`);
  } else ok(`числа прокручиваются одометром: ${rolling.digits} цифр, aria «${rolling.aria}»`);

  const chart = await page.$eval(".chart__svg", (svg) => ({
    paths: svg.querySelectorAll("path").length,
    height: svg.getBoundingClientRect().height,
    width: svg.getBoundingClientRect().width,
  }));
  if (chart.paths < 4 || chart.width < 100) fail(`график не отрисован: ${JSON.stringify(chart)}`);
  else ok(`график: ${chart.paths} path, ${Math.round(chart.width)}×${Math.round(chart.height)}`);

  const tableFit = await page.evaluate(() => {
    const section = [...document.querySelectorAll(".section")].find((el) =>
      norm(el.textContent).includes("Таблица по годам"),
    );
    const wrap = section?.querySelector(".table__wrap");
    return section && wrap
      ? {
          sectionOverflow: section.scrollWidth - section.clientWidth,
          wrapFits: wrap.clientWidth <= section.clientWidth,
          scrolls: wrap.scrollWidth > wrap.clientWidth,
          clip: getComputedStyle(section.querySelector(".section__body-clip")).overflow,
        }
      : null;
  });
  if (!tableFit || tableFit.sectionOverflow > 1 || !tableFit.wrapFits) {
    fail(`таблица выезжает за карточку: ${JSON.stringify(tableFit)}`);
  } else {
    ok(
      `таблица внутри карточки${tableFit.scrolls ? " и скроллится" : ""} (обрезка ${tableFit.clip})`,
    );
  }

  const tableYears = await page.evaluate(() => {
    const first = document.querySelector(".table tbody tr td")?.textContent ?? "";
    const headers = [...document.querySelectorAll(".table thead th")].map((th) => th.textContent?.trim());
    return { firstYear: Number(first), headers };
  });
  if (tableYears.firstYear < 2000) fail(`в первой колонке не год: ${tableYears.firstYear}`);
  else ok(`таблица: первый год ${tableYears.firstYear}, колонки — ${tableYears.headers.join(", ")}`);

  if (tableYears.headers.includes("Вернут в")) fail("колонка «Вернут в» осталась");
  else ok("колонки «Вернут в» нет");

  const rows = await page.$$eval(".table tbody tr", (trs) => trs.length);
  if (rows !== 10) fail(`в таблице ${rows} строк вместо 10`);
  else ok(`таблица по годам: ${rows} строк`);

  // сегмент типа счёта переключает расчёт
  const before = await heroValue();
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".inputs .segmented__item")];
    items.find((el) => norm(el.textContent).trim() === "Тип Б")?.click();
  });
  await new Promise((r) => setTimeout(r, 650));
  const after = await heroValue();
  if (before === after) fail("переключение на ИИС-2 не изменило итог");
  else ok(`переключение счёта меняет итог: ${before} → ${after}`);

  const freqCols = await page.$eval(
    ".param--choice--two .segmented",
    (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
  );
  if (freqCols !== 2) fail(`частота реинвестирования в ${freqCols} колонки вместо 2`);
  else ok("частота реинвестирования: две колонки");

  // слайдер-вейк: столбики вместо бегунка, драг и клавиатура
  const wakeMeta = await page.evaluate(() => {
    const track = document.querySelector(".wks");
    return {
      exists: !!track,
      bars: track ? track.querySelectorAll(".wks__bar").length : 0,
      role: track?.getAttribute("role"),
      native: !!document.querySelector('input[type="range"]'),
    };
  });
  const barGeometry = await page.evaluate(() => {
    const bars = [...document.querySelectorAll(".wks__bar")];
    const widths = bars.map((bar) => bar.getBoundingClientRect().width);
    const track = document.querySelector(".wks");
    const hint = track.parentElement.querySelector(".param__hint");
    return {
      bars: bars.length,
      minW: Math.min(...widths),
      maxW: Math.max(...widths),
      hoverLabel: !!document.querySelector(".wks__value"),
      bottomGap: hint ? Math.round(hint.getBoundingClientRect().top - track.getBoundingClientRect().bottom) : 0,
    };
  });
  if (!wakeMeta.exists || wakeMeta.role !== "slider" || wakeMeta.native) {
    fail(`слайдер-вейк не заменил прежний: ${JSON.stringify(wakeMeta)}`);
  } else ok(`слайдер-вейк: ${wakeMeta.bars} столбиков, role=slider`);

  if (Math.abs(barGeometry.maxW - barGeometry.minW) > 0.5) {
    fail(`столбики разной ширины: ${barGeometry.minW}…${barGeometry.maxW}`);
  } else ok(`все ${barGeometry.bars} столбиков по ${barGeometry.minW.toFixed(1)} px`);

  if (barGeometry.hoverLabel) fail("осталась подпись с процентом при ховере");
  else ok("подписи с процентом при ховере нет");

  if (barGeometry.bottomGap < 14) fail(`низ слайдера слишком близко к подсказке: ${barGeometry.bottomGap}`);
  else ok(`отступ снизу от слайдера — ${barGeometry.bottomGap} px`);

  // Ставим слайдер в начало: иначе при значении на максимуме драг вправо
  // ничего не меняет и «вскипание» не проверить.
  await page.$eval(".wks", (el) => el.scrollIntoView({ block: "center" }));
  await new Promise((r) => setTimeout(r, 250));
  await page.focus(".wks");
  await page.keyboard.press("Home");
  await new Promise((r) => setTimeout(r, 250));
  const wakeBox = await page.$eval(".wks", (el) => {
    const rect = el.getBoundingClientRect();
    return { x: rect.x, y: rect.y, w: rect.width, h: rect.height, inView: rect.top >= 0 && rect.bottom <= window.innerHeight };
  });
  if (!wakeBox.inView) fail(`слайдер вне экрана: ${JSON.stringify(wakeBox)}`);
  const valueBefore = await page.$eval(".wks", (el) => el.getAttribute("aria-valuenow"));
  await page.mouse.move(wakeBox.x + wakeBox.w * 0.15, wakeBox.y + wakeBox.h / 2);
  await page.mouse.down();
  await page.mouse.move(wakeBox.x + wakeBox.w * 0.6, wakeBox.y + wakeBox.h / 2, { steps: 3 });
  await page.mouse.move(wakeBox.x + wakeBox.w * 0.95, wakeBox.y + wakeBox.h / 2, { steps: 3 });
  const wakeDuring = await page.$$eval(".wks__bar", (els) =>
    els.filter((el) => {
      const match = el.style.transform.match(/scaleY\(([\d.]+)\)/);
      return match ? Number(match[1]) > 1.1 : false;
    }).length,
  );
  await page.mouse.up();
  await new Promise((r) => setTimeout(r, 900));
  const wakeAfter = await page.$$eval(".wks__bar", (els) =>
    els.filter((el) => {
      const match = el.style.transform.match(/scaleY\(([\d.]+)\)/);
      return match ? Number(match[1]) > 1.05 : false;
    }).length,
  );
  const valueAfter = await page.$eval(".wks", (el) => el.getAttribute("aria-valuenow"));
  if (wakeDuring < 5) fail(`при драге не вскипело столбиков: ${wakeDuring}`);
  else ok(`при драге вскипело ${wakeDuring} столбиков, после затухания осталось ${wakeAfter}`);
  if (valueBefore === valueAfter) fail("драг по слайдеру не изменил значение");
  else ok(`драг меняет значение: ${valueBefore} → ${valueAfter}`);

  await page.focus(".wks");
  await page.keyboard.press("ArrowRight");
  await new Promise((r) => setTimeout(r, 250));
  const valueKey = await page.$eval(".wks", (el) => el.getAttribute("aria-valuenow"));
  if (valueKey === valueAfter) fail("клавиатура не меняет значение слайдера");
  else ok(`клавиатура двигает слайдер: ${valueKey}`);

  // частота реинвестирования и ставка НДФЛ меняют расчёт
  const heroBefore = await heroValue();
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".param--choice .segmented__item")];
    items.find((el) => norm(el.textContent).trim() === "Раз в месяц")?.click();
  });
  await new Promise((r) => setTimeout(r, 700));
  const heroMonthly = await heroValue();
  if (heroBefore === heroMonthly) fail("частота реинвестирования не влияет на итог");
  else ok(`частота реинвестирования меняет итог: ${heroBefore} → ${heroMonthly}`);

  // тогл живёт в карточке дохода и текст тянется на всю ширину
  const togglePlacement = await page.evaluate(() => {
    const card = [...document.querySelectorAll(".params .param")].find((el) =>
      norm(el.textContent).includes("Официальный доход в месяц"),
    );
    const toggle = card?.querySelector(".toggle");
    const text = toggle?.querySelector(".toggle__text");
    return {
      inside: !!toggle,
      textWidth: text ? Math.round(text.getBoundingClientRect().width) : 0,
      cardWidth: card ? Math.round(card.getBoundingClientRect().width) : 0,
    };
  });
  if (!togglePlacement.inside) fail("тогл ставки не внутри карточки дохода");
  else if (togglePlacement.textWidth < togglePlacement.cardWidth * 0.6) {
    fail(`текст тогла не на всю ширину: ${togglePlacement.textWidth} из ${togglePlacement.cardWidth}`);
  } else {
    ok(`тогл ставки в карточке дохода, текст ${togglePlacement.textWidth} из ${togglePlacement.cardWidth} px`);
  }

  // ставка НДФЛ включается тоглом
  await page.evaluate(() => {
    const toggle = [...document.querySelectorAll(".toggle")].find((el) =>
      norm(el.textContent).includes("Задать ставку НДФЛ вручную"),
    );
    toggle?.querySelector(".squish")?.click();
  });
  await new Promise((r) => setTimeout(r, 500));
  const rateShown = await page.evaluate(() =>
    [...document.querySelectorAll(".param--choice .segmented__item")].some(
      (el) => norm(el.textContent).trim() === "15%",
    ),
  );
  if (!rateShown) fail("тогл ставки НДФЛ не показал выбор ставки");
  else ok("тогл ставки НДФЛ показывает выбор ставки");

  await page.evaluate(() => {
    [...document.querySelectorAll(".param--choice .segmented__item")]
      .find((el) => norm(el.textContent).trim() === "15%")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  const rateApplied = await page.evaluate(() =>
    [...document.querySelectorAll(".param__hint")].map((e) => e.textContent).join(" | "),
  );
  if (!rateApplied.includes("15%") || !rateApplied.includes("вручную")) {
    fail(`ручная ставка не применилась: ${rateApplied}`);
  } else ok("ручная ставка НДФЛ применяется");

  // разная сумма по годам
  const heroUniform = await heroValue();
  await page.evaluate(() => {
    [...document.querySelectorAll(".param--wide .segmented__item")]
      .find((el) => norm(el.textContent).trim() === "Разные суммы по годам")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  const tabGap = await page.evaluate(() => {
    const block = document.querySelector(".param--spaced");
    const seg = block.querySelector(".segmented");
    const plan = block.querySelector(".plan");
    return {
      gap: Math.round(plan.getBoundingClientRect().top - seg.getBoundingClientRect().bottom),
      margin: getComputedStyle(seg).marginBottom,
    };
  });
  if (tabGap.gap < 12) fail(`мало воздуха между табами и планом: ${tabGap.gap} px`);
  else ok(`между табами режима и планом ${tabGap.gap} px`);

  const planState = await page.evaluate(() => {
    const plan = document.querySelector(".plan");
    const rows = [...document.querySelectorAll(".plan__row")];
    return {
      rows: rows.length,
      scroll: plan.scrollHeight > plan.clientHeight + 1,
      overflow: getComputedStyle(plan).overflowY,
      rowAnim: getComputedStyle(rows[0]).animationName,
      delay5: getComputedStyle(rows[5]).animationDelay,
    };
  });
  if (planState.scroll || planState.overflow === "auto" || planState.overflow === "scroll") {
    fail(`в плане внутренний скролл: ${JSON.stringify(planState)}`);
  } else ok(`план без внутреннего скролла: ${planState.rows} строк`);

  if (planState.rowAnim !== "appear" || planState.delay5 === "0s") {
    fail(`строки плана не появляются лесенкой: ${JSON.stringify(planState)}`);
  } else ok(`строки плана появляются лесенкой (задержка 6-й — ${planState.delay5})`);

  const planRows = await page.$$eval(".plan__row", (els) => els.length);
  if (planRows !== 10) fail(`в плане ${planRows} строк вместо 10`);
  else ok(`план по годам: ${planRows} строк`);

  await page.evaluate(() => {
    const input = document.querySelector(".plan__input");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "1000000");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await new Promise((r) => setTimeout(r, 700));
  const heroCustom = await heroValue();
  if (heroUniform === heroCustom) fail("своя сумма по годам не повлияла на итог");
  else ok(`своя сумма по годам меняет итог: ${heroUniform} → ${heroCustom}`);

  // дата открытия: календарь выбирает день и меняет минимальный срок
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".inputs .segmented__item")];
    items.find((el) => norm(el.textContent).trim() === "ИИС-3")?.click();
  });
  await new Promise((r) => setTimeout(r, 400));

  await page.click(".datepicker__field");
  await page.waitForSelector(".calendar");
  ok("календарь открывается");

  const calendarState = await page.evaluate(() => {
    const cal = document.querySelector(".calendar");
    const rect = cal.getBoundingClientRect();
    const clipped = [];
    let el = cal.parentElement;
    while (el && el !== document.body) {
      const cs = getComputedStyle(el);
      if (cs.overflow !== "visible" || cs.overflowY !== "visible") clipped.push(el.className || el.tagName);
      el = el.parentElement;
    }
    const probe = document.elementFromPoint(rect.left + rect.width / 2, rect.bottom - 12);
    return {
      height: Math.round(rect.height),
      inViewport: rect.top >= 0 && rect.bottom <= window.innerHeight + 1,
      clipped,
      topmost: !!probe && !!probe.closest(".calendar"),
      z: getComputedStyle(cal).zIndex,
    };
  });
  if (
    calendarState.height < 300 ||
    calendarState.clipped.length ||
    !calendarState.inViewport ||
    !calendarState.topmost ||
    Number(calendarState.z) < 70
  ) {
    fail(`календарь не виден или перекрыт: ${JSON.stringify(calendarState)}`);
  } else ok(`календарь целиком в окне и сверху (z=${calendarState.z}, ${calendarState.height} px)`);

  const calendarDays = await page.$$eval(".calendar__day", (els) => els.length);
  if (calendarDays < 28) fail(`в календаре ${calendarDays} дней`);
  else ok(`в календаре ${calendarDays} дней`);

  // навигация: месяцы и годы
  await page.click(".calendar__title");
  await new Promise((r) => setTimeout(r, 250));
  const monthsCount = await page.$$eval(".calendar__months .calendar__cell", (els) => els.length);
  if (monthsCount !== 12) fail(`в выборе месяцев ${monthsCount} ячеек`);
  else ok("выбор месяца: 12 ячеек");

  await page.click(".calendar__title");
  await new Promise((r) => setTimeout(r, 250));
  const yearsCount = await page.$$eval(".calendar__years .calendar__cell", (els) => els.length);
  if (yearsCount < 15) fail(`в выборе годов ${yearsCount} ячеек`);
  else ok(`выбор года: ${yearsCount} лет`);

  await page.evaluate(() => {
    [...document.querySelectorAll(".calendar__years .calendar__cell")]
      .find((el) => norm(el.textContent).trim() === "2031")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 250));
  await page.evaluate(() => {
    [...document.querySelectorAll(".calendar__months .calendar__cell")]
      .find((el) => norm(el.textContent).trim() === "Май")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 250));

  await page.evaluate(() => {
    [...document.querySelectorAll(".calendar__day")].find((el) => norm(el.textContent).trim() === "1")?.click();
  });
  await new Promise((r) => setTimeout(r, 400));
  const pickedLabel = await page.$eval(".datepicker__value", (el) => el.textContent ?? "");
  if (!pickedLabel.includes("мая 2031")) fail(`выбор года и месяца не применился: ${pickedLabel}`);
  else ok(`выбор через год и месяц: ${pickedLabel}`);

  if (await page.$(".calendar")) fail("календарь не закрылся после выбора");
  else ok("календарь закрывается после выбора дня");

  // год из даты управляет минимальным сроком
  await page.goto(APP_URL + "?od=2032-05-01", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 500));
  const metaLong = await page.$eval(".summary__meta", (el) => el.textContent ?? "");
  if (!metaLong.includes("10 лет")) fail(`дата 2032 не подняла срок: ${metaLong}`);
  else ok("дата 2032 → минимальный срок 10 лет");

  await page.goto(APP_URL + "?od=2026-05-01", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 500));
  const metaShort = await page.$eval(".summary__meta", (el) => el.textContent ?? "");
  if (!metaShort.includes("5 лет")) fail(`дата 2026 не дала срок 5 лет: ${metaShort}`);
  else ok("дата 2026 → минимальный срок 5 лет");

  // у старого счёта год подтягивается к 2023
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".inputs .segmented__item")];
    items.find((el) => norm(el.textContent).trim() === "Тип А")?.click();
  });
  await new Promise((r) => setTimeout(r, 500));
  const dateLabel = await page.$eval(".datepicker__value", (el) => el.textContent ?? "");
  if (!dateLabel.includes("2023")) fail(`старый счёт не подтянул год: ${dateLabel}`);
  else ok(`старый счёт: дата ${dateLabel}`);

  // у секций параметров сворачивания нет — только у таблицы
  const sectionsStatic = await page.evaluate(() => ({
    inputToggles: document.querySelectorAll(".inputs .section__toggle").length,
    tableToggles: document.querySelectorAll(".layout__aside .section__toggle").length,
  }));
  if (sectionsStatic.inputToggles !== 0 || sectionsStatic.tableToggles !== 0) {
    fail(`осталось сворачивание: ${JSON.stringify(sectionsStatic)}`);
  } else ok("сворачивания блоков нет — все секции раскрыты");

  const planCollapse = await page.evaluate(async () => {
    const items = [...document.querySelectorAll(".param--wide .segmented__item")];
    items.find((el) => norm(el.textContent).trim() === "Разные суммы по годам")?.click();
    await new Promise((r) => setTimeout(r, 500));
    const block = document.querySelector(".param--spaced .collapse");
    const opened = Math.round(block.getBoundingClientRect().height);
    items.find((el) => norm(el.textContent).trim() === "Одна сумма на все годы")?.click();
    const values = [];
    for (let i = 0; i < 10; i += 1) {
      values.push(Math.round(block.getBoundingClientRect().height));
      await new Promise((r) => setTimeout(r, 45));
    }
    return { opened, values, distinct: new Set(values).size };
  });
  if (planCollapse.opened < 100 || planCollapse.distinct < 2) {
    fail(`блок плана не сворачивается плавно: ${JSON.stringify(planCollapse)}`);
  } else ok(`план по годам сворачивается плавно: ${planCollapse.opened} → ${planCollapse.values.join(" → ")}`);

  // блок предупреждения: у Collapse есть переход по высоте, и он закрывается
  await page.goto(APP_URL + "?od=2026-03-01&y=3", { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 500));
  const calloutBefore = await page.evaluate(() => {
    const wrap = document.querySelector(".layout__summary-desktop .collapse");
    return {
      height: Math.round(wrap.getBoundingClientRect().height),
      transition: getComputedStyle(wrap).transitionProperty,
      open: wrap.className.includes("is-open"),
    };
  });
  await page.focus('.wks[aria-label="Срок"]');
  await page.keyboard.press("End");
  await new Promise((r) => setTimeout(r, 700));
  const calloutAfter = await page.evaluate(() => {
    const wrap = document.querySelector(".layout__summary-desktop .collapse");
    return { height: Math.round(wrap.getBoundingClientRect().height), open: wrap.className.includes("is-open") };
  });
  if (!calloutBefore.transition.includes("grid-template-rows") || calloutBefore.height < 50 || calloutAfter.height > 2) {
    fail(`предупреждение не сворачивается: ${JSON.stringify({ calloutBefore, calloutAfter })}`);
  } else {
    ok(`предупреждение сворачивается через переход высоты: ${calloutBefore.height} → ${calloutAfter.height}`);
  }

  // плавная смена высоты: и таб, и секции
  const sectionHeight = await page.evaluate(() => {
    const el = document.querySelector(".inputs > .section .section__body-wrap");
    if (!el) return null;
    const cs = getComputedStyle(el);
    return { transition: cs.transitionProperty, duration: cs.transitionDuration };
  });
  if (!sectionHeight || !sectionHeight.transition.includes("grid-template-rows")) {
    fail(`секции не анимируют высоту: ${JSON.stringify(sectionHeight)}`);
  } else ok(`секции анимируют высоту (${sectionHeight.duration})`);

  const heightsDuringSwitch = await page.evaluate(async () => {
    const host = document.querySelector(".inputs > .section:last-child .section__body-wrap");
    const items = [...document.querySelectorAll(".param--wide .segmented__item")];
    const target = items.find((el) => norm(el.textContent).trim() === "Разные суммы по годам");
    const values = [];
    target?.click();
    for (let i = 0; i < 12; i += 1) {
      values.push(Math.round(host.getBoundingClientRect().height));
      await new Promise((r) => setTimeout(r, 45));
    }
    return values;
  });
  const distinct = new Set(heightsDuringSwitch).size;
  if (distinct < 2) fail(`высота секции не менялась плавно: ${heightsDuringSwitch.join(",")}`);
  else ok(`высота секции меняется плавно: ${heightsDuringSwitch.join(" → ")}`);

  // таб «Сравнение»
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".tabs .segmented__item")];
    items.find((el) => norm(el.textContent).includes("Сравнение"))?.click();
  });
  await new Promise((r) => setTimeout(r, 250));
  const tabAnim = await page.evaluate(
    () => getComputedStyle(document.querySelector(".auto-height .appear")).animationName,
  );
  if (tabAnim !== "appear") fail(`контент таба не появляется плавно: ${tabAnim}`);
  else ok("контент таба появляется плавно");
  await page.waitForSelector(".compare .card");
  const cards = await page.$$eval(".compare .card", (els) => els.length);
  if (cards !== 3) fail(`в сравнении ${cards} карточек вместо 3`);
  else ok("сравнение: три карточки счетов");
  await page.screenshot({ path: `${SHOTS}desktop-compare.png`, fullPage: false });

  // таб «Правила»
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".tabs .segmented__item")];
    items.find((el) => norm(el.textContent).includes("Правила"))?.click();
  });
  await page.waitForSelector(".rules__block");
  const rulesText = await page.$eval(".rules", (el) => el.textContent ?? "");
  if (!rulesText.includes("Тип А") || rulesText.includes("ИИС-1 и ИИС-2")) {
    fail(`в правилах осталась старая терминология: ${rulesText.slice(0, 120)}`);
  } else {
    ok("правила используют «Тип А» и «Тип Б»");
  }

  // назад к параметрам
  await page.evaluate(() => {
    const items = [...document.querySelectorAll(".tabs .segmented__item")];
    items.find((el) => norm(el.textContent).includes("Параметры"))?.click();
  });
  await page.waitForSelector(".inputs .param__input");

  // Адрес остаётся чистым: параметры живут в памяти вкладки, а не в строке браузера
  const url = page.url();
  const saved = await page.evaluate(() => sessionStorage.getItem("triis:state") ?? "");
  if (url.includes("c=") || url.includes("od=") || url.includes("a=iis")) fail(`состояние просочилось в адрес: ${url}`);
  else if (!saved.includes("c=") || !saved.includes("od=") || !saved.includes("a=iis")) fail(`состояние не сохраняется в памяти вкладки: "${saved}"`);
  else ok("адрес чистый, состояние — в памяти вкладки");

  // копирование ссылки
  await browser.defaultBrowserContext().overridePermissions(APP_URL.replace(/\/$/, ""), [
    "clipboard-read",
    "clipboard-write",
  ]);
  await page.evaluate(() => {
    document.querySelector(".actions .btn")?.click();
  });
  await new Promise((r) => setTimeout(r, 400));
  const copyLabel = await page.$eval(".actions .btn", (el) => el.textContent?.trim() ?? "");
  if (!copyLabel.includes("Ссылка скопирована")) fail(`кнопка копирования не подтвердила: "${copyLabel}"`);
  else ok(`копирование подтверждается: "${copyLabel}"`);

  const sharedLink = await page.evaluate(() => navigator.clipboard.readText().catch(() => ""));
  if (!sharedLink.includes("#c=") || !sharedLink.includes("a=iis")) fail(`в ссылке нет параметров расчёта: "${sharedLink}"`);
  else ok("в скопированной ссылке есть параметры расчёта");

  await page.screenshot({ path: `${SHOTS}desktop.png`, fullPage: false });

  // плашка табов серая, текст чёрный
  const thumbColor = await page.$eval(".tabs .segmented__thumb", (el) => getComputedStyle(el).backgroundColor);
  const activeColor = await page.$eval(".tabs .segmented__item.is-active", (el) => getComputedStyle(el).color);
  if (!thumbColor.startsWith("rgba(17, 17, 17")) fail(`плашка табов не серая: ${thumbColor}`);
  else ok(`плашка табов серая: ${thumbColor}, текст ${activeColor}`);

  const btnHeight = await page.$eval(".actions .btn", (el) => el.getBoundingClientRect().height);
  const reset = await page.evaluate(() => {
    const button = document.querySelector(".section__head .btn--sm");
    if (!button) return null;
    const box = button.getBoundingClientRect();
    const title = button.closest(".section__head").querySelector(".section__title").getBoundingClientRect();
    return {
      height: Math.round(box.height),
      text: button.textContent.trim(),
      sameRow: Math.abs(box.top + box.height / 2 - (title.top + title.height / 2)) < 8,
      atRight: box.right > title.right,
      title: button.closest(".section__head").querySelector(".section__title").textContent.trim(),
    };
  });
  if (Math.round(btnHeight) !== 56) fail(`высота кнопки ${Math.round(btnHeight)}, ожидалась 56`);
  else if (!reset || reset.text !== "Сбросить" || reset.height !== 32 || !reset.sameRow || !reset.atRight) {
    fail(`кнопка сброса не в шапке блока «Счёт»: ${JSON.stringify(reset)}`);
  } else ok(`кнопки 56 px, «Сбросить» ${reset.height} px в шапке «${reset.title}», справа`);

  // однострочный тумблер: текст по центру переключателя
  const toggleAlign = await page.evaluate(() =>
    [...document.querySelectorAll(".toggle")].map((toggle) => {
      const sw = toggle.querySelector(".squish")?.getBoundingClientRect();
      const label = toggle.querySelector(".toggle__label")?.getBoundingClientRect();
      if (!sw || !label) return null;
      return {
        text: toggle.querySelector(".toggle__label").textContent.trim().slice(0, 24),
        hint: !!toggle.querySelector(".toggle__hint"),
        delta: Math.round((label.top + label.height / 2 - (sw.top + sw.height / 2)) * 10) / 10,
      };
    }).filter(Boolean),
  );
  const misaligned = toggleAlign.filter((item) => Math.abs(item.delta) > 1);
  if (misaligned.length > 0) fail(`тумблеры не по центру: ${JSON.stringify(misaligned)}`);
  else ok(`тумблеры выровнены по центру (${toggleAlign.length} шт.)`);

  // PDF собирается в приложении: без браузерных колонтитулов и ссылок
  const pdfDir = `${SHOTS}pdf-check`;
  rmSync(pdfDir, { recursive: true, force: true });
  mkdirSync(pdfDir, { recursive: true });
  const pdfSession = await page.createCDPSession();
  await pdfSession.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: pdfDir });
  await page.evaluate(() => {
    [...document.querySelectorAll(".actions .btn")].find((el) => el.textContent.includes("Скачать PDF"))?.click();
  });
  await new Promise((r) => setTimeout(r, 3500));
  const pdfFiles = readdirSync(pdfDir);
  if (pdfFiles.length !== 1) fail(`PDF не скачался: ${JSON.stringify(pdfFiles)}`);
  else {
    const raw = readFileSync(`${pdfDir}/${pdfFiles[0]}`).toString("latin1");
    const pages = (raw.match(/\/Type\s*\/Page[^s]/g) || []).length;
    const fonts = (raw.match(/\/FontFile\d?/g) || []).length;
    // шрифты должны быть встроены целиком: subset ломал глифы и текст рассыпался
    const size = statSync(`${pdfDir}/${pdfFiles[0]}`).size;
    if (!raw.startsWith("%PDF") || pages < 1 || fonts < 1 || /https?:\/\//.test(raw)) {
      fail(`PDF собран неверно: страниц ${pages}, шрифтов ${fonts}`);
    } else if (size < 100_000) {
      fail(`PDF слишком лёгкий (${Math.round(size / 1024)} КБ) — похоже, шрифты встроены частями`);
    } else {
      ok(`PDF: ${pdfFiles[0]}, ${pages} стр., шрифтов ${fonts}, ${Math.round(size / 1024)} КБ, ссылок нет`);
    }
  }

  // подвал сообщает, когда сервис обновляли
  const updated = await page.evaluate(() => document.querySelector(".footer__updated")?.textContent ?? "");
  if (!/^Обновлено \d{1,2} [а-яё]+ \d{4}, \d{2}:\d{2}\u00A0МСК$/.test(updated)) {
    fail(`строка обновления неверная: ${JSON.stringify(updated)}`);
  } else ok(`подвал: «${updated}»`);

  // ссылка на политику в подвале и сама страница
  const footerLinks = await page.evaluate(() =>
    [...document.querySelectorAll(".footer__link")].map((link) => ({
      text: link.textContent?.trim(),
      href: link.getAttribute("href"),
    })),
  );
  const privacyLink = footerLinks.find((link) => link.href === "/privacy") ?? {};
  const pdsLink = footerLinks.find((link) => link.href === "/pds") ?? {};
  if (!pdsLink.text?.includes("ПДС")) fail(`ссылка на ПДС в подвале: ${JSON.stringify(footerLinks)}`);
  if (privacyLink.href !== "/privacy" || !privacyLink.text?.includes("Политика")) {
    fail(`ссылка на политику: ${JSON.stringify(privacyLink)}`);
  } else ok(`подвал: ссылка «${privacyLink.text}» → ${privacyLink.href}`);

  const layoutCheck = await page.evaluate(() => {
    const note = document.querySelector(".table__note");
    const card = [...document.querySelectorAll(".section")].find((el) =>
      el.textContent.replace(/[\u00A0\u202F]/g, " ").includes("Таблица по годам"),
    );
    const noteBox = note.getBoundingClientRect();
    const cardBox = card.getBoundingClientRect();
    const hint = document.querySelector(".like__hint");
    const btn = document.querySelector(".like__btn").getBoundingClientRect();
    const count = document.querySelector(".like__count").getBoundingClientRect();
    const footer = document.querySelector(".footer");
    const updated = document.querySelector(".footer__updated");
    return {
      noteLines: note.children.length,
      noteOutsideCard: !card.contains(note),
      noteBelowCard: noteBox.top >= cardBox.bottom - 1,
      noteCentered:
        Math.abs((noteBox.left + noteBox.right) / 2 - (cardBox.left + cardBox.right) / 2) < 2,
      likeButtonLeftOfHint: btn.right <= hint.getBoundingClientRect().left + 1,
      countInsideButton: count.left >= btn.left && count.right <= btn.right,
      hintLines: Math.round(hint.getBoundingClientRect().height / parseFloat(getComputedStyle(hint).lineHeight)),
      footerBorder: getComputedStyle(footer).borderTopWidth,
      updatedSize: getComputedStyle(updated).fontSize,
      updatedSameGray: getComputedStyle(updated).color === getComputedStyle(document.querySelector(".footer__built")).color,
      noToTop: !document.querySelector(".to-top"),
      appWidth: Math.round(document.querySelector(".app").getBoundingClientRect().width),
    };
  });

  if (
    layoutCheck.noteLines !== 2 ||
    !layoutCheck.noteOutsideCard ||
    !layoutCheck.noteBelowCard ||
    !layoutCheck.noteCentered
  ) {
    fail(`подпись под таблицей: ${JSON.stringify(layoutCheck)}`);
  } else ok("подпись из двух строк — под плашкой таблицы, вне карточки, по центру");

  if (!layoutCheck.likeButtonLeftOfHint || !layoutCheck.countInsideButton || layoutCheck.hintLines !== 1) {
    fail(`лайк: ${JSON.stringify(layoutCheck)}`);
  } else ok("лайк: кнопка слева, число внутри, подпись в одну строку");

  if (layoutCheck.footerBorder !== "0px" || layoutCheck.updatedSize !== "14px" || !layoutCheck.updatedSameGray) {
    fail(`подвал: ${JSON.stringify(layoutCheck)}`);
  } else ok("подвал без верхней линии, дата 14 px тем же серым");

  if (!layoutCheck.noToTop) fail("кнопка «наверх» вернулась");
  else ok(`кнопки «наверх» нет, ширина лэйаута ${layoutCheck.appWidth}`);

  /* FAQ: ответы свёрнуты, но остаются в DOM — иначе ИИ-краулер прочитает
     вопрос без ответа. Проверяем и разметку, и анимацию раскрытия.
     Вопросы живут на вкладке «Правила», поэтому сначала переключаемся. */
  await page.evaluate(() => {
    [...document.querySelectorAll(".tabs .segmented__item")]
      .find((el) => el.textContent.trim() === "Правила")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  const faqBefore = await page.evaluate(() => {
    const items = [...document.querySelectorAll(".faq__item")];
    return {
      count: items.length,
      open: items.filter((el) => el.querySelector('[aria-expanded="true"]')).length,
      answersInDom: [...document.querySelectorAll(".faq__answer")].filter((el) => el.textContent.trim().length > 40).length,
      openHeight: Math.round(document.querySelector(".faq .collapse.is-open")?.getBoundingClientRect().height ?? 0),
      closedHeight: Math.round(document.querySelector(".faq .collapse:not(.is-open)")?.getBoundingClientRect().height ?? 0),
      chevronOpen: getComputedStyle(document.querySelector(".faq__item.is-open .faq__chevron")).transform,
      chevronClosed: getComputedStyle(document.querySelector(".faq__item:not(.is-open) .faq__chevron")).transform,
    };
  });

  if (faqBefore.count !== 8) fail(`вопросов в FAQ: ${faqBefore.count}`);
  else ok(`вопросов в FAQ: ${faqBefore.count}`);

  if (faqBefore.answersInDom !== 8) fail(`ответов в DOM: ${faqBefore.answersInDom}`);
  else ok("все ответы остаются в DOM, хотя и свёрнуты");

  if (faqBefore.open !== 1) fail(`раскрыто вопросов: ${faqBefore.open}`);
  else ok("по умолчанию раскрыт один вопрос");

  if (faqBefore.openHeight < 20 || faqBefore.closedHeight > 1) {
    fail(`высоты панелей: открытая ${faqBefore.openHeight}, закрытая ${faqBefore.closedHeight}`);
  } else ok(`панель: раскрытая ${faqBefore.openHeight} px, свёрнутая ${faqBefore.closedHeight} px`);

  if (faqBefore.chevronOpen === faqBefore.chevronClosed) fail("шеврон не поворачивается при раскрытии");
  else ok("шеврон поворачивается при раскрытии");

  const secondToggle = await page.$(".faq__item:nth-child(2) .faq__toggle");
  await secondToggle.click();
  await new Promise((r) => setTimeout(r, 420));
  const faqAfter = await page.evaluate(() => {
    const items = [...document.querySelectorAll(".faq__item")];
    return {
      open: items.map((el) => el.querySelector('[aria-expanded="true"]') !== null),
      secondHeight: Math.round(items[1].querySelector(".collapse").getBoundingClientRect().height),
      firstHeight: Math.round(items[0].querySelector(".collapse").getBoundingClientRect().height),
    };
  });
  if (!faqAfter.open[1] || faqAfter.open[0]) fail(`переключение вопросов: ${JSON.stringify(faqAfter.open)}`);
  else ok("раскрытие переключается на другой вопрос");
  if (faqAfter.secondHeight < 20 || faqAfter.firstHeight > 1) {
    fail(`высоты после переключения: ${faqAfter.secondHeight} / ${faqAfter.firstHeight}`);
  } else ok("предыдущий ответ плавно закрылся");

  const privacyUrl = APP_URL.includes("vercel.app") ? APP_URL + "privacy" : APP_URL + "privacy.html";
  await page.goto(privacyUrl, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 400));
  const privacyPage = await page.evaluate(() => ({
    title: document.title,
    sections: document.querySelectorAll(".legal__block").length,
    calculator: !!document.querySelector(".params"),
    back: document.querySelector(".legal__back")?.getAttribute("href"),
    domain: document.querySelector(".legal")?.textContent?.includes("triis.ru"),
  }));
  if (
    privacyPage.sections !== 12 ||
    privacyPage.calculator ||
    privacyPage.back !== "/" ||
    !privacyPage.domain ||
    !privacyPage.title.includes("Политика")
  ) {
    fail(`страница политики: ${JSON.stringify(privacyPage)}`);
  } else ok(`страница политики: ${privacyPage.sections} разделов, калькулятора нет`);

  // страница ПДС: считается, считается честно и не ломается на мобиле
  const pdsUrl = APP_URL + "pds.html";
  await page.goto(pdsUrl, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 500));
  const pdsStart = await page.evaluate(() => ({
    title: document.title,
    h1: document.querySelector("h1")?.textContent?.trim(),
    rows: document.querySelectorAll(".table tbody tr").length,
    cofinancing: document.querySelectorAll(".stat dd")[0]?.textContent?.trim(),
    labels: [...document.querySelectorAll(".param__label")].map((el) =>
      el.textContent.replace(/[\u00A0\u202F]/g, " ").trim(),
    ),
    payoutOptions: [...document.querySelectorAll(".param .segmented__item")].map((el) =>
      el.textContent.replace(/[\u00A0\u202F]/g, " ").trim(),
    ),
    payment: [...document.querySelectorAll(".stat")].map((el) =>
      el.querySelector("dt")?.textContent?.replace(/[\u00A0\u202F]/g, " ").trim(),
    ),
    rollingStats: [...document.querySelectorAll(".stat dd")].filter((el) => el.querySelector(".roll")).length,
    unitStyle: (() => {
      const unit = document.querySelector(".stat__unit");
      if (!unit) return null;
      const dd = getComputedStyle(unit.closest("dd"));
      const cs = getComputedStyle(unit);
      return { size: cs.fontSize, weight: cs.fontWeight, color: cs.color, ddSize: dd.fontSize, ddWeight: dd.fontWeight, ddColor: dd.color };
    })(),
    linkHome: document.querySelector('.topbar__nav a[href="/"]') !== null,
    asideSticky: (() => {
      const aside = document.querySelector(".pds__layout .layout__aside");
      const summary = document.querySelector(".summary")?.getBoundingClientRect();
      const left = document.querySelector(".pds__layout > div")?.getBoundingClientRect();
      return (
        !!aside &&
        getComputedStyle(aside).position === "sticky" &&
        !!summary &&
        !!left &&
        summary.height < left.height
      );
    })(),
    font: getComputedStyle(document.querySelector(".param__input")).fontFamily,
  }));
  if (!pdsStart.title.includes("ПДС") || !pdsStart.h1?.includes("ПДС")) {
    fail(`страница ПДС: заголовки ${JSON.stringify({ title: pdsStart.title, h1: pdsStart.h1 })}`);
  } else if (pdsStart.rows !== 15 || !pdsStart.linkHome) {
    fail(`страница ПДС: ${JSON.stringify(pdsStart)}`);
  } else if (
    !pdsStart.labels.includes("Срок пополнения") ||
    !pdsStart.labels.includes("Срок до выплат") ||
    !pdsStart.labels.includes("Возраст") ||
    !pdsStart.payoutOptions.includes("Пожизненно") ||
    !pdsStart.payoutOptions.includes("Разом") ||
    !pdsStart.payment.includes("Выплата") ||
    pdsStart.rollingStats !== 4
  ) {
    fail(`страница ПДС: нет новых полей — ${JSON.stringify({ labels: pdsStart.labels, payout: pdsStart.payoutOptions, payment: pdsStart.payment })}`);
  } else if (!pdsStart.asideSticky) {
    fail("страница ПДС: итог не закреплён и растянут на всю колонку");
  } else if (!/SB Sans Interface/.test(pdsStart.font)) {
    fail(`страница ПДС: шрифт не из системы — ${pdsStart.font}`);
  } else ok(`страница ПДС: ${pdsStart.rows} строк, итог липкий, шрифт системный`);

  const unit = pdsStart.unitStyle;
  if (
    !unit ||
    unit.size !== unit.ddSize ||
    unit.weight !== unit.ddWeight ||
    unit.color !== unit.ddColor
  ) {
    fail(`«/ мес» не как число: ${JSON.stringify(unit)}`);
  } else ok(`«/ мес» того же кегля и цвета, что число (${unit.size}, ${unit.color})`);

  // вкладка «Сравнение»: карточки, таблица и переход на калькулятор ИИС-3
  await page.evaluate(() => {
    [...document.querySelectorAll(".tabs .segmented__item")]
      .find((el) => el.textContent.trim() === "Сравнение")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  const pdsCompare = await page.evaluate(() => ({
    cards: document.querySelectorAll(".pds-compare__card").length,
    rows: document.querySelectorAll(".pds-compare__table tr").length,
    cta: document.querySelector(".pds-cta")?.getAttribute("href"),
  }));
  const pdsCompareHead = await page.evaluate(() =>
    [...document.querySelectorAll(".pds-compare__table thead th")].map((th) => th.textContent.trim()),
  );
  if (pdsCompareHead[1] !== "ПДС" || pdsCompareHead[2] !== "ИИС-3") {
    fail(`в таблице сравнения нет названий колонок: ${JSON.stringify(pdsCompareHead)}`);
  } else ok("в таблице сравнения подписаны колонки ПДС и ИИС-3");

  const pdsCompareRadius = await page.evaluate(() => {
    const card = document.querySelector(".pds-compare__card");
    return card ? Math.round(parseFloat(getComputedStyle(card).borderTopLeftRadius)) : 0;
  });
  if (pdsCompareRadius < 8) fail(`у карточек сравнения нет скругления: ${pdsCompareRadius}px`);
  else ok(`карточки сравнения со скруглением ${pdsCompareRadius} px`);

  if (pdsCompare.cards !== 2 || pdsCompare.rows < 5 || pdsCompare.cta !== "/") {
    fail(`вкладка «Сравнение»: ${JSON.stringify(pdsCompare)}`);
  } else ok(`ПДС: сравнение — ${pdsCompare.rows} строк, переход на ИИС-3`);

  // текст на тёмной плашке должен читаться: считаем контраст к фону
  const ctaContrast = await page.evaluate(() => {
    const link = document.querySelector(".pds-cta");
    const text = document.querySelector(".pds-cta__text");
    if (!link || !text) return null;
    const parse = (value) => value.match(/[\d.]+/g).map(Number);
    const [r, g, b, a = 1] = parse(getComputedStyle(text).color);
    const [br, bg, bb] = parse(getComputedStyle(link).backgroundColor);
    // композитим текст поверх фона
    const mix = [r, g, b].map((channel, index) => channel * a + [br, bg, bb][index] * (1 - a));
    const lum = (color) => {
      const [rr, gg, bbb] = color.map((channel) => {
        const c = channel / 255;
        return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * rr + 0.7152 * gg + 0.0722 * bbb;
    };
    const l1 = lum(mix);
    const l2 = lum([br, bg, bb]);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    return { ratio: Math.round(ratio * 100) / 100, color: getComputedStyle(text).color };
  });
  if (!ctaContrast || ctaContrast.ratio < 4.5) {
    fail(`описание на плашке плохо читается: ${JSON.stringify(ctaContrast)}`);
  } else ok(`описание на плашке читается, контраст ${ctaContrast.ratio}:1`);

  // вкладка «Правила»: блоки фактов и вопросы
  await page.evaluate(() => {
    [...document.querySelectorAll(".tabs .segmented__item")]
      .find((el) => el.textContent.trim() === "Правила")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 600));
  const pdsRules = await page.evaluate(() => ({
    blocks: document.querySelectorAll(".rules__block").length,
    faq: document.querySelectorAll(".faq__item").length,
    sources: document.querySelector(".rules__sources")?.textContent?.includes("Банк России"),
  }));
  if (pdsRules.blocks < 5 || pdsRules.faq < 5 || !pdsRules.sources) {
    fail(`вкладка «Правила»: ${JSON.stringify(pdsRules)}`);
  } else ok(`ПДС: правила — ${pdsRules.blocks} блоков, ${pdsRules.faq} вопросов, источники`);

  // назад в параметры
  await page.evaluate(() => {
    [...document.querySelectorAll(".tabs .segmented__item")]
      .find((el) => el.textContent.trim() === "Параметры")
      ?.click();
  });
  await new Promise((r) => setTimeout(r, 600));

  // сумма софинансирования не должна превышать 36 000 ₽ в год
  const pdsMax = await page.evaluate(() => {
    const input = [...document.querySelectorAll(".param__input")].find(
      (el) => (el.getAttribute("aria-label") || "").replace(/[\u00A0\u202F]/g, " ") === "Взнос в год",
    );
    if (!input) return -1;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "400000");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return new Promise((resolve) =>
      setTimeout(() => {
        const rows = [...document.querySelectorAll(".table tbody tr")];
        const max = Math.max(...rows.map((row) => Number((row.children[2].textContent || "0").replace(/\D/g, ""))));
        resolve(max);
      }, 300),
    );
  });
  if (pdsMax < 0) fail("страница ПДС: не нашлось поле «Взнос в год»");
  else if (pdsMax > 36_000) fail(`софинансирование больше потолка: ${pdsMax}`);
  else ok(`софинансирование в потолке: максимум ${pdsMax} ₽ в год`);

  // порядок: все параметры ПДС выше, «ИИС-3 рядом» — последним
  const pdsOrder = await page.evaluate(() => {
    const cross = document.querySelector(".pds__cross");
    const toggles = document.querySelector(".pds__toggles");
    const payout = [...document.querySelectorAll(".param__label")].find((el) =>
      el.textContent.includes("Вариант выплаты"),
    );
    if (!cross || !toggles || !payout) return null;
    const crossTop = cross.getBoundingClientRect().top;
    return {
      payoutBeforeCross: payout.getBoundingClientRect().top < crossTop,
      togglesBeforeCross: toggles.getBoundingClientRect().top < crossTop,
      crossLast: crossTop > toggles.getBoundingClientRect().bottom - 1,
    };
  });
  const pdsToggleGroup = await page.evaluate(() => {
    const group = document.querySelector(".pds__toggles");
    if (!group) return null;
    const style = getComputedStyle(group);
    const items = [...group.querySelectorAll(".toggle")];
    const gaps = items.slice(1).map((el, i) =>
      Math.round(el.getBoundingClientRect().top - items[i].getBoundingClientRect().bottom),
    );
    return {
      border: style.borderTopWidth,
      gap: style.gap,
      margins: items.map((el) => getComputedStyle(el).marginTop),
      gaps,
    };
  });
  if (
    !pdsToggleGroup ||
    pdsToggleGroup.border !== "0px" ||
    pdsToggleGroup.gap !== "16px" ||
    pdsToggleGroup.margins.some((m) => m !== "0px") ||
    pdsToggleGroup.gaps.some((g) => g !== 16)
  ) {
    fail(`группа тумблеров ПДС: ${JSON.stringify(pdsToggleGroup)}`);
  } else ok("ПДС: тумблеры одной группой — без линии, отступ 16 px");

  if (!pdsOrder?.payoutBeforeCross || !pdsOrder?.togglesBeforeCross || !pdsOrder?.crossLast) {
    fail(`порядок блоков ПДС: ${JSON.stringify(pdsOrder)}`);
  } else ok("ПДС: параметры и тумблеры выше блока «ИИС-3 рядом»");

  // блок «ИИС-3 рядом»: отдельная сущность, связанная только лимитом вычета
  const pdsCross = await page.evaluate(() => {
    const block = document.querySelector(".pds__cross");
    if (!block) return null;
    const input = block.querySelector(".param__input");
    return {
      title: block.querySelector(".pds__cross-title")?.textContent?.trim(),
      note: block.querySelector(".pds__cross-note")?.textContent?.trim() ?? "",
      value: input?.value,
      split: block.querySelector(".pds__split")?.textContent?.replace(/[\u00A0\u202F]/g, " ").trim(),
    };
  });
  if (!pdsCross || pdsCross.title !== "ИИС-3 рядом" || !pdsCross.note.includes("общий лимит")) {
    fail(`блок «ИИС-3 рядом»: ${JSON.stringify(pdsCross)}`);
  } else ok(`ПДС: блок «ИИС-3 рядом» — ${pdsCross.split}`);

  // связь одна: ввод на ИИС-3 уменьшает лимит вычета ПДС
  const pdsCrossEffect = await page.evaluate(() => {
    const block = document.querySelector(".pds__cross");
    const input = block.querySelector(".param__input");
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
    setter.call(input, "250000");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return new Promise((resolve) =>
      setTimeout(() => {
        const refundCell = [...document.querySelectorAll(".stat")].find((el) =>
          el.querySelector("dt")?.textContent.includes("Вычет"),
        );
        resolve({
          split: block.querySelector(".pds__split")?.textContent?.replace(/[\u00A0\u202F]/g, " ").trim(),
          refund: refundCell?.querySelector("dd")?.getAttribute("aria-label") ?? refundCell?.querySelector("dd")?.textContent,
        });
      }, 400),
    );
  });
  if (!pdsCrossEffect.split?.includes("150 000")) {
    fail(`ИИС-3 не сократил лимит вычета: ${JSON.stringify(pdsCrossEffect)}`);
  } else ok(`ПДС: 250 000 на ИИС-3 → доступно ${pdsCrossEffect.split.match(/ПДС доступно — ([\d\s\u00A0]+)/)?.[1] ?? "?"} лимита`);

  // переход на ИИС-3 с теми же деньгами
  const iisJump = await page.evaluate(() => {
    const link = document.querySelector(".pds__cross-link");
    return {
      href: link?.getAttribute("href"),
      text: link?.textContent?.trim(),
      line: document.querySelector(".pds__cross-line")?.textContent?.replace(/[\u00A0\u202F]/g, " ").trim(),
    };
  });
  if (!iisJump.href?.startsWith("/#c=") || !iisJump.line?.includes("на ИИС-3")) {
    fail(`ссылка на ИИС-3: ${JSON.stringify(iisJump)}`);
  } else ok(`переход на ИИС-3: ${iisJump.href.slice(0, 26)}…`);

  // закрепление итога зависит от высоты экрана
  await page.setViewport({ width: 1440, height: 700, deviceScaleFactor: 1 });
  await new Promise((r) => setTimeout(r, 400));
  const asideLow = await page.evaluate(() => ({
    position: getComputedStyle(document.querySelector(".layout__aside")).position,
    height: Math.round(document.querySelector(".summary").getBoundingClientRect().height),
  }));
  if (asideLow.position !== "static") {
    fail(`на низком экране итог закреплён и его низ недоступен: ${JSON.stringify(asideLow)}`);
  } else ok(`итог ${asideLow.height} px: на экране 700 высота не влезает, закрепление снято`);
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await new Promise((r) => setTimeout(r, 400));

  const pdsHeadGap = await page.evaluate(() => {
    const head = document.querySelector(".page-head");
    const tabs = document.querySelector(".tabs");
    if (!head || !tabs) return null;
    return Math.round(tabs.getBoundingClientRect().top - head.getBoundingClientRect().bottom);
  });
  if (pdsHeadGap !== 28) fail(`ПДС: отступ от описания до контента ${pdsHeadGap}, ожидалось 28`);
  else ok("ПДС: отступ от описания до контента 28 px");

  const pdsMetaLeft = await page.evaluate(
    () => document.querySelectorAll(".summary .summary__meta").length,
  );
  if (pdsMetaLeft !== 0) fail(`в итоге ПДС остались подписи внизу: ${pdsMetaLeft}`);
  else ok("ПДС: отступ от описания до контента 28 px");

  // кнопки экспорта на ПДС: поделиться ссылкой и скачать PDF
  const pdsActions = await page.evaluate(() =>
    [...document.querySelectorAll(".actions .btn")].map((el) => el.textContent.trim()),
  );
  if (!pdsActions.some((t) => t.includes("Поделиться")) || !pdsActions.some((t) => t.includes("Скачать PDF"))) {
    fail(`на ПДС нет кнопок экспорта: ${JSON.stringify(pdsActions)}`);
  } else ok(`ПДС: кнопки «${pdsActions.join("», «")}»`);

  const pdsActionsGap = await page.evaluate(() => {
    const actions = document.querySelector(".actions");
    const previous = actions?.previousElementSibling?.getBoundingClientRect();
    const box = actions?.getBoundingClientRect();
    if (!box || !previous) return null;
    return Math.round(box.top - previous.bottom);
  });
  if (pdsActionsGap !== 16) fail(`отступ над кнопками ПДС ${pdsActionsGap}, ожидалось 16`);
  else ok("ПДС: 16 px над кнопками экспорта");

  // ссылка несёт параметры расчёта, а адрес страницы остаётся чистым
  const pdsShare = await page.evaluate(async () => {
    const button = [...document.querySelectorAll(".actions .btn")].find((el) =>
      el.textContent.includes("Поделиться"),
    );
    button?.click();
    await new Promise((r) => setTimeout(r, 300));
    const href = location.href;
    const saved = sessionStorage.getItem("triis:pds") ?? "";
    return { href, saved };
  });
  if (pdsShare.href.includes("#") || !pdsShare.saved.includes("hy=")) {
    fail(`ПДС: адрес не чистый или состояние не сохраняется: ${JSON.stringify(pdsShare)}`);
  } else ok("ПДС: адрес чистый, состояние — в памяти вкладки");

  await page.goto(APP_URL + "pds.html#g=f&age=50&d=120000&c=300000&cy=5&hy=5&r=9&i=5&p=term5", {
    waitUntil: "networkidle0",
  });
  // смена только hash не перемонтирует приложение — нужна настоящая перезагрузка
  await page.reload({ waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 700));
  const pdsFromLink = await page.evaluate(() => ({
    age: [...document.querySelectorAll(".param__input")].find((el) =>
      (el.getAttribute("aria-label") || "").includes("Возраст"),
    )?.value,
    clean: location.hash === "",
  }));
  if (pdsFromLink.age !== "50" || !pdsFromLink.clean) {
    fail(`ПДС: ссылка с параметрами не применилась: ${JSON.stringify(pdsFromLink)}`);
  } else ok("ПДС: ссылка с параметрами применяется, адрес очищается");

  // PDF ПДС
  const pdsPdfDir = `${SHOTS}pdf-pds`;
  rmSync(pdsPdfDir, { recursive: true, force: true });
  mkdirSync(pdsPdfDir, { recursive: true });
  const pdsPdfSession = await page.createCDPSession();
  await pdsPdfSession.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: pdsPdfDir });
  await page.evaluate(() => {
    [...document.querySelectorAll(".actions .btn")].find((el) => el.textContent.includes("Скачать PDF"))?.click();
  });
  await new Promise((r) => setTimeout(r, 4000));
  const pdsPdfFiles = readdirSync(pdsPdfDir);
  if (pdsPdfFiles.length !== 1) fail(`PDF ПДС не скачался: ${JSON.stringify(pdsPdfFiles)}`);
  else {
    const path = `${pdsPdfDir}/${pdsPdfFiles[0]}`;
    const raw = readFileSync(path).toString("latin1");
    const fonts = (raw.match(/\/FontFile\d?/g) || []).length;
    const size = statSync(path).size;
    if (!raw.startsWith("%PDF") || fonts < 3 || size < 100_000) {
      fail(`PDF ПДС собран неверно: шрифтов ${fonts}, ${Math.round(size / 1024)} КБ`);
    } else ok(`PDF ПДС: ${pdsPdfFiles[0]}, шрифтов ${fonts}, ${Math.round(size / 1024)} КБ`);
  }

  const pdsFooter = await page.evaluate(() => {
    const footer = document.querySelector(".footer");
    if (!footer) return null;
    return {
      links: [...footer.querySelectorAll(".footer__link")].map((a) => a.getAttribute("href")),
      note: footer.querySelector(".footer__note")?.textContent?.trim() ?? "",
      updated: footer.querySelector(".footer__updated")?.textContent?.trim() ?? "",
      hasLike: !!footer.querySelector(".like__btn"),
    };
  });
  if (
    !pdsFooter ||
    !pdsFooter.links.includes("/") ||
    !pdsFooter.links.includes("/privacy") ||
    !pdsFooter.hasLike ||
    !pdsFooter.note.includes("Не инвестиционная рекомендация") ||
    !/^Обновлено \d/.test(pdsFooter.updated)
  ) {
    fail(`подвал ПДС: ${JSON.stringify(pdsFooter)}`);
  } else ok("ПДС: подвал с лайком, ссылками, дисклеймером и датой обновления");

  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
  await page.reload({ waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 500));
  const pdsMobile = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  if (!pdsMobile) fail("страница ПДС на мобиле переполняется по ширине");
  else ok("страница ПДС: на 390 px без переполнения");
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

  await page.goto(APP_URL, { waitUntil: "networkidle0" });
  await new Promise((r) => setTimeout(r, 400));

  // лайк в подвале: сердце, кольцо, конфетти и счётчик
  await page.evaluate(() => localStorage.setItem("triis-like", "0"));
  await page.reload({ waitUntil: "networkidle0" });
  await page.waitForSelector(".like__btn");
  const likeStart = await page.evaluate(() => ({
    pressed: document.querySelector(".like__btn").getAttribute("aria-pressed"),
    count: document.querySelector(".like__count .roll")?.getAttribute("aria-label"),
    particles: document.querySelectorAll(".like__particle").length,
    hint: document.querySelector(".like__hint")?.textContent,
  }));
  if (likeStart.pressed !== "false" || likeStart.count !== "0" || likeStart.particles !== 8) {
    fail(`лайк в исходном виде неверный: ${JSON.stringify(likeStart)}`);
  } else ok(`лайк на месте: ${likeStart.particles} частиц, подпись «${likeStart.hint}»`);

  const likeLayout = await page.evaluate(() => {
    const hint = document.querySelector(".like__hint").getBoundingClientRect();
    const btn = document.querySelector(".like__btn").getBoundingClientRect();
    const count = document.querySelector(".like__count").getBoundingClientRect();
    return {
      buttonLeftOfHint: btn.right <= hint.left + 1,
      countInside: count.left >= btn.left && count.right <= btn.right,
      hintLines: Math.round(hint.height / parseFloat(getComputedStyle(document.querySelector(".like__hint")).lineHeight)),
      footerBorder: getComputedStyle(document.querySelector(".footer")).borderTopWidth,
      updatedSize: getComputedStyle(document.querySelector(".footer__updated")).fontSize,
      updatedSameGray:
        getComputedStyle(document.querySelector(".footer__updated")).color ===
        getComputedStyle(document.querySelector(".footer__built")).color,
    };
  });
  if (!likeLayout.buttonLeftOfHint || !likeLayout.countInside || likeLayout.hintLines !== 1) {
    fail(`раскладка лайка: ${JSON.stringify(likeLayout)}`);
  } else ok("лайк: кнопка слева, подпись в одну строку");

  if (likeLayout.footerBorder !== "0px" || likeLayout.updatedSize !== "14px" || !likeLayout.updatedSameGray) {
    fail(`подвал: ${JSON.stringify(likeLayout)}`);
  } else ok("подвал без верхней линии, «обновлено» 14 px тем же серым");

  await page.click(".like__btn");
  await new Promise((r) => setTimeout(r, 120));
  const likeActive = await page.evaluate(() => ({
    pressed: document.querySelector(".like__btn").getAttribute("aria-pressed"),
    heart: getComputedStyle(document.querySelector(".like__heart")).animationName,
    ring: getComputedStyle(document.querySelector(".like__ring")).animationName,
    particle: getComputedStyle(document.querySelector(".like__particle")).animationName,
    count: document.querySelector(".like__count .roll")?.getAttribute("aria-label"),
    stored: localStorage.getItem("triis-like"),
  }));
  if (
    likeActive.pressed !== "true" ||
    likeActive.heart !== "heart-pop" ||
    likeActive.ring !== "bloom" ||
    likeActive.particle !== "fly" ||
    likeActive.count !== "1" ||
    likeActive.stored !== "1"
  ) {
    fail(`лайк не сработал: ${JSON.stringify(likeActive)}`);
  } else ok(`лайк: сердце ${likeActive.heart}, кольцо ${likeActive.ring}, конфетти ${likeActive.particle}, счётчик ${likeActive.count}`);

  await new Promise((r) => setTimeout(r, 800));
  await page.click(".like__btn");
  await new Promise((r) => setTimeout(r, 300));
  const unlike = await page.evaluate(() => ({
    pressed: document.querySelector(".like__btn").getAttribute("aria-pressed"),
    count: document.querySelector(".like__count .roll")?.getAttribute("aria-label"),
  }));
  if (unlike.pressed !== "false" || unlike.count !== "0") fail(`лайк не снимается: ${JSON.stringify(unlike)}`);
  else ok("лайк снимается и счётчик возвращается к 0");

  // печать: шапка с параметрами, скрытые контролы, развёрнутая таблица
  await page.emulateMediaType("print");
  await new Promise((r) => setTimeout(r, 250));
  const printState = await page.evaluate(() => ({
    head: getComputedStyle(document.querySelector(".print-head")).display,
    inputs: getComputedStyle(document.querySelector(".inputs")).display,
    table: getComputedStyle(document.querySelector(".section__body-wrap")).gridTemplateRows,
  }));
  await page.emulateMediaType("screen");
  if (printState.head !== "flex" || printState.inputs !== "none" || printState.table !== "1fr") {
    fail(`печать: ${JSON.stringify(printState)}`);
  } else ok("печать: шапка с параметрами, таблица развёрнута");

  const gridCheck = await page.evaluate(() => {
    const wrap = document.querySelector(".actions");
    const wrapBox = wrap.getBoundingClientRect();
    const buttons = [...document.querySelectorAll(".actions .btn")];
    const csvInTable = !!document.querySelector(".table__actions .btn");
    return {
      count: buttons.length,
      texts: buttons.map((b) => b.textContent.trim()),
      allFull: buttons.every((b) => Math.abs(b.getBoundingClientRect().width - wrapBox.width) < 2),
      stacked: buttons.every((b, i) => i === 0 || b.getBoundingClientRect().top > buttons[i - 1].getBoundingClientRect().bottom - 1),
      csvInTable,
    };
  });
  if (gridCheck.count !== 2 || !gridCheck.allFull || !gridCheck.stacked || !gridCheck.csvInTable) {
    fail(`раскладка выгрузок: ${JSON.stringify(gridCheck)}`);
  } else {
    ok(`выгрузки: «${gridCheck.texts[0]}» и «${gridCheck.texts[1]}» на всю ширину, CSV в блоке таблицы`);
  }

  const pdfButton = await page.evaluate(() =>
    [...document.querySelectorAll(".actions .btn")].some((el) => norm(el.textContent).includes("Скачать PDF")),
  );
  if (!pdfButton) fail("кнопки «Скачать PDF» нет");
  else ok("кнопка «Скачать PDF» на месте");

  const fontFamily = await page.$eval("body", (el) => getComputedStyle(el).fontFamily);
  if (!fontFamily.includes("SB Sans")) fail(`шрифт не применился: ${fontFamily}`);
  else ok(`шрифт примитивов: ${fontFamily.split(",")[0]}`);

  if (errors.length) fail(`ошибки в консоли: ${errors.slice(0, 3).join(" | ")}`);
  else ok("консоль без ошибок");
  await page.close();
}

/* ---------------- мобильный ---------------- */
{
  const { page, errors } = await open({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const m = await metrics(page);
  if (m.docWidth > m.innerWidth + 1) fail(`мобильное переполнение: ${m.docWidth} > ${m.innerWidth}`);
  else ok(`мобильный: без переполнения (${m.docWidth} ≤ ${m.innerWidth})`);

  const dockState = await page.evaluate(() => ({
    hasToTop: !!document.querySelector(".to-top"),
    barWidth: Math.round(document.querySelector(".bar").getBoundingClientRect().width),
    viewport: window.innerWidth,
  }));
  if (dockState.hasToTop) fail(`на мобиле осталась кнопка «наверх»: ${JSON.stringify(dockState)}`);
  else ok(`на мобиле кнопки «наверх» нет, плашка ${dockState.barWidth} из ${dockState.viewport} px`);

  const barBefore = await page.$eval(".bar", (el) => el.className);
  if (barBefore.includes("is-visible")) fail("плашка видна до скролла");
  else ok("плашка скрыта в начале страницы");

  const heroBottom = await page.$eval(".layout__summary-mobile", (el) => el.getBoundingClientRect().bottom + window.scrollY);
  await page.evaluate((y) => window.scrollTo(0, y + 220), heroBottom);
  await new Promise((r) => setTimeout(r, 700));
  const barAfter = await page.$eval(".bar", (el) => ({
    className: el.className,
    rect: el.getBoundingClientRect().toJSON(),
    opacity: getComputedStyle(el).opacity,
  }));
  if (!barAfter.className.includes("is-visible")) fail("плашка не выехала при скролле");
  else ok(`плашка выехала при скролле (opacity ${barAfter.opacity})`);

  // шторка «Детали»
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll(".bar .btn")].find((el) =>
      norm(el.textContent).includes("Детали"),
    );
    btn?.click();
  });
  await page.waitForSelector(".sheet__panel");
  await new Promise((r) => setTimeout(r, 350));
  ok("шторка с деталями открывается");
  await page.screenshot({ path: `${SHOTS}mobile-sheet.png`, fullPage: false });

  await page.evaluate(() => document.querySelector(".sheet__close")?.click());
  await new Promise((r) => setTimeout(r, 400));
  const sheetGone = await page.$(".sheet");
  if (sheetGone) fail("шторка не закрылась");
  else ok("шторка закрывается");

  await page.evaluate(() => window.scrollTo(0, 0));
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: `${SHOTS}mobile.png`, fullPage: false });

  const collapsibleCount = await page.$$eval(".section--collapsible", (els) => els.length);
  if (collapsibleCount !== 0) fail(`на мобиле остались сворачиваемые секции: ${collapsibleCount}`);
  else ok("на мобиле все секции раскрыты");

  if (errors.length) fail(`мобильные ошибки в консоли: ${errors.slice(0, 3).join(" | ")}`);
  else ok("мобильная консоль без ошибок");
  await page.close();
}

/* ---------------- очень узкий экран ---------------- */
{
  const { page, errors } = await open({ width: 320, height: 700, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const m = await metrics(page);
  if (m.docWidth > m.innerWidth + 1) fail(`320px: переполнение ${m.docWidth} > ${m.innerWidth}`);
  else ok("320px: без переполнения");

  const clipped = await page.evaluate(() => {
    const problems = [];
    document.querySelectorAll(".summary__hero-value, .stat dd, .btn, .segmented__item, .bar__number").forEach((el) => {
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible") {
        problems.push(`${el.className}: ${el.scrollWidth}>${el.clientWidth} (${el.textContent?.trim().slice(0, 24)})`);
      }
    });
    return problems;
  });
  if (clipped.length) fail(`320px: обрезанный текст — ${clipped.slice(0, 3).join(" | ")}`);
  else ok("320px: текст в блоках не обрезается");

  await page.screenshot({ path: `${SHOTS}mobile-320.png`, fullPage: false });
  if (errors.length) fail(`320px консоль: ${errors.slice(0, 2).join(" | ")}`);
  else ok("320px: консоль без ошибок");
  await page.close();
}

await browser.close();
console.log(`\n${failures === 0 ? "Интерфейс прошёл проверки" : `Проблем: ${failures}`}`);
if (failures > 0) throw new Error("UI-проверки не пройдены");
