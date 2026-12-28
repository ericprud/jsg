/** Which properties of an object go with which members of its definition. */

// Give up after this many partial assignments. Only names that several members can take add to them.
var LIMIT = 100000;

function normalizeCard (card) {
  switch (card) {
  case "": return { min: 1, max: 1 };
  case "?": return { min: 0, max: 1 };
  case "*": return { min: 0, max: Infinity };
  case "+": return { min: 1, max: Infinity };
  }
  if (typeof card !== "object") throw Error("unexpected cardinality: " + card);
  return { min: Number(card.min), max: card.max === "" || card.max === "*" ? Infinity : Number(card.max) };
}

/** Returns a function from an expression to the set of property names that it mentions. */
function namesIn (map) {
  var cache = new WeakMap();
  function add (expr, names, visited) {
    switch (expr.type) {
    case "property": names.add(expr.id); break;
    case "propertyEnumeration": expr.ids.forEach(id => names.add(id)); break;
    case "propertyList":
    case "or": expr.exprs.forEach(e => add(e, names, visited)); break;
    case "reference":
      var refd = map[expr.id];
      if (refd && refd.type === "nonObject" && !visited.has(expr.id)) {
        visited.add(expr.id);
        add(refd.expr, names, visited);
      }
    }
    return names;
  }
  return function (expr) {
    if (!cache.has(expr)) cache.set(expr, add(expr, new Set(), new Set()));
    return cache.get(expr);
  };
}

/**
 * Try every way to assign keys to the members of expr. A name pattern doesn't have a choice: it takes all the keys that
 * it matches, unless expr mentions them or an earlier pattern took them.
 *
 * names: a function from namesIn()
 * known: keys that are already accounted for
 * accepts(key, type): whether a key's value matches a type
 * matches(key, name): whether a key matches the terminal in a name pattern
 *
 * Returns whether all the keys can be assigned, or undefined after giving up. Without accepts, it is instead whether the
 * members can get the keys that they need, if any keys are left over and any value will do.
 */
function assignable (map, names, expr, keys, known, accepts, matches) {
  // Sets of keys are bit masks. A state is the set that has been assigned so far.
  var bits = new Map(keys.map((key, i) => [key, 1n << BigInt(i)]));
  var all = (1n << BigInt(keys.length)) - 1n;
  var maskOf = set => [...set].reduce((mask, name) => mask | (bits.get(name) || 0n), 0n);
  var mentioned = names(expr);
  var verdicts = new Map();
  var work = 0;

  function ok (key, type) {
    if (!accepts) return true;
    if (!verdicts.has(type)) verdicts.set(type, new Map());
    var known = verdicts.get(type);
    if (!known.has(key)) known.set(key, accepts(key, type));
    return known.get(key);
  }

  /** Apply e as often as its cardinality allows. elsewhere has the keys that other members could take. */
  function repeat (e, states, elsewhere, once) {
    var card = normalizeCard(e.card);
    // Without accepts, there's no need to take more than e has to, or than a repetition of what contains it has to
    var max = accepts ? card.max : Math.max(card.min, Math.min(card.max, 1));
    var could = maskOf(names(e));
    var must = accepts ? could & ~elsewhere : 0n;       // No other member can take these
    var results = new Set(card.min === 0 ? states : []);
    for (var n = 1; n <= max && states.size; ++n) {
      var next = new Set();
      states.forEach(state => {
        var first = must & ~state;
        first &= -first;                                // Order doesn't matter, so take these from first to last
        once(state, max > 1 ? elsewhere | could : elsewhere).forEach(s => {
          // Repeating something that takes nothing gets nowhere
          if ((s !== state || card.min === 1 && card.max === 1) && (s & first) === first)
            next.add(s);
        });
      });
      states = next;
      if ((work += states.size) > LIMIT) throw LIMIT;
      if (n >= card.min) states.forEach(s => results.add(s));
    }
    return new Set([...results].filter(s => (must & ~s) === 0n));
  }

  function walk (e, states, elsewhere) {
    switch (e.type) {
    case "property":
    case "propertyEnumeration":
      return repeat(e, states, elsewhere, state => (e.ids || [e.id])
        .filter(id => bits.has(id) && !(state & bits.get(id)) && ok(id, e.propertyType))
        .map(id => state | bits.get(id)));
    case "reference":
      if (!map[e.id] || map[e.id].type !== "nonObject") return states;
      return repeat(e, states, elsewhere, (state, others) => walk(map[e.id].expr, new Set([state]), others));
    case "propertyList":
      return e.exprs.reduce((s, member) => walk(member, s, e.exprs.reduce((mask, other) =>
        other === member ? mask : mask | maskOf(names(other)), elsewhere)), states);
    case "or":
      return new Set(e.exprs.flatMap(alternative => [...walk(alternative, states, elsewhere)]));
    case "nameMatch":
      if (!accepts) return states;
      var card = normalizeCard(e.card);
      return new Set([...states].flatMap(state => {
        var found = keys.filter(k => !(state & bits.get(k)) && !mentioned.has(k) && matches(k, e.from));
        return found.length >= card.min && found.length <= card.max && found.every(k => ok(k, e.propertyType)) ?
          [state | maskOf(found)] : [];
      }));
    default:
      return states;
    }
  }

  try {
    var results = walk(expr, new Set([maskOf(known)]), 0n);
    return accepts ? results.has(all) : results.size > 0;
  } catch (e) {
    if (e === LIMIT) return undefined;
    throw e;
  }
}

module.exports = { assignable: assignable, namesIn: namesIn, normalizeCard: normalizeCard };
