var FS = require("fs");
var Path = require("path");
var expect = require("chai").expect;
var JSG = require("../index.js");

// Small grammars, each with data that they accept and reject.
var cases = JSON.parse(FS.readFileSync(Path.join(__dirname, "conformance.json"), "utf8"));
new Set(cases.map(c => c.group)).forEach(group => describe(group, function () {
  cases.filter(c => c.group === group).forEach(c => it(c.title, function () {
    var schema = JSG.schema(JSG.parser.parse(c.grammar));
    c.passes.forEach(d => expect(schema.validator().validate(d).map(e => e.message), JSON.stringify(d)).to.deep.equal([]));
    c.fails.forEach(d => expect(schema.validator().validate(d), JSON.stringify(d)).to.not.have.lengthOf(0));
  }));
}));
