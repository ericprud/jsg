var load = require('./lib/load.js');

module.exports = {
  parser: require('./lib/jsg.js'),
  load: load.load,
  loadText: load.loadText,
  parseFile: load.parseFile,
  schema: require('./lib/json-grammar.js'),
  lint: require('./lib/lint.js')
};
