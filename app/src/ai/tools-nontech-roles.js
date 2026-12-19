// AI tools for the Non-Tehnic teams and roles: read-only (choosing stays in the platform). Thin wrappers over
// services/nontech-roles (docs/design-roluri-nontehnic.md §7).
const roles = require("../services/nontech-roles");
const { formatNontechRole, formatNontechRoster } = require("./format");

function build({ tool, z, safe, actor }) {
  return [
    tool(
      "rolul_meu_nontehnic",
      "Echipa și rolul celui care scrie în Departamentul Non-Tehnic (ex. „ce rol am?”): echipa, rolul principal și secundar, " +
        "ce face, livrabilul, premiul FTC, dacă e coordonator sau responsabil de domeniu.",
      {},
      safe(() => formatNontechRole(roles.roleOf(actor, actor.id)))
    ),
    tool(
      "echipa_nontehnic",
      "Cine e în echipele Departamentului Non-Tehnic (Parteneriate & Finanțare, Media & Brand, Documentare & Portofoliu, " +
        "Outreach & Comunitate): membri cu rolurile lor, coordonatorul, responsabilii de domeniu. `echipa` (opțional): numele " +
        "echipei sau al unui rol (ex. „Media”, „social media”); fără el, toate echipele.",
      { echipa: z.string().optional() },
      safe(({ echipa }) => formatNontechRoster(roles.roster(actor, { team: echipa })))
    ),
  ];
}

module.exports = { build };
