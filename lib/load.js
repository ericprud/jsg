/** Parses a JSG file and the files that it imports, relative to it. */
var FS = require("fs");
var Path = require("path");
var parser = require("./jsg.js").parser;

module.exports = function parseFile (file) {
  var saved = parser.yy;
  parser.yy = Object.assign({}, saved, {
    url: Path.resolve(file),
    load: function (ref, from) {
      var url = Path.resolve(Path.dirname(from), ref);
      return { url: url, text: FS.readFileSync(url, "utf8") };
    }
  });
  try {
    return parser.parse(FS.readFileSync(file, "utf8"));
  } finally {
    parser.yy = saved;
  }
};
