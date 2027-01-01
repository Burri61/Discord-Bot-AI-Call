const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const dataDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'discord-mod-rules-'));
process.env.BOT_DATA_DIR = dataDirectory;
after(() => fs.rmSync(dataDirectory, { recursive: true, force: true }));

const {
  getRulesSummary, reloadRules, addCustomTrigger, removeCustomTrigger,
  findMatchedTrigger, findMatchedTriggers,
} = require('../src/triggers');

test('starts with an empty list and persists only user-defined rules', () => {
  assert.deepEqual(getRulesSummary(), []);
  assert.equal(findMatchedTrigger('mandarina'), null);

  const [rule] = addCustomTrigger('café');
  reloadRules();
  assert.equal(findMatchedTrigger('¡CAFÉ!').matchedText, 'CAFÉ');
  assert.equal(findMatchedTrigger('cafés'), null);
  assert.equal(findMatchedTrigger('descafé'), null);
  assert.throws(() => addCustomTrigger('Café'), /already exists/);
  assert.deepEqual(removeCustomTrigger(rule.id), []);
});

test('finds repeat occurrences and prefers a longer match at the same position', () => {
  const [literal] = addCustomTrigger('luna');
  const [, expression] = addCustomTrigger('luna (azul|roja)', true);
  assert.throws(() => addCustomTrigger('(', true), SyntaxError);
  assert.deepEqual(
    findMatchedTriggers('luna azul, luna, luna roja').map(({ matchedText }) => matchedText),
    ['luna azul', 'luna', 'luna roja']
  );
  removeCustomTrigger(expression.id);
  removeCustomTrigger(literal.id);
});

test('preserves imported regex behavior without bundling private rules', () => {
  const local = [{ id: 'legacy', word: 'sample', windowsPattern: '/blue (umbrella|hat)/i' }];
  fs.writeFileSync(path.join(dataDirectory, 'custom-triggers.json'), JSON.stringify(local));
  reloadRules();
  assert.equal(findMatchedTrigger('Blue Hat').matchedText, 'Blue Hat');
  assert.equal(findMatchedTrigger('sample'), null);
});
