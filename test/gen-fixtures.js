// Regenerates test/fixtures/*.txt from test/scenarios.js
'use strict';
const fs = require('fs');
const path = require('path');
const sc = require('./scenarios');
const dir = path.join(__dirname, 'fixtures');
const want = {
  'lvm-ready': () => sc.lvm('ready'), 'lvm-after': () => sc.lvm('after'), 'lvm-after-bad': () => sc.lvm('after-bad'),
  'gpfs-ready': () => sc.gpfs('ready'), 'gpfs-after': () => sc.gpfs('after'),
  'oracle-before': () => sc.oracle('before'), 'oracle-ready': () => sc.oracle('ready'), 'oracle-after': () => sc.oracle('after'), 'oracle-after-bad': () => sc.oracle('after-bad'),
  'powerha-ready': () => sc.powerha('ready'), 'powerha-after': () => sc.powerha('after'),
  'vios-ready': () => sc.vios('ready'), 'vios-after': () => sc.vios('after'),
};
for (const [n, f] of Object.entries(want)) {
  fs.writeFileSync(path.join(dir, n + '.txt'), f());
}
console.log('fixtures:', Object.keys(want).length);
