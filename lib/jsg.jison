%{
  function makeGrammar (directives, decls, yy) {
    var refs = directives.imports || [];
    delete directives.imports;
    if (yy.importsOnly) return refs;

    var m = { };
    var o = [ ];
    var duplicates = []; // [{ id, url }]
    // Different definitions of the same name, by name: [{ elt, url }]. The first is used.
    var versions = {};
    decls.forEach(function (elt) {
      if (own(m, elt.id))
        duplicates.push({ id: elt.id, url: yy.importing && yy.url });
      else
        o.push(elt.id);
      m[elt.id] = elt;
      versions[elt.id] = [{ elt: elt, url: yy.url }];
    });

    // Local definitions come first, so one of them is the start, and win.
    var local = extend({}, m);
    var ignored = []; // directives of imported schemas: [{ directives, url }]
    refs.forEach(ref => {
      var imported = importGrammar(ref, yy);
      duplicates = duplicates.concat(imported.duplicates);
      ignored = ignored.concat(imported.ignored);
      imported.order.filter(id => !own(local, id)).forEach(id => {
        if (!own(m, id)) {
          m[id] = imported.map[id];
          o.push(id);
          versions[id] = [];
        }
        imported.versions[id].forEach(v => {
          if (!versions[id].some(known => sameDefinition(known.elt, v.elt)))
            versions[id].push(v);
        });
      });
    });

    o.forEach(id => {
      if (m[id].type === "terminal")
        compileRegexp(m[id], m);
    });
    if (yy.importing)
      return { order: o, map: m, versions: versions, duplicates: duplicates,
               ignored: [{ directives: directives, url: yy.url }].concat(ignored) };
    var ret = extend(directives, { start: o[0], order: o, type: "schema", map: m });
    var problems = importProblems(ret, versions, duplicates, ignored);
    if (problems.length)
      ret.problems = problems; // for lint
    return ret;
  }

  function own (obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function sameDefinition (a, b) {
    function text (elt) {
      return JSON.stringify(elt, (key, value) => key === "pattern" || key === "regexp" ? undefined : value);
    }
    return text(a) === text(b);
  }

  // Returns [{ id, message }], like lint.
  function importProblems (schema, versions, duplicates, ignored) {
    var problems = [];
    function add (id, message) {
      // A schema can be imported by several others.
      if (!problems.some(p => p.id === id && p.message === message))
        problems.push({ id: id, message: message });
    }
    function covers (all, some) {
      return some.every(x => all.indexOf(x) !== -1);
    }
    duplicates.forEach(d => add(d.id, "defined more than once" + (d.url ? " in " + d.url : "") + "; the last definition is used"));
    schema.order.filter(id => versions[id].length > 1).forEach(id => {
      var urls = versions[id].map(v => v.url);
      add(id, "defined differently in " + urls.slice(0, -1).join(", ") + " and " + urls[urls.length - 1] +
          "; the definition in " + urls[0] + " is used");
    });
    ignored.forEach(i => {
      var type = i.directives.discriminator, mine = schema.discriminator;
      var why = "ignored in " + i.url + ": only directives in the main schema have an effect";
      if (type && !(mine && mine.property === type.property && covers(mine.undiscriminated, type.undiscriminated)))
        add(".TYPE", why);
      if (i.directives.ignore && !covers(schema.ignore || [], i.directives.ignore))
        add(".IGNORE", why);
    });
    return problems;
  }

  // yy.load(ref, from) returns { url, text } for a .IMPORT in the schema `from`.
  function importGrammar (ref, yy) {
    if (!yy.load) throw Error("no loader for .IMPORT \"" + ref + "\"");
    var loaded = yy.load(ref, yy.url);
    var path = yy.importing || [yy.url];
    if (path.indexOf(loaded.url) !== -1) throw Error("circular .IMPORT of " + loaded.url);
    var nested = new parser.Parser();
    nested.yy = extend({}, yy, { url: loaded.url, importing: path.concat(loaded.url) });
    try {
      var imported = nested.parse(loaded.text);
      imported.order.forEach(id => {
        delete imported.map[id].pattern; // compiled again, as the importer may redefine what it uses
        delete imported.map[id].regexp;
      });
      return imported;
    } catch (e) {
      if (!e.importedFrom) {
        e.importedFrom = loaded.url;
        e.message = "in " + loaded.url + ": " + e.message;
      }
      throw e;
    }
  }

  // ( A | "b" ): plain names and constants stay strings, as they always were.
  function choice (t) {
    return t.type === "reference" ? t.id : t;
  }

  function openObject () {
    return { type: "nameMatch", from: ".", propertyType: ".", card: "*" };
  }

  function makeObject (first, rest) {
    // { A -> B } alone has always been a "map".
    if (!rest.length && first.type === "nameMatch" && first.from !== "." && first.card === "*")
      return { type: "map", from: first.from, to: first.propertyType };
    return { type: "object", expr: rest.length ? { type: "or", exprs: [first].concat(rest) } : first };
  }

  function makeArray (seq, includes) {
    var ret = { type: "array" };
    if (seq.length === 1) {
      ret.of = seq[0].of;
      if (seq[0].card)
        ret.card = seq[0].card;
    } else
      ret.seq = seq;
    if (includes.length)
      ret.includes = includes;
    return ret;
  }

  function makeProperty (base, propertyType, card) {
    return extend(base, { propertyType: propertyType, card: card });
  }

  function logret (x) {
    console.warn(x);
    return x;
  }

  // Extends a base object with properties of other objects
  function extend(base) {
    if (!base) base = {};
    for (var i = 1, l = arguments.length, arg; i < l && (arg = arguments[i] || {}); i++)
      for (var name in arg)
        base[name] = arg[name];
    return base;
  }

  function compileRegexp (terminal, m) {
    //console.warn(JSON.stringify(terminal));
    function dive (elt) {
      if (elt === null) // an empty alternative
        return "";
      switch (elt.type) {
      case "rept":
        return "(" + dive(elt.term) + ")" +
          (typeof elt.count === "object" ?
           "{" + elt.count.min + "," + (elt.count.max === "*" ? "" : elt.count.max) + "}" :
           elt.count);
      case "wildcard":
        return ".";
      case "alt":
        return "(" + elt.elts.map(e => {
          return dive(e);
        }).join("|") + ")";
      case "seq":
        return "(" + elt.elts.map(e => {
          return dive(e);
        }).join("") + ")";
      case "CCseq":
        return elt.elts.map(e => {
          return dive(e);
        }).join("");
      case "CCrange":
        return dive(elt.from) + "-" + dive(elt.to);
      case "charset":
        // special handling for multi-char (surrogate) ranges
        if (elt.expr.type === "CCrange"
            && ("vals" in elt.expr.from || "vals" in elt.expr.to)) {
          if (!("vals" in elt.expr.from) || !("vals" in elt.expr.to))
            throw Error("Not programmed for multi-length character range "
                        + JSON.stringify(elt.expr.from) + "-" + JSON.stringify(elt.expr.to)
                        + "\n  rephrase as e.g. [\\uF000-\\uFFEF][\\u10000-\\uEFFFF]");
          return "[" + dive({type: "hex", val: elt.expr.from.vals[0]}) + "-" + dive({type: "hex", val: elt.expr.to.vals[0]}) + "]"
            + "[" + dive({type: "hex", val: elt.expr.from.vals[1]}) + "-" + dive({type: "hex", val: elt.expr.to.vals[1]}) + "]";
        }
        return "[" + dive(elt.expr) + "]";
      case "ch":
      case "literal":
        if (elt.val.length === 0)
          return '';
        return elt.val.match(/(?:\\(?:u[0-9a-fA-F]+|[\\bnrt])|[^\\])/g).map(s => {
          var r = s.match(/(?:\\(?:u([0-9a-fA-F]+)|([\\bnrt]))|([^\\]))/);
          var a = atom(r[1], r[2], r[3]);
          switch (a.type) {
          case 'ch': return a.val.replace(/([?+*\\\.^$()[\]{}|])/g, "\\$1");
          case 'esc': return "\\" + a.val;
          case 'hex':
            if ("vals" in a)
              return a.vals.map(v => "\\u" + v).join('');
            else
              return "\\u" + a.val;
          default: throw Error("unknown atom type: " + a.type)
          }
        }).join('');
      case "CCnot":
        return "^" + dive(elt.expr);
      case "esc":
        return "\\" + elt.val;
      case "hex":
        return "\\u" + elt.val;
      case "reference":
        var lookFor = elt.ref; if (!lookFor) throw Error("no ref in " + JSON.stringify(elt));
        var refd = m[lookFor]; if (!refd) throw Error(lookFor + " not found");
        compileRegexp(refd, m);
        return refd.pattern;
      default:
        throw Error("unknown elt type: " + JSON.stringify(elt));
//        console.warn(elt);
      }
    }
    if (!("regexp" in terminal))
      terminal.pattern = dive(terminal.rule);
    terminal.regexp = new RegExp("^(" + dive(terminal.rule) + ")$", "s");
  }

  function atom (hex, esc, ch) {
    if (hex) {
      const cp = parseInt(hex, 16)
      if (cp > 0xffff) {
        const s = String.fromCodePoint(cp);
        const cpz = [0, 1].map(i => s.charCodeAt(i).toString(16));
        return { type: "hex", vals: cpz };
      }
    }
    return hex ? { type: "hex", val: hex } :
    esc ? { type: "esc", val: esc } :
    { type: "ch", val: ch };
  }

  function testCharSet (str) {
    var not = false;
    if (str[0] === "^") {
      not = true;
      str = str.substr(1);
    }
    var ranges = str.match(/(?:\\(?:u[0-9a-fA-F]+|[\\bnrt])|[^\\])(?:-(?:\\(?:u[0-9a-fA-F]+|[\\bnrt])|[^\\]))?/g).map(s => {
      var r = s.match(/(?:\\(?:u([0-9a-fA-F]+)|([\\bnrt]))|([^\\]))(?:(-)(?:\\(?:u([0-9a-fA-F]+)|([\\bnrt]))|([^\\])))?/);
      var from = atom(r[1], r[2], r[3]);
      var ret = r[4] ? { type: "CCrange", from: from, to: atom(r[5], r[6], r[7]) } : from;
      return ret;
    });
    var seq = ranges.length > 1 ? { type: "CCseq", elts: ranges } : ranges[0];
    var ret = not ? { type: "CCnot", expr: seq } : seq;
    return { type: "charset", expr: ret };
  }
%}

%lex

%s lexer

COMMENT                 ('//'|'#') [^\u000a\u000d]*
ID                      [a-zA-Z_][a-zA-Z_0-9]*
STRING                  '"' ([^\"]|'\\"')* '"' | "'" ([^\']|"\\'")* "'"
INT                     [0-9]+
DOT_TYPE                '.' [Tt][Yy][Pp][Ee]
DOT_IGNORE              '.' [Ii][Gg][Nn][Oo][Rr][Ee]
DOT_IMPORT              '.' [Ii][Mm][Pp][Oo][Rr][Tt]
JSON_KIND               '@' ("string"|"number"|"int"|"bool"|"null"|"object"|"array")
LEXER_CHAR_SET          '[' ([^\u005c\u005d] | '\\' .)* ']'
//LEXER_CHAR_SET          '[' ([^\u005c\u005d] | '\\]' | '0-9') ']'
%%
\s+|{COMMENT} /**/
":"          return 'GT_COLON';
";"          return 'GT_SEMI';
"$"          return 'GT_DOLLAR';
"="          return 'GT_EQUAL';
<lexer>{LEXER_CHAR_SET} return 'LEXER_CHAR_SET';
"["          return 'GT_LBRACKET';
"]"          return 'GT_RBRACKET';
"{"          return 'GT_LCURLEY';
"}"          return 'GT_RCURLEY';
"("          return 'GT_LPAREN';
")"          return 'GT_RPAREN';
"->"         return 'GT_MINUS_GT';
"-"          return 'GT_MINUS';
"?"          return 'GT_OPT';
"|"          return 'GT_PIPE';
"+"          return 'GT_PLUS';
";"          return 'GT_SEMI';
"*"          return 'GT_TIMES';
{DOT_TYPE}   return 'DOT_TYPE';
{DOT_IGNORE} return 'DOT_IGNORE';
{DOT_IMPORT} return 'DOT_IMPORT';
"@terminals"/[^a-zA-Z_0-9] /* pyjsg marks where terminals start; they need no marker */
{JSON_KIND}/[^a-zA-Z_0-9] return 'JSON_KIND';
<INITIAL>"..." return 'GT_ELLIPSIS';
<INITIAL>".." return 'GT_RANGE';
"&"          return 'GT_AMP';
"."          return 'GT_DOT';
","          return 'GT_COMMA';
{ID}         return 'ID';
{STRING}     return 'STRING';
{INT}        return 'INT';
.            return 'invalid character '+yytext;

/lex

/* operator associations and precedence */

//%start grammarDef

%% /* language grammar */

doc:
    _Qdirective_E_Star _QgrammarElt_E_Star       {
        return makeGrammar($1, $2, yy);
    }
  ;

_Qdirective_E_Star:
      -> { }
    | _Qdirective_E_Star directive      -> $2.imports && $1.imports ? extend($1, { imports: $1.imports.concat($2.imports) }) : extend($1, $2)
  ;

_QgrammarElt_E_Star:
      -> [ ]
    | _QgrammarElt_E_Star grammarElt      -> $1.concat($2)
  ;

directive:
    DOT_TYPE name _Q_O_QGT_MINUS_E_S_QID_E_Plus_C_E_Opt GT_SEMI 
      -> { discriminator: { property: $2, undiscriminated: $3 } }
    | DOT_IGNORE _Qname_E_Star GT_SEMI  -> { ignore: $2 }
    | DOT_IMPORT STRING GT_SEMI         -> { imports: [$2.substr(1, $2.length-2)] }
  ;

_QID_E_Plus:
    ID	-> [ $1 ]
    | _QID_E_Plus ID	-> $1.concat($2)
  ;

_O_QGT_MINUS_E_S_QID_E_Plus_C:
    GT_MINUS _QID_E_Plus	-> $2
  ;

_Q_O_QGT_MINUS_E_S_QID_E_Plus_C_E_Opt:
      -> [ ]
    | _O_QGT_MINUS_E_S_QID_E_Plus_C	
  ;

_Qname_E_Star:
      -> [ ]
    | _Qname_E_Star name        -> $1.concat($2)
  ;

name:
      ID
    | STRING    -> $1.substr(1, $1.length-2)
  ;

grammarElt:
      objectDef   
    | arrayDef  
    | nonObject 
    | lexerRuleSpec     
  ;

objectDef:
    ID objectExpr       
    -> extend({ id: $1}, $2)
  ;

objectExpr:
    GT_LCURLEY GT_RCURLEY
    -> { type: "object", expr: { type: "epsilon" } }
    | GT_LCURLEY members _Q_O_QGT_PIPE_E_S_Qparticle_E_Star_C_E_Star GT_RCURLEY
    -> makeObject($2, $3)
    | GT_LCURLEY GT_MINUS_GT propertyType _QebnfSuffix_E_Opt GT_RCURLEY
    -> { type: "object", expr: { type: "nameMatch", from: ".", propertyType: $3, card: $4 || "*" } }
  ;

_resolve_Qparticle_E_Plus:
    _Qparticle_E_Plus   -> $1.length > 1 ? { type: "propertyList", exprs: $1 } : $1[0]
  ;

_Qparticle_E_Plus:
    particle    -> [ $1 ]
    | _Qparticle_E_Plus particle        -> $1.concat($2)
    | _Qparticle_E_Plus GT_COMMA particle       -> $1.concat($3)
  ;

// pyjsg's { a:B , } and { , } are { a:B ... } and { ... }.
members:
      _resolve_Qparticle_E_Plus
    | _Qparticle_E_Plus GT_COMMA        -> { type: "propertyList", exprs: $1.concat(openObject()) }
    | GT_COMMA  -> openObject()
  ;

_O_QGT_PIPE_E_S_Qparticle_E_Star_C:
      GT_PIPE   -> { type: "epsilon" }
    | GT_PIPE members   -> $2
  ;

_Q_O_QGT_PIPE_E_S_Qparticle_E_Star_C_E_Star:
      -> []
    | _Q_O_QGT_PIPE_E_S_Qparticle_E_Star_C_E_Star _O_QGT_PIPE_E_S_Qparticle_E_Star_C    -> $1.concat($2)
  ;

arrayDef:
    ID arrayExpr        -> extend({ id: $1}, $2)
  ;

arrayExpr:
    GT_LBRACKET arraySeq arrayIncludes GT_RBRACKET      -> makeArray($2, $3)
  ;

arraySeq:
      arrayMembers      -> [$1]
    | arraySeq GT_COMMA arrayMembers    -> $1.concat($3)
  ;

arrayIncludes:
      -> []
    | arrayIncludes GT_AMP arrayMembers -> $1.concat($3)
  ;

arrayMembers:
    propertyType _Q_O_QGT_PIPE_E_S_QpropertyType_E_C_E_Star _QebnfSuffix_E_Opt
      -> { of: $2.length ? { type: "or", exprs: [$1].concat($2) } : $1, card: $3 }
  ;

_O_QGT_PIPE_E_S_QpropertyType_E_C:
    GT_PIPE propertyType        -> $2
  ;

_Q_O_QGT_PIPE_E_S_QpropertyType_E_C_E_Star:
      -> []
    | _Q_O_QGT_PIPE_E_S_QpropertyType_E_C_E_Star _O_QGT_PIPE_E_S_QpropertyType_E_C      -> $1.concat($2)
  ;

_QebnfSuffix_E_Opt:
      -> ""
    | ebnfSuffix	
  ;

particle:
      ID _QebnfSuffix_E_Opt     -> { type: "reference", id: $1, card: $2 }
    | propertyOrGroup
  ;

propertyOrGroup:
      ID GT_COLON propertyType _QebnfSuffix_E_Opt       // !!! GT_OPT_OPT 'cause single predicate
      -> makeProperty({ type: "property", id: $1 }, $3, $4)
    | STRING GT_COLON propertyType _QebnfSuffix_E_Opt       // !!! GT_OPT_OPT 'cause single predicate
      -> makeProperty({ type: "property", id: $1.substr(1, $1.length-2) }, $3, $4)
    | GT_LPAREN idAlternatives GT_RPAREN GT_COLON propertyType _QebnfSuffix_E_Opt
      -> makeProperty({ type: "propertyEnumeration", ids: $2 }, $5, $6)
    | GT_LPAREN ID _QID_E_Plus GT_RPAREN GT_COLON propertyType _QebnfSuffix_E_Opt
      -> makeProperty({ type: "propertyEnumeration", ids: [$2].concat($3) }, $6, $7)
    | nameMatch
    | GT_LPAREN _resolve_QpropertyOrGroup_E_Plus _Q_O_QGT_PIPE_E_S_QpropertyOrGroup_E_Plus_C_E_Plus GT_RPAREN   
      -> { type: "or", exprs: [$2].concat($3) }
  ;

nameMatch:
      ID GT_MINUS_GT propertyType _QebnfSuffix_E_Opt
      -> { type: "nameMatch", from: $1, propertyType: $3, card: $4 || "*" }
    | GT_DOT GT_MINUS_GT propertyType _QebnfSuffix_E_Opt
      -> { type: "nameMatch", from: ".", propertyType: $3, card: $4 || "*" }
    | GT_ELLIPSIS
      -> openObject()
  ;

idAlternatives:
      ID GT_PIPE ID     -> [$1, $3]
    | idAlternatives GT_PIPE ID -> $1.concat($3)
  ;

_resolve_QpropertyOrGroup_E_Plus:
      _QpropertyOrGroup_E_Plus  -> $1.length > 1 ? { type: "propertyList", exprs: $1 } : $1[0]
  ;

_QpropertyOrGroup_E_Plus:
      propertyOrGroup   -> [$1]
    | _QpropertyOrGroup_E_Plus propertyOrGroup  -> $1.concat($2)
  ;

_O_QGT_PIPE_E_S_QpropertyOrGroup_E_Plus_C:
    GT_PIPE _resolve_QpropertyOrGroup_E_Plus    -> $2
  ;

_Q_O_QGT_PIPE_E_S_QpropertyOrGroup_E_Plus_C_E_Plus:
    _O_QGT_PIPE_E_S_QpropertyOrGroup_E_Plus_C   -> [$1];
    | _Q_O_QGT_PIPE_E_S_QpropertyOrGroup_E_Plus_C_E_Plus _O_QGT_PIPE_E_S_QpropertyOrGroup_E_Plus_C      -> $1.concat($2)
  ;

propertyType:
      ID        -> { type: "reference", id: $1, card: "" }
    | valueType
    | propertyType GT_MINUS typeAtom    -> { type: "except", base: $1, not: $3 }
  ;

typeAtom:
      ID        -> { type: "reference", id: $1, card: "" }
    | valueType
  ;

valueType:
      simpleValue
    | GT_LPAREN typeAlternatives GT_RPAREN      -> { type: "typeChoices", choices: $2 }
  ;

simpleValue:
      STRING    
    | objectExpr        
    | arrayExpr 
    | GT_DOT
    | JSON_KIND -> { type: "kind", kind: $1.substr(1) }
    | INT       -> { type: "number", value: Number($1) }
    | INT GT_RANGE INT  -> { type: "range", min: Number($1), max: Number($3) }
    | INT GT_RANGE      -> { type: "range", min: Number($1), max: "*" }
    | GT_DOLLAR ID      -> { type: "valueOf", id: $2 }
    | GT_DOLLAR STRING  -> { type: "valueOf", id: $2.substr(1, $2.length-2) }
  ;

typeAlternatives:
      propertyType GT_PIPE propertyType -> [choice($1), choice($3)]
    | typeAlternatives GT_PIPE propertyType     -> $1.concat(choice($3))
  ;

nonObject:
    ID GT_EQUAL ruleFirst ruleRest GT_SEMI   
    -> { type: "nonObject", id: $1, expr: $4.length ? { type: "or", exprs: [$3].concat($4) } : $3 }
    //-> { type: "nonObject", id: $1, vals: [$3].concat($4) }
  ;

ruleFirst:
      members
    | ruleValue
  ;

ruleRest:
      -> []
    | ruleRest GT_PIPE          -> $1.concat({ type: "epsilon" })
    | ruleRest GT_PIPE members  -> $1.concat($3)
    | ruleRest GT_PIPE ruleValue        -> $1.concat($3)
  ;

ruleValue:
      simpleValue
    | GT_LPAREN idAlternatives GT_RPAREN        -> { type: "typeChoices", choices: $2 }
    | GT_LPAREN mixedAlternatives GT_RPAREN     -> { type: "typeChoices", choices: $2 }
    | ID GT_MINUS typeAtom      -> { type: "except", base: { type: "reference", id: $1, card: "" }, not: $3 }
    | ruleValue GT_MINUS typeAtom       -> { type: "except", base: $1, not: $3 }
  ;

// Alternatives that aren't all names, so ( can't start ( a | b ):T.
mixedAlternatives:
      ID GT_PIPE nonID          -> [$1, $3]
    | idAlternatives GT_PIPE nonID      -> $1.concat($3)
    | nonID GT_PIPE propertyType        -> [$1, choice($3)]
    | mixedAlternatives GT_PIPE propertyType    -> $1.concat(choice($3))
  ;

nonID:
      ruleValue
  ;

lexerRuleSpec:
    _lexerStart GT_COLON lexerRuleBlock _QJSON_KIND_E_Opt GT_SEMI {
      yy.lexer.popState();
      $$ = { type: "terminal", id: $1, rule: $3 };
      if ($4)
        $$.kind = $4;
    }
  ;

_QJSON_KIND_E_Opt:
      -> ""
    | JSON_KIND -> $1.substr(1)
  ;

_lexerStart:
    ID  { yy.lexer.begin('lexer'); }
  ;

ebnfSuffix:
    GT_OPT      
  | GT_TIMES    
  | GT_PLUS	
  | GT_LCURLEY INT _Q_O_QGT_COMMA_E_S_QINT_E_Or_QGT_TIMES_E_Opt_C_E_Opt GT_RCURLEY	-> { min: $2, max: $3 === null ? $2 : $3 }
  ;

_O_QINT_E_Or_QGT_TIMES_E_C:
    INT	
  | GT_TIMES	-> "*"
  ;

_Q_O_QINT_E_Or_QGT_TIMES_E_C_E_Opt:
    	-> "*"
  | _O_QINT_E_Or_QGT_TIMES_E_C	
  ;

_O_QGT_COMMA_E_S_QINT_E_Or_QGT_TIMES_E_Opt_C:
    GT_COMMA _Q_O_QINT_E_Or_QGT_TIMES_E_C_E_Opt	-> $2
  ;

_Q_O_QGT_COMMA_E_S_QINT_E_Or_QGT_TIMES_E_Opt_C_E_Opt:
    	-> null
  | _O_QGT_COMMA_E_S_QINT_E_Or_QGT_TIMES_E_Opt_C     
  ;

lexerRuleBlock:
    lexerAltList        
  ;

lexerAltList:
    lexerAlt _Q_O_QGT_PIPE_E_S_QlexerAlt_E_C_E_Star     -> $2.length ? { type: "alt", elts: [$1].concat($2) } : $1
  ;

_O_QGT_PIPE_E_S_QlexerAlt_E_C:
    GT_PIPE lexerAlt    -> $2
  ;

_Q_O_QGT_PIPE_E_S_QlexerAlt_E_C_E_Star:
        -> []
  | _Q_O_QGT_PIPE_E_S_QlexerAlt_E_C_E_Star _O_QGT_PIPE_E_S_QlexerAlt_E_C        -> $1.concat($2)
  ;

lexerAlt:
    lexerElements
  |     -> null
  ;

lexerElements:
    _QlexerElement_E_Plus       -> $1.length > 1 ? { type: "seq", elts: $1 } : $1[0]
  ;

_QlexerElement_E_Plus:
    lexerElement        -> [$1]
  | _QlexerElement_E_Plus lexerElement  -> $1.concat($2)
  ;

lexerElement:
    lexerAtom _QebnfSuffix_E_Opt        -> $2 === "" ? $1 : { type: "rept", term: $1, count: $2 }
  | lexerBlock _QebnfSuffix_E_Opt       -> $2 === "" ? $1 : { type: "rept", term: $1, count: $2 }
  ;

lexerBlock:
    GT_LPAREN lexerAltList GT_RPAREN    -> $2
  ;

lexerAtom:
    terminal    
  | LEXER_CHAR_SET      -> testCharSet($1.substr(1, $1.length - 2))
  | GT_DOT      -> { type: "wildcard" }
  ;

terminal:
    ID  -> { type: "reference", ref: $1 }
  | STRING      -> { type: "literal", val: $1.substr(1, $1.length - 2) }
  ;

