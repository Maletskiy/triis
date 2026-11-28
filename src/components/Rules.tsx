import { useState } from "react";
import { Collapse } from "./ui";
import { FAQ } from "../lib/faq";
import { compactRub } from "../lib/format";
import {
  DEDUCTION_BASE_LIMIT,
  IIS3_PROFIT_EXEMPT_LIMIT,
  NDFL_BRACKETS,
  OLD_IIS_CONTRIBUTION_LIMIT,
  RULES_YEAR,
  iis3MinYears,
} from "../lib/rules";

export default function Rules({ openYear }: { openYear: number }) {
  const minYears = iis3MinYears(openYear);
  const [openFaq, setOpenFaq] = useState<number | null>(0);

  return (
    <article className="rules">
      <p className="rules__lead">
        Что считает калькулятор, из чего складываются цифры и что он не учитывает —
        правила {RULES_YEAR} года в одном месте
      </p>
      <section className="rules__block">
        <h3>Что считает калькулятор</h3>
        <p className="rules__text">
          Три сценария на одном наборе параметров: ИИС-3, счёт типа А (бывший ИИС-1) и счёт
          типа Б (бывший ИИС-2). Для каждого — вычеты по годам, налог при закрытии, капитал
          на счёте и сумма на руки в ценах сегодня. Новые счета типов А и Б с 2024 года
          не открывают, но уже открытые работают
        </p>
      </section>

      <section className="rules__block">
        <h3>Вычет на взнос</h3>
        <ul>
          <li>
            База — до <b>{compactRub(DEDUCTION_BASE_LIMIT)}</b> взносов за год. Вносить больше
            можно, но налог вернут только с этой суммы
          </li>
          <li>
            Возврат — по вашей ставке: 13% → <b>52 000 ₽</b> в год, 15% → <b>60 000 ₽</b>
          </li>
          <li>
            Вернуть можно не больше НДФЛ, который вы реально заплатили за год. Нет официального
            дохода — нет вычета
          </li>
          <li>
            Лимит {compactRub(DEDUCTION_BASE_LIMIT)} общий для ИИС-3, ПДС и договоров НПО
          </li>
        </ul>
      </section>

      <section className="rules__block">
        <h3>Срок владения</h3>
        <ul>
          <li>Тип А и тип Б — 3 года</li>
          <li>
            ИИС-3, открытый в {openYear} году, — {minYears} лет. Для счетов 2024–2026 годов это
            5 лет, дальше планка растёт на год ежегодно до 10
          </li>
          <li>
            Закрыли раньше — возвращаете полученные вычеты и платите налог с прибыли. Исключение —
            особые жизненные ситуации вроде дорогостоящего лечения
          </li>
        </ul>
      </section>

      <section className="rules__block">
        <h3>Налог на прибыль</h3>
        <ul>
          <li>Тип Б и ИИС-3 освобождают прибыль от НДФЛ</li>
          <li>
            У ИИС-3 освобождение ограничено {compactRub(IIS3_PROFIT_EXEMPT_LIMIT)} за весь срок
            владения — с суммы выше налог придётся заплатить
          </li>
          <li>У типа А прибыль облагается по двухступенчатой шкале 13 / 15%</li>
          <li>Дивиденды облагаются всегда — льгота на них не распространяется</li>
        </ul>
      </section>

      <section className="rules__block">
        <h3>Взносы</h3>
        <ul>
          <li>
            Тип А и тип Б — лимит {compactRub(OLD_IIS_CONTRIBUTION_LIMIT)} в год
          </li>
          <li>У ИИС-3 лимита взносов нет</li>
          <li>Можно держать до трёх ИИС-3 одновременно</li>
        </ul>
      </section>

      <section className="rules__block">
        <h3>НДФЛ {RULES_YEAR}</h3>
        <p className="rules__text">
          Ставка применяется только к сумме превышения порога, поэтому предельная ставка зависит
          от вашего дохода.
        </p>
        <ul className="rules__brackets">
          {NDFL_BRACKETS.map((bracket, index) => (
            <li key={String(bracket.upTo)}>
              <b>{Math.round(bracket.rate * 100)}%</b>
              <span>
                {index === 0
                  ? `до ${compactRub(bracket.upTo)}`
                  : Number.isFinite(bracket.upTo)
                    ? `часть выше ${compactRub(NDFL_BRACKETS[index - 1].upTo)}`
                    : `выше ${compactRub(NDFL_BRACKETS[index - 1].upTo)}`}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className="rules__block">
        <h3>Что калькулятор не учитывает</h3>
        <ul>
          <li>Комиссии брокера и фондов, налог на купоны, НДФЛ с дивидендов</li>
          <li>Возможную смену правил: расчёт по нормам {RULES_YEAR} года</li>
          <li>Неравномерность взносов внутри года — считается, что взнос делается в начале года</li>
        </ul>
      </section>

      <section className="rules__block">
        <h3>Частые вопросы</h3>
        <div className="faq">
          {FAQ.map((item, index) => {
            const open = openFaq === index;
            return (
              <div className={"faq__item" + (open ? " is-open" : "")} key={item.question}>
                <h4 className="faq__heading">
                  <button
                    type="button"
                    className="faq__toggle"
                    aria-expanded={open}
                    aria-controls={`faq-panel-${index}`}
                    onClick={() => setOpenFaq(open ? null : index)}
                  >
                    <span className="faq__question">{item.question}</span>
                    <svg
                      className="faq__chevron"
                      width="18"
                      height="18"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <path
                        d="M6 9l6 6 6-6"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  </button>
                </h4>
                <Collapse open={open}>
                  <p className="faq__answer" id={`faq-panel-${index}`}>
                    {item.answer}
                  </p>
                </Collapse>
              </div>
            );
          })}
        </div>
      </section>

      <p className="rules__sources">
        Источники:{" "}
        <a href="https://investmint.ru/iis3/" target="_blank" rel="noopener noreferrer">
          разбор ИИС-3
        </a>
        ,{" "}
        <a
          href="https://www.nalog.gov.ru/rn26/news/activities_fts/16653428/"
          target="_blank"
          rel="noopener noreferrer"
        >
          ФНС о шкале НДФЛ
        </a>
        . Это не инвестиционная рекомендация.
      </p>
    </article>
  );
}
