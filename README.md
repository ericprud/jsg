# json-grammar - a grammar-based validator for JSON structures

JSON Grammar, or **JSG**, is a language for describing the structure of JSON documents.
It can be used for documentation, describing what a service or tool consumes or emits, and validation, testing conformance of some data to that description.

See a [simple online demo](https://ericprud.github.io/jsg/doc/jsg-simple.html?manifestURL=../examples/manifest.yaml).

## Language

A *JSG* schema is composed of objects, rules and values.
Objects are represented by a production name followed by a "```{```", some named members or rule references, and "```}```".
These describe JSON objects like ```{ "street":"Elm", "number":"123b" }```.
A member is composed of an attribute name, a ":", and a type: ```{ "street":NAME, "number":NUMBER }```.
A type can be a constant, value pattern, rule name, or a list of types:

By convention, value patterns labeled with ALL CAPS.

<table><thead>
<tr><th>JSON Grammar</th><th>matching JSON</th><th></th></tr>
</thead><tbody>
<tr><td><pre>doc { status:"ready" }</pre></td><td><ul>
<li><code>{ "status":"ready" }</code></li>
</ul></td><td></td></tr>
<tr><td><pre>doc { street:NAME no:NUM }
NAME : .*;
NUM : [0-9]+[a-e]?;</pre></td><td><ul>
<li><code>{ "street":"Elm", "no":"1" }</code></li>
<li><code>{ "street":"Elm", "no":"123" }</code></li>
<li><code>{ "street":"Elm", "no":"123b" }</code></li>
</ul></td><td></td></tr>
<tr><td><pre>doc { street:(NAME|"*"|TEMPLATE) }
NAME : .*;
TEMPLATE : '{' .* '}';</pre></td><td><ul>
<li><code>{ "street":"Elm" }</code></li>
<li><code>{ "street":"*" }</code></li>
<li><code>{ "street":"{mumble}" }</code></li>
</ul></td><td></td></tr>
<tr><td><pre>doc { street:nameOrTemplate }
nameOrTemplate = NAME | "*" | TEMPLATE;
NAME : .*;
TEMPLATE : '{' .* '}';</pre></td><td><ul>
<li><code>{ "street":"Elm" }</code></li>
<li><code>{ "street":"*" }</code></li>
<li><code>{ "street":"{mumble}" }</code></li>
</ul></td><td></td></tr>
<tr><td><pre>doc { street:[nameOrTemplate{2,}] }
nameOrTemplate = NAME | "*" | TEMPLATE;
NAME : .*;
TEMPLATE : '{' .* '}';</pre></td><td><ul>
<li><code>{ "street":["Elm","X"] }</code></li>
<li><code>{ "street":["*", "X", "{mumble}"] }</code></li>
</ul></td><td></td></tr>
</tbody></table>

A schema can be composed with no rules but rule names can help with:
* factoring common patterns
* shortening member types
* applying semantic names to patterns.

### Values
Values are represented by a terminal name followed by a ":" and a regular pattern (c.f. lex) nad a ";".
They can reference each other (but not circularly) allowing a value to be composed of other values.
The syntax is reminiscent of EBNF or W3C language specifications, e.g.:

<table><thead>
<tr><th>Value pattern</th><th>matching JSON</th><th></th></tr>
</thead><tbody>
<tr><td><pre>'@' START+ ('-' MIDCHAR+)*
START : [a-zA-Z];
MIDCHAR : START | [0-9];
NUM : [0-9]+[a-e]?;</pre></td><td><ul>
<li><code>@en</code></li>
<li><code>@en-US</code></li>
<li><code>@de-CH-1901</code></li>
</ul></td><td></td></tr>
</tbody></table>

Code points in values can be specified by:
* a symbol in a quoted string (```'-'```, ```"x-"```, ```'"'```),
* a symbol in a character range (```[a-z]```)
* "```\u```" followed by a hexidecimal numeric unicode code point. These can appear in quoted strings and character ranges.

If we had a disdain for writing the letter '`a`' and the symbol '`@`', we could write the above value pattern as:

<pre>\u0040 START+ ('-' MIDCHAR+)*
START : [\u0061-z\u0041-Z];
MIDCHAR : START | [0-9];
NUM : [0-9]+[\u0061-e]?;</pre>

### Wildcards and open objects

`.` is any value. An object only allows the properties it names, unless it says otherwise:

| JSG | allows |
| --- | --- |
| `doc { a:STRING ... }` | any other properties |
| `doc { a:STRING URI->. }` | other properties whose names match `URI`, with any value |
| `doc { a:STRING URI->NUM{1,2} }` | one or two of them, with values that match `NUM` |

`...` is short for `. -> .*`. Without a cardinality, `->` means any number. It never applies to a property that the object names, so `{ a:STRING? ... }` still rejects `{ "a":1 }`. If several patterns match a name, the first one decides.

### Arrays

| JSG | matches |
| --- | --- |
| `[A\|B+]` | one or more, each an `A` or a `B` |
| `[A, B, C*]` | an `A`, then a `B`, then any number of `C`s |
| `[A* & "x"]` | any number of `A`s, at least one of which is `"x"` |
| `[A* & B{1} & C{0,2}]` | any number of `A`s, exactly one of which is a `B` and at most two `C`s |

### Cardinality of properties

A cardinality says how many properties there are, and they all have different names. `{ a:B? }` is an optional `B` and `{ a:.{0} }` forbids `a`. For an array, write `{ a:[B*] }`, not `{ a:B* }`, which is the same as `{ a:B? }`.

Choices of names, rules and name patterns stand for several properties:

| JSG | allows |
| --- | --- |
| `person { (home\|work\|mobile):TEL{1,2} }` | one or two of `home`, `work` and `mobile` |
| `person { phone{1,2} }`<br>`phone = home:TEL \| work:TEL \| mobile:TEL ;` | the same |
| `person { PHONE->TEL{1,2} }`<br>`PHONE : 'home' \| 'work' \| 'mobile' ;` | the same |
| `constraint { facet* }`<br>`facet = length:NUM \| pattern:STRING flags:STRING? ;` | any number of alternatives, each of which can have several properties |

An object matches if there is any way to assign its properties to the parts of its definition. `{ phone{1,2} home:TEL }` accepts `home` and `work`: `home` has to be `home:TEL`, so `work` is the `phone`. A name pattern has no choice, as it never applies to a property that the object names. If there are very many ways to assign the properties, validation gives up and reports an error.

### Definitions that can't be satisfied

`JSG.lint(schema)` returns a list of `{ id, message }` for definitions that no object can match, such as

* `{ a:B{2} }` and `{ a:B a:C }`, which need two properties called `a`,
* `{ phone{4} }`, if `phone` has three alternatives, and
* `{ PHONE->TEL{3} home:TEL }`, if `PHONE` is `'home' | 'work' | 'mobile'`,

and for `{ a:B* }`, which can be satisfied but probably should be an array. It only considers names, not types. `JSG.schema(schema)` writes these to the console as warnings. `JSG.schema(schema, { lint: "error" })` throws an error instead and `{ lint: "ignore" }` does neither. On the command line, `-e` makes them errors.

### Types

A terminal matches the text of a string, number or boolean, so `[0-9]+` matches both `1` and `"1"`. It never matches `null`. End one with a type, `AGE : [0-9]+ @int ;`, to restrict it. `AGE : @int ;` is any integer. These look at the JSON type:

| JSG | matches |
| --- | --- |
| `@string` `@number` `@int` `@bool` `@null` `@object` `@array` | any value of that type |
| `5` `true` `false` `null` | that value |
| `100..599` `0..` | an integer in that range |
| `A - "none"` | an `A` other than `"none"` |
| `$sub` | the same value as the property `sub` of the innermost object |

`@string`, `@number`, `@object` and `@array` are the types of [RFC 8259](https://www.rfc-editor.org/rfc/rfc8259), `@bool` is its `true` and `false`, and `@null` is its `null`. JSON has no integers: `@int` is a `@number` without a fractional part.

### JSON values

JSG describes the values that JSON text stands for, not the text, so that implementations agree whatever their JSON parsers return:

* A number is a finite IEEE 754 double. `17`, `17.0` and `1.7e1` are the same, and all are `@int`. Integers beyond 2<sup>53</sup> may be rounded, so put long identifiers in strings. A number that is too big for a double, such as `1e400`, only matches `.`.
* The text of a number, for terminals, is its canonical form in [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785#section-3.2.2.3), which is what Javascript writes: `17`, `0.00001`, `1e-7`, `1e+21`. The text of a string is its characters, without quotes or escapes, and that of a boolean is `true` or `false`.
* An object has members with unique names. RFC 8259 lets parsers do as they like with `{ "a":1, "a":2 }`. JSG only sees what the parser returns, which is usually the last one. [I-JSON](https://www.rfc-editor.org/rfc/rfc7493) forbids it.

### Compatibility with pyjsg

[pyjsg](https://github.com/linkml/pyjsg) has some spellings of its own, which work here too:

* `@terminals` may precede the terminals. It has no effect: terminals and rules can be in any order.
* Commas may separate the properties of an object. A comma after the last one, `{ a:B , }`, is the same as `{ a:B ... }`.
* Property names that share a type can be separated by `|` or spaces: `(min|max):NUM` or `(min max):NUM`. Either way, it matches one of them.
* `{ -> T }` is the same as `{ . -> T }`.
* Comments start with `#` or `//`.

[test/conformance.json](test/conformance.json) has grammars and data that don't depend on the implementation, so both can be tested against it.

### .Directives

* .IMPORT adds the definitions in another schema. See [Imports](#imports).
* .IGNORE takes a list of properties to globally ignore.
* .TYPE takes a single property to act as a type discriminator which must match the production name.

| JSON Grammar |  | JSON |
--- | --- | --- |
| ```doc { a:STRING } STRING:.*;```               |passes| ```{ "a":"hi" }```                 |
| ```doc { a:STRING } STRING:.*;```               |fails | ```{ "type":"doc", "a":"hi" }```    |
| ```.IGNORE type; doc { a:STRING } STRING:.*;``` |passes| ```{ "type":"doc", "a":"hi" }```    |
| ```doc { a:STRING, type:STRING } STRING:.*;```  |passes| ```{ "type":"doc", "a":"hi" }```    |
| ```.TYPE type; doc { a:STRING } STRING:.*;```   |passes| ```{ "type":"doc", "a":"hi" }```    |
| ```.TYPE type; doc { a:STRING } STRING:.*;```   |fails | ```{ "type":"docXXX", "a":"hi" }``` |
You can push the .TYPE property into each object if you want (and have to if it's not universal).
Error reports on schemas with a .TYPE directive tend to be terser as failing a discriminator check shortcuts the tests of all the other object properties.

### Imports

`.IMPORT "lib/common.jsg";` adds the definitions in another schema. The reference is a URL, relative to the schema that it's in, so it works the same way whether that was loaded from a path, a `file:` URL or the web. Write a space in a file name as `%20`. A schema from the web can't import a `file:` URL.

An import isn't textual inclusion. Each schema is parsed by itself, and has to define the terminals that its own terminals use. Then the definitions are merged:

| situation | result | lint |
| --- | --- | --- |
| The importing schema and an import define the same name | The importing schema's definition is used, by the import's definitions too | |
| Two imports define the same name differently | The first one is used | warning |
| Two imports define the same name the same way, or both import the same schema | | |
| A schema defines a name twice, with or without imports | The last one is used | warning |
| An import has a .TYPE or .IGNORE that the main schema doesn't | It has no effect | warning |
| Schemas import each other | | error |

In Javascript:
```
const JSG = require("json-grammar");
const parsed = await JSG.load("https://example.org/schema.jsg"); // or a path or file: URL
const errors = JSG.schema(parsed).validator().validate(data);
```
* `load(location)` returns a promise. It works in browsers too, where paths are relative to the page.
* `loadText(text, base)` is for a schema that you have as text. Its imports are relative to `base`, a URL or path, which defaults to the current directory or page.
* `parseFile(path)` is synchronous, so it can't import from the web.
* `parser.parse(text)` doesn't load anything by itself. To supply imports, set `parser.parser.yy` to `{ url, load: (ref, from) => ({ url, text }) }`.

The command line, `lib/cli.js schema.jsg data.json`, takes URLs for the schema too.

# Contributing

All PRs welcome. Please run tests first:

## Testing

JSG has a set of built-in tests. It also tests JSON structures from the [ShEx](https://github.com/shexSpec/shexTest/tree/master/schemas) and [SPARQL.js](https://github.com/RubenVerborgh/SPARQL.js/tree/master/test/parsedQueries) repositories. This presumes specific paths between where these are checked out. You can accomplish this by checking everything out in a directory, e.g. `github`:

```
mkdir github
cd github
git clone git@github.com:shexSpec/shexTest shexSpec/shexTest
git clone git@github.com:RubenVerborgh/SPARQL.js RubenVerborgh/SPARQL.js
# now to get JSG, initialize it and run the tests:
git clone git@github.com:ericprud/jsg ericprud/jsg
cd ericprud/jsg
npm install
npm run test-all
```

`test/test.js` has an easy way to enter passing and failing tests, e.g.
```
   ["ShExJ.jsg", "empty.json", true],
   ["ShExJ.jsg", "bad-noType.json", "type"],
   ["ShExJ.jsg", "bad-wrongType.json", false],
```
which tests that `empty.json` passes, `bad-noType.json` fails with an error mentioning "type" and `bad-wrongType.json` fails for some reason.
