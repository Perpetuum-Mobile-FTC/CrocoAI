// AI tool for behaviours: only the writer's own (recording stays in the platform). Thin wrapper over services/behaviors.
const behaviorsSvc = require("../services/behaviors");
const { formatBehaviors } = require("./format");

// build({ tool, z, safe, actor }) -> array of tool definitions
function build({ tool, safe, actor }) {
  return [
    tool(
      "comportamentele_mele",
      "Comportamentele pozitive și negative înregistrate de conducere pentru cel care scrie: totalul pe sezon și ultimele 10, cu notă, autor și dată. Nu sunt sancțiuni.",
      {},
      safe(() => formatBehaviors(behaviorsSvc.listFor(actor, actor.id)))
    ),
  ];
}

module.exports = { build };
