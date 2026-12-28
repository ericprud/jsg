var Assign = require("./assign.js");
var lint = require("./lint.js");

var OBJ = ">";
var EXP = "="

function Missing (attr, obj) {
  var ret = Error("Expected \"" + attr + "\" in " + obj);
  ret.type = "Missing";
  ret.object = obj;
  ret.attribute = attr;
  return ret;
}

function Unexpected (attr, obj) {
  var ret = Error("Unexpected \"" + attr + "\": \"" + DumpObject(obj[attr]) + "\" in " + DumpObject(obj));
  Error.captureStackTrace(ret, Unexpected);
  ret.type = "Unexpected";
  ret.object = obj;
  ret.attribute = attr;
  return ret;
}
// thrower for inline conditionals
function throwUnexpected (attr, obj) {
  var e = Unexpected(attr, obj);
  Error.captureStackTrace(e, throwUnexpected);
  throw e;
}

var DumpObject = require("util").inspect;

function Expected (attr, value, obj) {
  var msg =
    "Expected \"" + attr + "\"" +
    (value === undefined ? "" : " to match \"" + value + "\"") +
    (!obj ? "" : " in " + DumpObject(obj));
  var ret = Error(msg);
  ret.type = "match";
  ret.object = obj;
  ret.attribute = attr;
  ret.value = DumpObject(value);
  return ret;
}

function ExpectedType (attr, type) {
  var msg =
    "Expected \"" + attr + "\" to be of JSON type \"" + type + "\"";
  var ret = Error(msg);
  ret.type = "unexpectedType";
  ret.attribute = attr;
  ret.type = type;
  return ret;
}

function prepend (errors, prefix) {
  return errors.map(e => {
    e.message = "Testing \"" + prefix + "\": " + e.message;
    return e;
  });
}

function Epsilon (obj) {
  var ret = Expected("expected " + JSON.stringify(elt) + " to be empty.");
  ret.type = "Epsilon";
  ret.object = obj;
  return ret;
}

function NoMatching999 (attr, values, obj) {
  var msg = !obj ?
    "Expected \"" + attr + "\" to equal \"" + value + "\"" :
    "Expected \"" + attr + "\": \"" + obj[attr] + "\" to equal \"" + value + "\" in " + obj;
  var ret = Error(msg);
  ret.type = "NoMatching";
  ret.object = obj;
  ret.attribute = attr;
  ret.value = value;
  return ret;
}

function novel (elt, key, known) {
  return known.indexOf(key) === -1 ? elt[key] : undefined;
}

function reportUnknowns (elt, known) {
  var errors = [];
  var unexpected = known.reduce(function (ret, ob) {
    var i = ret.indexOf(ob);
    if (i !== -1) {
      ret.splice(i, 1);
    }
    return ret;
  }, Object.keys(elt));
  if (unexpected.length !== 0) {
    unexpected.forEach(function (u) {
      errors.push(Unexpected(u, elt));
    });
  }
  return errors;
}

// Writes an expression or type in JSG syntax, for error messages.
function toJSG (expr) {
  function card (c) {
    return !c ? "" : typeof c !== "object" ? c :
      "{" + c.min + (c.max === c.min ? "" : "," + (c.max === "*" ? "" : c.max)) + "}";
  }
  function name (id) {
    return /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(id) ? id : JSON.stringify(id);
  }
  function members (m) {
    return toJSG(m.of) + card(m.card);
  }
  if (typeof expr !== "object")
    return expr;
  switch (expr.type) {
  case "or":
    return expr.exprs.map(toJSG).join(" | ");
  case "reference":
    return expr.id + card(expr.card);
  case "propertyEnumeration":
    return "(" + expr.ids.join("|") + "):" + toJSG(expr.propertyType) + card(expr.card);
  case "property":
    return name(expr.id) + ":" + toJSG(expr.propertyType) + card(expr.card);
  case "nameMatch":
    return expr.from === "." && expr.propertyType === "." && expr.card === "*" ? "..." :
      expr.from + "->" + toJSG(expr.propertyType) + card(expr.card);
  case "propertyList":
    return expr.exprs.map(toJSG).join(" ");
  case "epsilon":
    return "";
  case "typeChoices":
    return "(" + expr.choices.map(toJSG).join("|") + ")";
  case "array":
    return "[" + (expr.seq || [expr]).map(members).join(", ") +
      (expr.includes || []).map(m => " & " + members(m)).join("") + "]";
  case "map":
    return "{" + expr.from + "->" + toJSG(expr.to) + "}";
  case "object":
    return "{" + toJSG(expr.expr) + "}";
  case "kind":
    return "@" + expr.kind;
  case "number":
    return String(expr.value);
  case "range":
    return expr.min + ".." + (expr.max === "*" ? "" : expr.max);
  case "except":
    return toJSG(expr.base) + " - " + toJSG(expr.not);
  case "valueOf":
    return "$" + name(expr.id);
  default: throw Error("toJSG: unknown type: " + expr.type);
  }
}

