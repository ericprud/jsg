module.exports = {
  parser: require('./lib/jsg.js'),
  parseFile: require('./lib/load.js'),
  schema: require('./lib/json-grammar.js'),
  lint: require('./lib/lint.js')
};
