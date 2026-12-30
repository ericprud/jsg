/**
 * Finds definitions that nothing can satisfy, cardinalities that can't have the effect that they suggest, and definitions
 * and directives that others hide.
 */
var Assign = require("./assign.js");

function cardText (card) {
  if (card.max === Infinity) return card.min === 0 ? "*" : card.min === 1 ? "+" : "{" + card.min + ",}";
  return card.min === card.max ? "{" + card.min + "}" : "{" + card.min + "," + card.max + "}";
}

/** The strings that a terminal matches, or null if they're not just a few quoted strings. */
function wordsIn (map, id) {
  function words (t) {
    if (!t) return [""];
    switch (t.type) {
    case "literal": return [t.val];
    case "reference": return map[t.ref] ? words(map[t.ref].rule) : null;
    case "alt":
      var alternatives = t.elts.map(words);
      return alternatives.includes(null) ? null : alternatives.flat();
    case "seq":
      return t.elts.map(words).reduce((all, next) => all && next && all.length * next.length <= 1000 ?
        all.flatMap(a => next.map(b => a + b)) : null, [""]);
    case "rept":
      var once = t.count === "?" ? words(t.term) : null;
      return once && [""].concat(once);
    default: return null;
    }
  }
  return map[id] && map[id].type === "terminal" && !map[id].kind ? words(map[id].rule) : null;
}

/** Returns [{ id: name of a definition or directive, message }] */
module.exports = function lint (schema) {
  var map = schema.map;
  var names = Assign.namesIn(map);
  var problems = (schema.problems || []).slice(); // the parser found these while importing

  function patternsIn (e, visited) {
    switch (e.type) {
    case "nameMatch": return [e];
    case "propertyList":
    case "or": return e.exprs.flatMap(x => patternsIn(x, visited));
    case "reference":
      if (!map[e.id] || map[e.id].type !== "nonObject" || visited.has(e.id)) return [];
      visited.add(e.id);
      return patternsIn(map[e.id].expr, visited);
    default: return [];
    }
  }

  function lintObject (expr, report) {
    var mentioned = names(expr);
    if (Assign.assignable(map, names, expr, [...mentioned], []) === false)
      report("can't be satisfied: it needs more properties than it has different names for");
    patternsIn(expr, new Set()).forEach(e => {
      var words = wordsIn(map, e.from);
      if (words === null) return;
      var free = new Set(words.filter(w => !mentioned.has(w))).size;
      var min = Assign.normalizeCard(e.card).min;
      if (free < min)
        report(e.from + "-> can't be satisfied: it needs " + min + " properties, but matches " + free +
               (free === 1 ? " name" : " names") + " that the object doesn't mention");
    });
  }

  function visit (e, report) {
    if (!e || typeof e !== "object") return;
    if (e.type === "object")
      lintObject(e.expr, report);
    if (e.type === "property") {
      var card = Assign.normalizeCard(e.card);
      if (card.max > 1)
        report(e.id + " has cardinality " + cardText(card) + ", but an object can't repeat a property. For an array, use " +
               e.id + ":[..." + cardText(card) + "]");
    }
    Object.keys(e).forEach(k => {
      if (k !== "card" && k !== "regexp" && k !== "rule") visit(e[k], report);
    });
  }

  Object.keys(map).forEach(id => {
    if (map[id].type !== "terminal")
      visit(map[id], message => problems.push({ id: id, message: message }));
  });
  return problems;
};
