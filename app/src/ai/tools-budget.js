// AI tools for Buget (docs/design-buget.md): read-only wrappers over services/budget with `actor` bound.
// No write tools for money. Same visibility split as the platform: totals for everyone, line items only
// for budget.view_details (the service refuses the rest with the route's text).
const budgetSvc = require("../services/budget");
const { BUDGET } = require("../domain/rules");

const MAX = 15;
const nf = new Intl.NumberFormat("ro-RO", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lei = (v) => `${nf.format(v)} RON`;

// `s` = budget.summary
function formatBudgetSummary(s) {
  const b = s.balance;
  const t = s.season_totals;
  const cats = s.categories.filter((c) => c.spent || c.planned || c.budget != null);
  return [
    `Cât mai avem: ${lei(b.available)} (încasat ${lei(b.income)}, cheltuit ${lei(b.paid)}, din toate sezoanele).`,
    b.planned ? `Cheltuieli planificate, încă neplătite: ${lei(b.planned)} → după ele rămân ${lei(b.after_planned)}.` : null,
    `Sezonul ${s.season}: încasat ${lei(t.income)}, cheltuit ${lei(t.spent)}${t.planned ? `, planificat ${lei(t.planned)}` : ""}${t.has_plan ? `, buget ${lei(t.budget)}` : ""}.`,
    cats.length ? "Pe categorii (cheltuit / buget):" : "Nicio cheltuială pe categorii în acest sezon.",
    ...cats.map((c) => `- ${c.label}: ${lei(c.spent)}${c.planned ? ` (+${lei(c.planned)} planificat)` : ""}${c.budget != null ? ` din ${lei(c.budget)}, rămas ${lei(c.remaining)}` : ""}`),
    `Banii se încasează și se plătesc prin ${BUDGET.PARTNER} (${BUDGET.PARTNER_ARTICLE}).`,
  ].filter(Boolean).join("\n");
}

// `list` = budget.listEntries
function formatBudgetEntries(list) {
  if (!list.length) return "Nicio înregistrare în buget pentru filtrul ăsta.";
  const out = list.slice(0, MAX).map((e) => {
    const sum = `${lei(e.amount_ron)}${e.currency !== BUDGET.BASE_CURRENCY ? ` (${nf.format(e.amount)} ${e.currency})` : ""}`;
    return e.kind === "incasare"
      ? `- ${e.date} încasare ${sum} — ${e.source_type_label}: ${e.source_name}${e.sponsor_level ? ` [${e.sponsor_level.label}]` : ""}`
      : `- ${e.date} cheltuială ${sum} — ${e.category_label}: ${e.description}${e.supplier ? ` (${e.supplier})` : ""} [${e.status_label}]${e.reimburse_status ? ` · ${e.reimburse_status_label}: ${e.reimburse_to_name}` : ""}`;
  });
  if (list.length > MAX) out.push(`(+${list.length - MAX} înregistrări; detaliile complete sunt în platformă, la Buget)`);
  return out.join("\n");
}

function build({ tool, z, safe, actor }) {
  return [
    tool(
      "buget_echipa",
      "Bugetul echipei: cât mai avem (sold = încasări − cheltuieli plătite), cât rămâne după cheltuielile planificate și, pe sezonul curent, " +
        "cât s-a cheltuit pe fiecare categorie față de buget. Pentru întrebări ca „câți bani mai avem?” sau „cât am cheltuit pe piese?”.",
      {},
      safe(() => formatBudgetSummary(budgetSvc.summary(actor)))
    ),
    tool(
      "buget_detalii",
      "Înregistrările din bugetul echipei (încasări de la sponsori, cheltuieli cu furnizor, status, decontări), cele mai noi întâi. " +
        "Doar pentru conducere, mentori și cei care se ocupă de finanțare; ceilalți primesc refuzul. " +
        `tip: incasare | cheltuiala. categorie (doar cheltuieli): ${BUDGET.EXPENSE_CATEGORIES.map((c) => `${c.key} (${c.label})`).join(", ")}.`,
      { tip: z.enum(["incasare", "cheltuiala"]).optional(), categorie: z.string().optional() },
      safe(({ tip, categorie }) => formatBudgetEntries(budgetSvc.listEntries(actor, { kind: tip, category: categorie })))
    ),
  ];
}

module.exports = { build, formatBudgetSummary, formatBudgetEntries };