var LITERALS = { "true": true, "false": false, "null": null };

/** The names in @string etc. that apply to a value: 1 is both @number and @int. */
function kindsOf (elt) {
  return elt === null ? ["null"] :
    elt instanceof Array ? ["array"] :
    typeof elt === "boolean" ? ["bool"] :
    Number.isInteger(elt) ? ["number", "int"] :
    typeof elt === "number" && !Number.isFinite(elt) ? ["number out of range"] : // JSON.parse("1e400")
    [typeof elt];
}

function sameJSON (a, b) {
  if (a === b)
    return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || (a instanceof Array) !== (b instanceof Array))
    return false;
  var keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameJSON(a[k], b[k]));
}

/**
 * options.lint: what to do about definitions that can't be satisfied: "warn" (default) on the console, throw an "error"
 * or "ignore" them. lint(schema) returns them.
 */
function Schema (schema, options) {
  var onProblem = options && options.lint || "warn";
  if (["warn", "error", "ignore"].indexOf(onProblem) === -1)
    throw Error("unexpected value for lint: " + onProblem);
  var problems = onProblem === "ignore" || !schema.map ? [] : lint(schema).map(p => p.id + ": " + p.message);
  if (problems.length && onProblem === "error")
    throw Error(problems.join("\n"));
  problems.forEach(p => console.warn("JSG warning: " + p));
  var names = Assign.namesIn(schema.map || {});
  return {
    validator: function () {
      // The objects being validated, innermost last: { obj, named }.
      var scopes = [];

      // Whether objects match definitions, so that alternatives and assignments don't have to find out again.
      var verdicts = new Map();
      var seen = (obj, defn) => verdicts.has(obj) ? verdicts.get(obj).get(defn) : undefined;
      function remember (obj, defn, ok) {
        if (!verdicts.has(obj)) verdicts.set(obj, new Map());
        verdicts.get(obj).set(defn, ok);
      }
      // How many calls to assignable() are in progress. They need verdicts, not messages.
      var trying = 0;

      function assignable (validator, obj, expr, known) {
        ++trying;
        try {
          return Assign.assignable(schema.map, names, expr, Object.keys(obj), known,
            (key, type) => validator.validateType(obj[key], type, [], "").length === 0,
            (key, name) => validator.validateProductionOrConstant(key, name, [], "").length === 0);
        } finally {
          --trying;
        }
      }

      return {
        normalizeCard: Assign.normalizeCard,

        validateProductionOrConstant: function (elt, ft, known, lead) {
          var _validator = this;
          if (ft[0] === "\"") { // constant value
            if (elt === ft.slice(1, -1)) {
              return [];
            } else {
              return [Expected(elt, ft.slice(1, -1))];
            }
          }
          if (ft === ".")
            return [];
          var refd = schema.map[ft];
          if (refd === undefined) {
            if (ft in LITERALS)
              return elt === LITERALS[ft] ? [] : [Expected(DumpObject(elt), ft)];
            throw Error("no definition for " + JSON.stringify(ft));
          }
          if (refd.type === "object") {
            return this.validateObject(elt, ft, lead);
          } else if (refd.type === "nonObject") {
            return this.validateExpr(elt, refd.expr, known, lead);
          } else if (refd.type === "terminal") {
            if (refd.kind && kindsOf(elt).indexOf(refd.kind) === -1)
              return [ExpectedType(DumpObject(elt), refd.kind)];
            // NAME : @int ; is any integer. Without a kind, a terminal matches the text of any string, number or boolean.
            if (refd.kind && refd.rule === null)
              return [];
            if (Number.isFinite(elt) || typeof elt === "boolean")
              elt = ""+elt; // the canonical text of RFC 8785
            if (typeof elt !== "string")
              return [ExpectedType(DumpObject(elt), "string")]
            if (!elt.match(refd.regexp)) {
              // console.warn("fail", JSON.stringify(elt), refd.id, JSON.stringify(refd.pattern));
              return [Expected(elt, refd.id, elt, "match")];
            }
            return [];
          } else if (refd.type === "array") {
            return this.validateArray(elt, refd, known, lead);
          } else if (refd.type === "map") {
            return this.validateMap(elt, refd, known, lead);
          } else {
            throwUnexpected("type", refd);
          }
        },
        validateType: function (elt, t, known, lead) {
          var _validator = this;
          if (t === ".") {
            return [];
          } else if (typeof t !== "object") {
            return _validator.validateProductionOrConstant(elt, t, known, lead);
          } else if (t.type === "reference") {
            return _validator.validateProductionOrConstant(elt, t.id, known, lead);
          } else if (t.type === "typeChoices") {
            // console.log(t);
            var subKnown;
            var subErrors;
            for (var i = 0; i < t.choices.length; ++i) { // for(;;) for early return
              var disj = t.choices[i];
              subKnown = known.slice();
              subErrors = this.validateType(elt, disj, subKnown, lead);
              if (subErrors.length === 0) {
                return [];
              }
            }
            return [Error("validateType: no matching choice testing " + JSON.stringify(elt) + " against " + t.choices.map(toJSG).join("|"))];
          } else if (t.type === "array") {
            return _validator.validateArray(elt, t, known, lead);
          } else if (t.type === "map") {
            return _validator.validateMap(elt, t, known, lead);
          } else if (t.type === "object") {
            return _validator.validateObjectDefn(elt, t, undefined, lead);
          } else if (t.type === "kind") {
            return kindsOf(elt).indexOf(t.kind) === -1 ? [ExpectedType(DumpObject(elt), t.kind)] : [];
          } else if (t.type === "number") {
            return elt === t.value ? [] : [Expected(DumpObject(elt), t.value)];
          } else if (t.type === "range") {
            return Number.isInteger(elt) && elt >= t.min && (t.max === "*" || elt <= t.max) ? [] :
              [Expected(DumpObject(elt), toJSG(t))];
          } else if (t.type === "except") {
            var baseErrors = _validator.validateType(elt, t.base, known, lead);
            return baseErrors.length ? baseErrors :
              _validator.validateType(elt, t.not, known.slice(), lead).length ? [] :
              [Expected(DumpObject(elt), toJSG(t))];
          } else if (t.type === "valueOf") {
            var scope = scopes[scopes.length - 1];
            if (!scope)
              throw Error(toJSG(t) + " is not inside an object");
            return !Object.prototype.hasOwnProperty.call(scope.obj, t.id) ? [Missing(t.id, DumpObject(scope.obj))] :
              sameJSON(elt, scope.obj[t.id]) ? [] :
              [Expected(DumpObject(elt), toJSG(t) + " (" + DumpObject(scope.obj[t.id]) + ")")];
          } else {
            throwUnexpected("type", t);
          }
        },
        checkLength: function (n, c) {
          var card = this.normalizeCard(c);
          return n < card.min ? [Error("validateType: array too short: expected at least " + card.min + ", saw: " + n)] :
            n > card.max ? [Error("validateType: array too long: expected up to " + card.max + ", saw: " + n)] :
            [];
        },
        /** [ A* ], [ A, B+ ] and [ A* & B{1} ] */
        validateArray: function (elt, t, known, lead) {
          var _validator = this;
          if (!(elt instanceof Array))
            return [Error("element "+ JSON.stringify(elt) +" expected to be an array")];
          var errors = t.seq ? this.validateSequence(elt, t, known, lead) :
            elt.reduce(function (ret, e) {
              return ret.concat(_validator.validateExpr(e, t.of, known, lead+EXP));
            }, t.card ? this.checkLength(elt.length, t.card) : []);
          (t.includes || []).forEach(function (part) {
            var card = _validator.normalizeCard(part.card || "+");
            var n = elt.filter(function (e) {
              return _validator.validateExpr(e, part.of, known.slice(), lead+EXP).length === 0;
            }).length;
            if (n < card.min || n > card.max)
              errors.push(Error("Expected " + (n < card.min ? "at least " + card.min : "at most " + card.max) +
                                " array members to match " + toJSG(part.of) + ", saw: " + n));
          });
          return errors;
        },
        /** Each part takes as many members as it can, and gives some back if the rest then fails. */
        validateSequence: function (elt, t, known, lead) {
          var _validator = this;
          var furthest = { at: -1 };
          function fail (at, errors) {
            if (at > furthest.at)
              furthest = { at: at, errors: errors };
            return false;
          }
          function match (part, at) {
            if (part === t.seq.length)
              return at === elt.length || fail(at, [Error("Unexpected array member " + at + ": " + DumpObject(elt[at]))]);
            var card = _validator.normalizeCard(t.seq[part].card);
            var n = 0;
            for (; n < card.max && at + n < elt.length; ++n) {
              var errors = _validator.validateExpr(elt[at + n], t.seq[part].of, known.slice(), lead+EXP);
              if (errors.length) {
                fail(at + n, prepend(errors, "array member " + (at + n)));
                break;
              }
            }
            if (n < card.min)
              fail(at + n, [Error("Expected array member " + (at + n) + " to match " + toJSG(t.seq[part].of))]);
            for (; n >= card.min; --n)
              if (match(part + 1, at + n))
                return true;
            return false;
          }
          return match(0, 0) ? [] : furthest.errors;
        },
        validateMap: function (elt, t, known, lead) {
          var _validator = this;
          if (kindsOf(elt)[0] !== "object")
            return [ExpectedType(DumpObject(elt), "object")];
          return Object.keys(elt).reduce(function (ret, from) {
            return ret.concat(_validator.validateProductionOrConstant(from, t.from, known, lead+EXP)).
              concat(_validator.validateExpr(elt[from], t.to, known, lead+EXP));
          }, []);
        },
        /** NAME -> type: applies to properties that the object's definition does not name. */
        validateNameMatch: function (elt, expr, known, lead) {
          var _validator = this;
          var named = scopes[scopes.length - 1].named;
          var card = this.normalizeCard(expr.card);
          var matched = Object.keys(elt).filter(function (key) {
            return known.indexOf(key) === -1 && !named.has(key) &&
              _validator.validateProductionOrConstant(key, expr.from, [], lead).length === 0;
          });
          var errors = matched.length < card.min || matched.length > card.max ?
              [Error("Expected " + (matched.length < card.min ? "at least " + card.min : "at most " + card.max) +
                     " properties to match " + toJSG(expr) + ", saw: " + matched.length)] : [];
          matched.forEach(function (key) {
            known.push(key);
            errors = errors.concat(prepend(_validator.validateType(elt[key], expr.propertyType, [], lead), key));
          });
          return errors;
        },
        validateProperty: function (elt, prop, known, lead, propName) {
          if (prop.type === "epsilon") {
            return elt === undefined ? [] : [Unexpected(propName, elt)];
          }
          if (elt === undefined) {
            if (false && prop.card === "?") {
              return [];
            } else {
              return [Expected(propName, undefined, elt)];
            }
          }
          known.push(propName);
          return this.validateType(elt, prop.propertyType, known, lead, propName);
        },
        validatePropertyEnumeration: function (elt, prop, known, lead) {
            var subKnown;
            var subErrors;
            for (var i = 0; i < prop.ids.length; ++i) { // for(;;) for early return
              var disj = prop.ids[i];
              subKnown = known.slice();
              subErrors = this.validateProperty(novel(elt, disj, known), prop, subKnown, lead, disj);
              if (subErrors.length === 0) {
                known.push(disj);
                return [];
              }
            }
            prop.ids.forEach(id => { if (id in elt && known.indexOf(id) === -1) known.push(id); });
            return [Error("No matching enum testing " + JSON.stringify(elt) + " against " + JSON.stringify(prop))];
        },
        validateReference: function (elt, nob, known, lead) {
          return prepend(this.validateProductionOrConstant(elt, nob.id, known, lead), nob.id);
        },
        validatePropertyList: function (elt, list, known, lead) {
          var _validator = this;
          var errors = [];
          list.forEach(function (li) {
            errors = errors.concat(prepend(_validator.validateExpr(elt, li, known, lead+EXP), li.id));
            // console.log(lead, "T      choice testing ", elt, " for ", li);
            // var t = _validator.validateExpr(elt, li, known, lead+EXP);
            // var disposition = t.length === 0 ? "PASSED" : "FAILED";
            // console.log(lead, disposition, " choice testing ", elt, " for ", li, " yielded ", t);
            // errors = errors.concat(t);
          });
          return errors;
        },
        validateEpsilon: function (ep) {
          return "<span class=\"comment\">/* empty */</span>";
        },
        validateExpr: function (elt, expr, known, lead) {
          var _validator = this;
          // console.log(lead, expr);

          function testCard (test) {
            var matched = 0;
            var lastErrors;
            var lastKnown;
            var card = _validator.normalizeCard(expr.card);
            do {
              lastKnown = known.length;
              lastErrors = test();
              if (known.length !== lastKnown) {
                ++matched;
              }
            } while (matched < card.max && known.length !== lastKnown && lastErrors.length === 0);
            if (known.length !== lastKnown && lastErrors.length) {
              return lastErrors;
            }
            var errors = [];
            if (card.min === 1 && card.max === 1)
              errors = errors.concat(lastErrors)
            else if (matched < card.min)
              errors.push(Error("too few (" + matched + ") matching " + JSON.stringify(expr)));
            else if (matched > card.max)
              errors.push(Error("too many (" + matched + ") matching " + JSON.stringify(expr)));
            return errors;
          }

          switch (expr.type) {
            // reference, property and propertyEnumeration can have a cardinality
          case "reference":
            return testCard(function () {
              return _validator.validateReference(elt, expr, known, lead+EXP);
            });

          case "property":
//                known.push(expr.id);
            return testCard(function () {
              if (expr.id in elt && known.indexOf(expr.id) !== -1)
                return [Error("Expected \"" + expr.id + "\", but something else in the definition has used it")];
              return _validator.validateProperty(novel(elt, expr.id, known), expr, known, lead, expr.id);
            });

          case "propertyEnumeration":
            return testCard(function () {
              return _validator.validatePropertyEnumeration(elt, expr, known, lead+EXP);
            });

          case "nameMatch":
            return _validator.validateNameMatch(elt, expr, known, lead);

          case "propertyList":
            return _validator.validatePropertyList(elt, expr.exprs, known, lead);

          case "or":
            var subKnown;
            var subErrors = [];
            for (var i = 0; i < expr.exprs.length; ++i) { // for(;;) for early return
              var disj = expr.exprs[i];
              subKnown = known.slice();
              subErrors.push(_validator.validateExpr(elt, disj, subKnown, lead));
              if (subErrors.slice(-1)[0].length === 0) {
                subKnown.slice(known.length).forEach(function (i) { known.push(i); }) // concatonate into existing array.
                return [];
              }
            }
            return [Error("No matching disjunction testing " + JSON.stringify(elt) +
                          " against " + toJSG(expr) + "\n" +
                          subErrors.map(function (errors) {
                            return errors.map(function (e) {
                              return e.message.split(/\n/).map(function (s) {
                                return "│ " + s;
                              }).join("\n");
                            }).join(",\n");
                          }).join("\n├──────\n") +
                          "\n└──────")];

          case "epsilon":
            known.push(expr.id) // !!! nuke?
            return reportUnknowns(elt, known);

          default: // a type instead of a set of properties
            return _validator.validateType(elt, expr, known, lead);
          }
        },
        validateObject: function (elt, as, leadp) {
          return this.validateObjectDefn(elt, schema.map[as], as, leadp);
        },
        /** `as` is undefined for an object that is defined inline, which .TYPE can't apply to. */
        validateObjectDefn: function (elt, defn, as, leadp) {
          var _validator = this;
          var errors = [];
          function expect(val, testStr) {// console.log(val, testStr);
            if (!val)
              errors.push(testStr);
          }
          var lead = leadp + as+OBJ;
          if (kindsOf(elt)[0] !== "object")
            return [ExpectedType(DumpObject(elt), "object")]
          var verdict = seen(elt, defn);
          if (verdict === true)
            return [];
          if (verdict === false && trying)
            return [Error("Expected " + DumpObject(elt) + " to match " + as)];
          var known = schema.ignore ? schema.ignore.slice() : [];
          expect(defn.type === "object", `${DumpObject(defn.type)} === "object"`);
          if (as !== undefined && schema.discriminator && schema.discriminator.undiscriminated.indexOf(as) === -1) {
            expect(schema.discriminator.property in elt, `discriminator (.TYPE) in ${DumpObject(elt)}`);
            if (elt[schema.discriminator.property] !== as) { if (as === "ObjectLiteral") console.warn("HERE", as, schema.discriminator.undiscriminated, schema.discriminator.undiscriminated.indexOf(as)); return [Expected(schema.discriminator.property, as, elt)]; }
            known.push(schema.discriminator.property);
          }
          var given = known.slice();
          scopes.push({ obj: elt, named: names(defn.expr) });
          try {
            // Each member takes the first properties it can. If that fails, see if there's another way to assign them. If
            // there isn't, these errors are the simplest explanation.
            errors = errors.concat(this.validateExpr(elt, defn.expr, known, lead));
            errors = errors.concat(reportUnknowns(elt, known));
            if (errors.length && verdict === undefined) {
              var found = assignable(this, elt, defn.expr, given);
              if (found === undefined)
                errors.push(Error("Gave up looking for another way to assign the properties of " + DumpObject(elt)));
              else if (found)
                errors = [];
            }
          } finally {
            scopes.pop();
          }
          // console.log(lead, "known:", known);
          // console.log(lead, "shown:", Object.keys(elt));
          remember(elt, defn, errors.length === 0);
          return errors;
        },
        validate: function (elt) {
          // return this.validateObject(elt, schema.start, "");
          scopes = [];
          verdicts.clear();
          return this.validateProductionOrConstant(elt, schema.start, [], "");
        }
      };
    },
    jsonSerializer: function (options) {
      var ret = [];
      function prop (p) {
        return "\""+p+"\"";
      }
      function simple (pz, obj, prefix) {
        if (pz.constructor !== Array)
          pz = [pz];
        var pushme = [];
        pz.forEach(p => {
          if (p in obj)
            pushme.push(prop(p) + ":" + JSON.stringify(obj[p]) + ",");
        });
        if (pushme.length)
          ret.push((prefix ? prefix : "") + pushme.join(""));
      }
      return {
        serialize: function () {
          // return JSON.stringify(schema);
          simple(["type", "discriminator", "ignore"], schema); // !! discriminator is not simple.
          simple("order", schema);
          ret.push(prop("map") + ":{");
          Object.keys(schema.map).forEach(label => {
            var dfn = schema.map[label];
            simple(["id", "type"], dfn, "  "+prop(label)+":{");
            switch (dfn.type) {
            case "object":
              dumpExpr(dfn.expr);
              break;
            case "nonObject":
              break;
            case "terminal":
              break;
            default:
              throw Error("unexpected type \""+dfn.type+"\" in map");
            }
            function dumpExpr (expr) {
              switch (expr.type) {
              case "Epsilon":
                var lastline = ret[ret.length-1];
                ret[ret.length-1] = lastline.spice(0, -1);
                break;
              }
            }
            ret.push("  }");
          });
          ret.push("}");
          return "{\n  " + ret.join("\n  ") + "\n}";
        }
      };
    },
    htmlSerializer: function (options) {
      function extend (base) {
        if (!base) base = {};
        for (var i = 1, l = arguments.length, arg; i < l && (arg = arguments[i] || {}); i++)
          for (var name in arg)
            base[name] = arg[name];
        return base;
      }

      function normalizeCard (card) {
        return typeof card === "object" ? "{" + card.min + "," + (card.max === "*" ? "" : card.max) + "}" : card;
      }

      function asText (expr) {
        return "<code>" + toJSG(expr).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;") + "</code>";
      }

      options = extend({ wrap: 80, descriptions: false, examples: false }, options);
      function aan (s, cls) { // return: a str or an str
        return ("aeiou".indexOf(s[0]) === -1 ? "A " : "An ") + "<span class=\""+cls+"\">" + s + "</span> ";
      }

      return {
        serializeProductionOrConstant: function (ft) {
          if (ft[0] === "\"") {
            return "<span class=\"literal\">"+ft+"</span>";
          }
          var refd = schema.map[ft];
          if (!refd) // . or true, false, null
            return "<span class=\"literal\">"+ft+"</span>";
          var dt =
            refd.type === "object" ? "objref" :
            refd.type === "nonObject" ? "nobref" :
            refd.type === "terminal" ? "trmref" :
            "nobref"; // array or map
          var anchor = refd.type === "nonObject" ? "#dfn-" + ft : "#dfn-" + ft;
          var card = refd.card ? normalizeCard(refd.card) : ''
          return "<a class=\"" + dt + "\" href=\"" + anchor + "\">" + ft + card + "</a>";
        },
        describeProductionOrConstant: function (ft) {
          if (ft[0] === "\"") {
            return "<span class=\"literal\">"+ft+"</span>";
          }
          var refd = schema.map[ft];
          if (!refd) // . or true, false, null
            return "<span class=\"literal\">"+ft+"</span>";
          var dt =
            refd.type === "object" ? "objref" :
            refd.type === "nonObject" ? "nobref" :
            refd.type === "terminal" ? "trmref" :
            "nobref"; // array or map
          var anchor = refd.type === "nonObject" ? "#dfn-" + ft : "#dfn-" + ft;
          var card = refd.card ? normalizeCard(refd.card) : ''
          return "<a class=\"" + dt + "\" href=\"" + anchor + "\">" + ft + card + "</a>";
        },
        serializeType: function (t) {
          var _htmlSerializer = this;
          if (typeof t !== "object")
            return _htmlSerializer.serializeProductionOrConstant(t);
          if (t.type === "reference")
            return _htmlSerializer.serializeProductionOrConstant(t.id);
          if (t.type === "typeChoices")
            return "(" + t.choices.map(function (ti) {
              return _htmlSerializer.serializeProductionOrConstant(ti);
            }).join(" | ") + ")";
          if (t.type === "array" && !t.seq && !t.includes && t.of.type)
            return "[" + _htmlSerializer.serializeExpr(t.of) + normalizeCard(t.card) + "]";
          if (t.type === "map")
            return "{" + _htmlSerializer.serializeProductionOrConstant(t.from) + "-&gt;" + _htmlSerializer.serializeExpr(t.to) + "}";
          return asText(t);
        },
        describeType: function (t) {
          var _htmlSerializer = this;
          if (typeof t !== "object")
            return _htmlSerializer.describeProductionOrConstant(t);
          if (t.type === "typeChoices")
            return "(" + t.choices.map(function (ti) {
              return _htmlSerializer.describeProductionOrConstant(ti);
            }).join(" | ") + ")";
          if (t.type === "array" && !t.seq && !t.includes && typeof t.of !== "object")
            return "a list of " + _htmlSerializer.describeProductionOrConstant(t.of) + "s";
          if (t.type === "map")
            return "a map from " + _htmlSerializer.describeProductionOrConstant(t.from) + " to " + _htmlSerializer.describeProductionOrConstant(t.to) + "";
          return asText(t);
        },
        serializeProperty: function (prop) {
          return "<span class=\"param\">" + prop.id + "</span>:" + this.serializeType(prop.propertyType) + prop.card;
        },
        cardWords: function (card) {
          return card === "?" ? "an optional " : card === "*" ? "any number of " : "";
        },
        describeProperty: function (prop) {
          return "<code>" + prop.id + "</code>: " + this.cardWords(prop.card) + this.describeType(prop.propertyType);
        },
        serializePropertyEnumeration: function (prop) {
          return "("+prop.ids.
            map(function (s) { return "<span class=\"param\">\""+s+"\"</span>"; }).
            join("|")+")" + ":" + this.serializeType(prop.propertyType) + prop.card;
        },
        describePropertyEnumeration: function (prop) {
          return this.cardWords(prop.card) + "one of ("+prop.ids.
            // map(function (s) { return "<span class=\"literal\">\""+s+"\"</span>"; }).
            join(", ")+")" + ":" + this.describeType(prop.propertyType);
        },
        serializeReference: function (ref) {
          return this.serializeProductionOrConstant(ref.id) + ref.card;
        },
        describeReference: function (ref) {
          return this.describeProductionOrConstant(ref.id) + ref.card;
        },
        serializePropertyList: function (list) {
          var _htmlSerializer = this;
          return list.map(function (li) {
            return _htmlSerializer.serializeExpr(li);
          }).join(" ");
        },
        describePropertyList: function (list) {
          var _htmlSerializer = this;
          return list.map(function (li, ord, l) {
            return (ord === 0 ? "" : ord === l.length-1 ? ", and " : ", ") +  _htmlSerializer.describeExpr(li);
          }).join("");
        },
        serializeOr: function (expr) {
          var _htmlSerializer = this;
          return expr.exprs.map(function (oi) {
            return _htmlSerializer.serializeExpr(oi);
          }).join(" | ");
        },
        describeOr: function (expr) {
          var _htmlSerializer = this;
          return "either:" + expr.exprs.map(function (oi) { // @@@ add multi-line
            return "<br /> ‣ " + _htmlSerializer.describeExpr(oi);
          }).join("");
        },
        serializeEpsilon: function (ep) {
          return "<span class=\"comment\">/* empty */</span>";
        },
        describeEpsilon: function (ep) {
          return "no additional properties";
        },
        serializeExpr: function (expr, outer) {
          var _htmlSerializer = this;
          return expr.type === "reference" ? this.serializeReference(expr) :
            expr.type === "property" ? this.serializeProperty (expr) :
            expr.type === "propertyEnumeration" ? this.serializePropertyEnumeration(expr) :
            expr.type === "propertyList" ? this.serializePropertyList (expr.exprs) :
            expr.type === "or" ? (outer ? "" : "(") + this.serializeOr(expr) + (outer ? "" : ")") :
            expr.type === "epsilon" ? this.serializeEpsilon (expr) :
            asText(expr);
        },
        describeExpr: function (expr, outer) {
          var _htmlDescriber = this;
          return expr.type === "reference" ? this.describeReference(expr) :
            expr.type === "property" ? this.describeProperty (expr) :
            expr.type === "propertyEnumeration" ? this.describePropertyEnumeration(expr) :
            expr.type === "propertyList" ? this.describePropertyList (expr.exprs) :
            expr.type === "or" ? (outer ? "" : "(") + this.describeOr(expr) + (outer ? "" : ")") :
            expr.type === "epsilon" ? this.describeEpsilon (expr) :
            asText(expr);
        },
        serialize: function () {
          var _htmlSerializer = this;
          var needTerminalsHeading = true;
          var ret = schema.order.map(function (id) {
            var production = schema.map[id];
            var example = "";
            if (options.examples) {
              if (production.id in options.examples) {
                example = "<tr class=\"example\"><td></td><td class=\"example\" colspan=\"2\">"+options.examples[production.id]+"</td></tr>\n";
              } else {
                console.warn("no example for " + production.id);
              }
            }
            if (production.type === "object" || production.type === "nonObject") {
              var x = production.type === "object" ?
              { cls: "obj", open: "{", close: "}",  ishas: "has a <code>type</code>: <span class=\"literal\">\""+production.id+"\"</span>, " } :
              { cls: "nob", open: "=", close: ";", ishas: "is " };
              var description = options.descriptions ? "<tr class=\"description\"><th></th><td class=\"description\" colspan=\"2\">"+aan(production.id, x.cls)+x.ishas+_htmlSerializer.describeExpr(production.expr, true)+".</td></tr>\n" : "";
              var t = "<tr class=\""+x.cls+"\"><th id=\"dfn-" + production.id + "\" class=\""+x.cls+"\">" + production.id + "</th><td>" + x.open + "</td><td>" + _htmlSerializer.serializeExpr(production.expr, true) + " " + x.close + "</td></tr>\n";
              if (production.expr.type !== "or" || t.replace(/<\/?([a-z][a-z0-9]*)\b[^>]*>/gi, "").length < options.wrap) {
                return t + description + example;
              }
              var rows = production.expr.exprs;
              var rowspan = " rowspan=\"" + rows.length + "\"";
              return "<tr class=\""+x.cls+"\"><th id=\"dfn-" + production.id + "\" class=\""+x.cls+"\">" + production.id + "</th><td>" + x.open + "</td><td>" + _htmlSerializer.serializeExpr(rows[0]) + " " + x.close + "</td></tr>\n" +
                rows.slice(1).map(function (r, ord) {
                  var semi = ord === rows.length - 2 ? " ;" : "";
                  return "    <tr><th></th><td>|</td><td>" + _htmlSerializer.serializeExpr(r) + semi + "</td></tr>\n"
                }).join("") + description + example;
            } else if (production.type === "terminal") {
              var heading = "";
              if (needTerminalsHeading) {
                heading = "<tr><th></th><th colspan=\"2\" style=\"text-align: left;\">Terminals</th></tr>\n";
                needTerminalsHeading = false;
              }
              return heading + "<tr class=\"trm\"><th id=\"dfn-"+production.id+"\" class=\"trm\">" + production.id + "</th><td>:</td><td>" + production.regexp + "</td></tr>\n" + example;
            } else {
              return "<tr class=\"nob\"><th id=\"dfn-" + production.id + "\" class=\"nob\">" + production.id + "</th><td></td><td>" + asText(production) + "</td></tr>\n" + example;
            }
          }).map(function (s) { return "  " + s; });
          return "<table>\n" + ret.join("") + "</table>\n";
        }
      };
    }
  };
}

if (typeof require !== 'undefined' && typeof exports !== 'undefined') {
  module.exports = Schema;
}


