import { PDS_DEFAULTS, type PayoutType, type PdsScenario } from "./pds";

/**
 * Состояние калькулятора ПДС в адресе после решётки: так ссылкой можно
 * поделиться, а сервер и счётчики параметров не видят (как на странице ИИС-3).
 */
const KEYS = {
  gender: "g",
  age: "age",
  monthlyIncome: "d",
  annualContribution: "c",
  contributionYears: "cy",
  holdingYears: "hy",
  returnPct: "r",
  inflationPct: "i",
  reinvestRefunds: "rr",
  iis3Contribution: "i3",
  ownContract: "oc",
  fewContracts: "fc",
  useOps: "ops",
  opsAmount: "opsSum",
  payoutType: "p",
} as const;

const PAYOUT_TYPES: PayoutType[] = ["term1", "term5", "term10", "lifetime", "lump"];

export function writePdsState(scenario: PdsScenario): string {
  const params = new URLSearchParams();
  params.set(KEYS.gender, scenario.gender);
  params.set(KEYS.age, String(scenario.age));
  params.set(KEYS.monthlyIncome, String(Math.round(scenario.monthlyIncome)));
  params.set(KEYS.annualContribution, String(Math.round(scenario.annualContribution)));
  params.set(KEYS.contributionYears, String(scenario.contributionYears));
  params.set(KEYS.holdingYears, String(scenario.holdingYears));
  params.set(KEYS.returnPct, String(scenario.returnPct));
  params.set(KEYS.inflationPct, String(scenario.inflationPct));
  params.set(KEYS.reinvestRefunds, scenario.reinvestRefunds ? "1" : "0");
  params.set(KEYS.iis3Contribution, String(Math.round(scenario.iis3Contribution)));
  params.set(KEYS.ownContract, scenario.ownContract ? "1" : "0");
  params.set(KEYS.fewContracts, scenario.fewContracts ? "1" : "0");
  params.set(KEYS.useOps, scenario.useOps ? "1" : "0");
  params.set(KEYS.opsAmount, String(Math.round(scenario.opsAmount)));
  params.set(KEYS.payoutType, scenario.payoutType);
  return `#${params.toString()}`;
}

function number(params: URLSearchParams, key: string, fallback: number): number {
  const raw = params.get(key);
  if (raw === null) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
}

function flag(params: URLSearchParams, key: string, fallback: boolean): boolean {
  const raw = params.get(key);
  if (raw === null) return fallback;
  return raw === "1" || raw === "true";
}

export function readPdsState(source: string): PdsScenario {
  const params = new URLSearchParams(source.replace(/^#/, ""));
  const payout = params.get(KEYS.payoutType);
  const gender = params.get(KEYS.gender);

  return {
    gender: gender === "f" ? "f" : "m",
    age: Math.min(90, Math.max(18, number(params, KEYS.age, PDS_DEFAULTS.age))),
    monthlyIncome: Math.max(0, number(params, KEYS.monthlyIncome, PDS_DEFAULTS.monthlyIncome)),
    annualContribution: Math.max(
      0,
      number(params, KEYS.annualContribution, PDS_DEFAULTS.annualContribution),
    ),
    contributionYears: Math.min(
      40,
      Math.max(1, number(params, KEYS.contributionYears, PDS_DEFAULTS.contributionYears)),
    ),
    holdingYears: Math.min(
      45,
      Math.max(1, number(params, KEYS.holdingYears, PDS_DEFAULTS.holdingYears)),
    ),
    returnPct: Math.max(0, number(params, KEYS.returnPct, PDS_DEFAULTS.returnPct)),
    inflationPct: Math.max(0, number(params, KEYS.inflationPct, PDS_DEFAULTS.inflationPct)),
    reinvestRefunds: flag(params, KEYS.reinvestRefunds, PDS_DEFAULTS.reinvestRefunds),
    iis3Contribution: Math.max(
      0,
      number(params, KEYS.iis3Contribution, PDS_DEFAULTS.iis3Contribution),
    ),
    ownContract: flag(params, KEYS.ownContract, PDS_DEFAULTS.ownContract),
    fewContracts: flag(params, KEYS.fewContracts, PDS_DEFAULTS.fewContracts),
    useOps: flag(params, KEYS.useOps, PDS_DEFAULTS.useOps),
    opsAmount: Math.max(0, number(params, KEYS.opsAmount, PDS_DEFAULTS.opsAmount)),
    payoutType: PAYOUT_TYPES.includes(payout as PayoutType)
      ? (payout as PayoutType)
      : PDS_DEFAULTS.payoutType,
  };
}
