var FS = require("fs");
var OS = require("os");
var Path = require("path");
var HTTP = require("http");
var VM = require("vm");
var execFile = require("child_process").execFile;
var pathToFileURL = require("url").pathToFileURL;
var expect = require("chai").expect;
var JSG = require("../index.js");

// Small grammars, each with data that they accept and reject. pyjsg tests against the same file.
var cases = JSON.parse(FS.readFileSync(Path.join(__dirname, "conformance.json"), "utf8"));
new Set(cases.map(c => c.group)).forEach(group => describe(group, function () {
  cases.filter(c => c.group === group).forEach(c => it(c.title, function () {
    JSG.parser.parser.yy = {
      url: c.url,
      load: (ref, from) => {
        var url = new URL(ref, from).href;
        expect(c.imports).to.have.property(url);
        return { url: url, text: c.imports[url] };
      }
    };
    var parsed;
    try { parsed = JSG.parser.parse(c.grammar); } finally { JSG.parser.parser.yy = {}; }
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
  it("doesn't mind where a schema is loaded from", async function () {
    write({ "main.jsg": '.IMPORT "lib/b%20c.jsg"; D { b:B }',
            "lib/b c.jsg": '.IMPORT "../n.jsg"; B { n:N }', "n.jsg": "N : [0-9]+ ;" });
    var server = await serve();
    var cwd = process.cwd();
    try {
      process.chdir(dir);
      for (var location of ["main.jsg", "./lib/../main.jsg", Path.join(dir, "main.jsg"), pathToFileURL("main.jsg").href,
                            pathToFileURL("main.jsg"), server.url + "main.jsg", server.url + "moved/main.jsg"])
        check(await JSG.load(location), location);
      for (location of ["main.jsg", Path.join(dir, "main.jsg"), pathToFileURL("main.jsg").href])
        check(JSG.parseFile(location), location);
      var text = FS.readFileSync("main.jsg", "utf8");
      for (var base of [undefined, "other.jsg", dir + "/", pathToFileURL("other.jsg").href, server.url, server.url + "other.jsg"])
        check(await JSG.loadText(text, base), base);
      write({ "web.jsg": `.IMPORT "${server.url}main.jsg"; E { }` });
      check({ ...await JSG.load("web.jsg"), start: "D" }, "a file that imports from the web");
      expect(() => JSG.parseFile("web.jsg")).to.throw("use load");
    } finally {
      process.chdir(cwd);
      server.close();
    }
    function check (parsed, from) {
      var schema = JSG.schema(parsed, { lint: "error" });
      expect(schema.validator().validate({ b: { n: "1" } }), from).to.deep.equal([]);
      expect(schema.validator().validate({ b: { n: "x" } }), from).to.not.have.lengthOf(0);
    }
  });
  it("says which import it can't load", async function () {
    write({ "missing.jsg": '.IMPORT "lib/m.jsg"; D { }', "lib/m.jsg": '.IMPORT "nowhere.jsg"; E { }',
            "bad.jsg": '.IMPORT "lib/syntax.jsg"; D { }', "lib/syntax.jsg": "D { = }",
            "local.jsg": '.IMPORT "file:///etc/hosts"; D { }', "odd.jsg": '.IMPORT "data:,D{}"; D { }' });
    var server = await serve();
    try {
      for (var base of [server.url, pathToFileURL(dir).href + "/"]) {
        expect((await failure(JSG.load(base + "missing.jsg"))).replaceAll(base, "/")).to.match(/^can't load \/lib\/nowhere.jsg, imported by \/lib\/m.jsg: /);
        expect((await failure(JSG.load(base + "bad.jsg"))).replaceAll(base, "/")).to.match(/^in \/lib\/syntax.jsg: Parse error/);
        expect(await failure(JSG.load(base + "odd.jsg"))).to.contain("unsupported scheme");
      }
      expect(await failure(JSG.load(server.url + "local.jsg"))).to.contain("can't import local files");
      expect(await failure(JSG.load(server.url + "none.jsg"))).to.contain("404");
    } finally {
      server.close();
    }
    expect(() => JSG.parseFile(Path.join(dir, "missing.jsg"))).to.throw(/nowhere.jsg, imported by .*m.jsg/);
    expect(() => JSG.parseFile(Path.join(dir, "bad.jsg"))).to.throw(/^in .*syntax.jsg: Parse error/);
  });
  it("reports circular imports from the web", async function () {
    write({ "p.jsg": '.IMPORT "q.jsg"; D { }', "q.jsg": '.IMPORT "p.jsg"; E { }' });
    var server = await serve();
    try { expect(await failure(JSG.load(server.url + "p.jsg"))).to.contain("circular"); } finally { server.close(); }
  });
  it("works in the command line", async function () {
    write({ "main.jsg": '.IMPORT "n.jsg"; D { n:N }', "n.jsg": "N : [0-9]+ ; N : [a-z]+ ;", "d.json": '{ "n":"x" }' });
    var server = await serve();
    try {
      for (var schema of ["main.jsg", server.url + "main.jsg"]) {
        var run = await cli("-v", schema, "d.json");
        expect(run.stdout).to.equal("d.json passed\n");
        expect(run.stderr).to.match(/^JSG warning: N: defined more than once in .*n.jsg/);
        expect(run.code).to.equal(0);
        run = await cli("-e", schema, "d.json");
        expect(run.stderr).to.match(/^N: defined more than once/);
        expect(run.code).to.equal(1);
      }
    } finally { server.close(); }
  });
  function cli (...args) {
    return new Promise(resolve => execFile(process.execPath, [Path.join(__dirname, "../lib/cli.js"), ...args], { cwd: dir },
      (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr })));
  }
  // Serves dir, and redirects from /moved/ to it.
  async function serve () {
    var server = HTTP.createServer((request, response) => {
      var path = decodeURIComponent(request.url);
      if (path.startsWith("/moved/"))
        return response.writeHead(302, { location: path.substring(6) }).end();
      FS.readFile(Path.join(dir, path), (error, body) => response.writeHead(error ? 404 : 200).end(body));
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    return { url: "http://127.0.0.1:" + server.address().port + "/",
             close: () => { server.close(); server.closeAllConnections(); } };
  }
  function failure (promise) {
    return promise.then(() => { throw Error("expected a failure"); }, e => e.message);
  }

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

describe("doc/jsg-simple.html", function () {
  it("loads the libraries", async function () {
    var doc = Path.join(__dirname, "../doc");
    var html = FS.readFileSync(Path.join(doc, "jsg-simple.html"), "utf8");
    var page = VM.createContext({ URL, console, fetch: async url => (
      { ok: true, url: url, text: async () => url === "http://a.example/n.jsg" ? "N : [0-9]+ ;" : "" }) });
    page.document = { baseURI: "http://a.example/doc/" };
    for (var [, src, inline] of html.matchAll(/<script(?: src="([^"]*)")?>([^]*?)<\/script>/g)) {
      if (src && !src.startsWith("../lib/")) continue; // needs a browser
      page.document.currentScript = { src: src };
      VM.runInContext(src ? FS.readFileSync(Path.join(doc, src), "utf8") : inline, page);
    }
    var validate = data => VM.runInContext(`require("./load.js").loadText('.IMPORT "../n.jsg"; D { n:N }', "http://a.example/x/")
      .then(parsed => Schema(parsed).validator().validate(${data}).length)`, page);
    expect(await validate('{ n:"1" }')).to.equal(0);
    expect(await validate('{ n:"x" }')).to.equal(1);
  });
});
