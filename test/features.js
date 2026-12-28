var FS = require("fs");
var OS = require("os");
var Path = require("path");
var expect = require("chai").expect;
var JSG = require("../index.js");

// Small grammars, each with data that they accept and reject. pyjsg tests against the same file.
var cases = JSON.parse(FS.readFileSync(Path.join(__dirname, "conformance.json"), "utf8"));
new Set(cases.map(c => c.group)).forEach(group => describe(group, function () {
  cases.filter(c => c.group === group).forEach(c => it(c.title, function () {
    var parsed = JSG.parser.parse(c.grammar);
    expect(JSG.lint(parsed).map(p => p.id + ": " + p.message)).to.deep.equal(c.lint || []);
    var schema = JSG.schema(parsed, { lint: "ignore" });
    c.passes.forEach(d => expect(schema.validator().validate(d).map(e => e.message), JSON.stringify(d)).to.deep.equal([]));
    c.fails.forEach(d => expect(schema.validator().validate(d), JSON.stringify(d)).to.not.have.lengthOf(0));
  }));
}));

describe("lint", function () {
  var bad = "D { a:.{2} }";
  function warnings (options) {
    var saved = console.warn, ret = [];
    console.warn = w => ret.push(w);
    try { JSG.schema(JSG.parser.parse(bad), options); } finally { console.warn = saved; }
    return ret;
  }
  it("warns by default", function () { expect(warnings()).to.have.lengthOf(2); });
  it("can throw", function () { expect(() => warnings({ lint: "error" })).to.throw("can't be satisfied"); });
  it("can be ignored", function () { expect(warnings({ lint: "ignore" })).to.deep.equal([]); });
});

describe("assignment", function () {
  function errors (grammar, data) {
    return JSG.schema(JSG.parser.parse(grammar)).validator().validate(data).map(e => e.message);
  }
  it("explains a property that is needed twice", function () {
    expect(errors("D { r home:. } r = home:. | work:. ;", { home: 1 })).to.deep.equal(
      ['Testing "home": Expected "home", but something else in the definition has used it']);
  });
  it("gives up on very ambiguous objects", function () {
    var names = Array.from({ length: 20 }, (_, i) => "k" + i);
    var choice = names.map(n => n + ":.").join(" | ");
    var data = Object.fromEntries(names.concat("other").map(n => [n, 1]));
    expect(errors(`D { r* s* } r = ${choice} ; s = ${choice} ;`, data).pop()).to.match(/^Gave up/);
  });
});

describe(".IMPORT", function () {
  var dir;
  before(function () { dir = FS.mkdtempSync(Path.join(OS.tmpdir(), "jsg-")); });
  after(function () { FS.rmSync(dir, { recursive: true }); });
  function write (files) {
    Object.keys(files).forEach(f => {
      FS.mkdirSync(Path.dirname(Path.join(dir, f)), { recursive: true });
      FS.writeFileSync(Path.join(dir, f), files[f]);
    });
  }

  it("follows relative paths, and local definitions win", function () {
    write({ "a.jsg": '.IMPORT "lib/b.jsg"; D { x:X y:Y }  Z : "2" ;',
            "lib/b.jsg": '.IMPORT "c.jsg"; X : "x" Z ;', "lib/c.jsg": 'Y : "y" ; Z : "1" ;' });
    var schema = JSG.schema(JSG.parseFile(Path.join(dir, "a.jsg")));
    expect(schema.validator().validate({ x: "x2", y: "y" })).to.deep.equal([]);
    expect(schema.validator().validate({ x: "x1", y: "y" })).to.not.have.lengthOf(0);
  });
  it("reports circular imports", function () {
    write({ "p.jsg": '.IMPORT "q.jsg"; D { }', "q.jsg": '.IMPORT "p.jsg"; E { }' });
    expect(() => JSG.parseFile(Path.join(dir, "p.jsg"))).to.throw("circular");
  });
  it("needs a loader", function () {
    expect(() => JSG.parser.parse('.IMPORT "x.jsg"; D { }')).to.throw("no loader");
  });
  it("parses the LWS examples", function () {
    var lws = Path.join(__dirname, "../examples/lws");
    FS.readdirSync(lws).forEach(f => JSG.parseFile(Path.join(lws, f)));
  });
});
