/** Loads JSG schemas and the schemas that they import, from files or the web. */
var jsgParser = require("./jsg.js").parser;

/** The absolute URL of a URL or path. Paths are relative to the current directory or, in a browser, to the page. */
function locationToURL (location) {
  location = String(location);
  if (/^[a-z][a-z0-9+.-]+:/i.test(location)) // C: is a drive
    return new URL(location).href;
  return typeof document !== "undefined" ? new URL(location, document.baseURI).href :
    require("url").pathToFileURL(location || "./").href;
}

/** The absolute URL of a .IMPORT, which is a URL reference, relative to the schema that it's in. */
function resolveImport (ref, from) {
  var url = new URL(ref, from);
  url.hash = "";
  if (["file:", "http:", "https:"].indexOf(url.protocol) === -1)
    throw Error("can't load " + url.href + ", imported by " + from + ": unsupported scheme");
  if (url.protocol === "file:" && !from.startsWith("file:"))
    throw Error("can't load " + url.href + ", imported by " + from + ": schemas from the web can't import local files");
  return typeof document === "undefined" && url.protocol === "file:" ? // one spelling for each file
    require("url").pathToFileURL(require("url").fileURLToPath(url)).href : url.href;
}

function readFileURL (url) {
  return { url: url, text: require("fs").readFileSync(new URL(url), "utf8") };
}

async function readURL (url) {
  if (url.startsWith("file:") && typeof document === "undefined")
    return readFileURL(url);
  var response = await fetch(url);
  if (!response.ok)
    throw Error(response.status + " " + response.statusText);
  // Redirects change what relative references are relative to.
  return { url: response.url || url, text: await response.text() };
}

function importError (url, from, e) {
  return Error("can't load " + url + (from ? ", imported by " + from : "") + ": " + e.message, { cause: e });
}

function parseWith (text, yy) {
  var parser = new jsgParser.Parser();
  parser.yy = Object.assign({}, jsgParser.yy, yy);
  return parser.parse(text);
}

/** Parses the text of a schema. Its imports are relative to base, a URL or path. Returns a promise. */
async function loadText (text, base) {
  var files = new Map(); // the URL that was asked for -> { url, text }

  // The parser is synchronous, so get everything first.
  async function gather (text, url) {
    var refs;
    try {
      refs = parseWith(text, { importsOnly: true });
    } catch (e) {
      if (url !== base) e.message = "in " + url + ": " + e.message;
      throw e;
    }
    await Promise.all(refs.map(async ref => {
      var wanted = resolveImport(ref, url);
      if (files.has(wanted)) return; // whoever asked first waits for it
      files.set(wanted, null);
      var loaded;
      try {
        loaded = await readURL(wanted);
      } catch (e) {
        throw importError(wanted, url, e);
      }
      files.set(wanted, loaded);
      await gather(loaded.text, loaded.url);
    }));
  }

  base = locationToURL(base === undefined ? "" : base);
  await gather(text, base);
  return parseWith(text, { url: base, load: (ref, from) => files.get(resolveImport(ref, from)) });
}

/** Parses the schema at a path or a file:, http: or https: URL. Returns a promise. */
async function loadSchema (location) {
  var url = locationToURL(location), loaded;
  try {
    loaded = await readURL(url);
  } catch (e) {
    throw importError(url, null, e);
  }
  return loadText(loaded.text, loaded.url);
}

/** Parses the schema at a path or a file: URL, synchronously, so it can't import anything from the web. */
function parseFile (location) {
  function read (url, from) {
    if (!url.startsWith("file:"))
      throw importError(url, from, Error("parseFile only reads files; use load"));
    try {
      return readFileURL(url);
    } catch (e) {
      throw importError(url, from, e);
    }
  }
  var main = read(locationToURL(location));
  return parseWith(main.text, { url: main.url, load: (ref, from) => read(resolveImport(ref, from), from) });
}

module.exports = { load: loadSchema, loadText: loadText, parseFile: parseFile };
