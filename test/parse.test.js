'use strict';

const test = require('node:test');
const assert = require('node:assert');
const parse = require('../lib/parse');

// Svarene under er kopiert ordrett fra en Adventurer 4 med firmware v2.3.3.

const M115 = 'CMD M115 Received.\r\n'
  + 'Machine Type: Flashforge Adventurer 4\r\n'
  + 'Machine Name: Adventurer4\r\n'
  + 'Firmware: v2.3.3\r\n'
  + 'SN: SNADVB9100874\r\n'
  + 'X: 220 Y: 200 Z: 250\r\n'
  + 'Tool Count: 1\r\n'
  + 'Mac Address:88:A9:A7:95:28:30\r\n \r\nok\r\n';

const M119 = 'CMD M119 Received.\r\n'
  + 'Endstop: X-max:0 Y-max:0 Z-max:1\r\n'
  + 'MachineStatus: READY\r\n'
  + 'MoveMode: READY\r\n'
  + 'Status: S:1 L:0 J:0 F:0\r\n'
  + 'LED: 1\r\n'
  + 'CurrentFile: \r\nok\r\n';

test('parseInfo leser maskinens identitet', () => {
  const i = parse.parseInfo(M115);
  assert.strictEqual(i.type, 'Flashforge Adventurer 4');
  assert.strictEqual(i.firmware, 'v2.3.3');
  assert.strictEqual(i.serial, 'SNADVB9100874');
  assert.strictEqual(i.toolCount, 1);
  assert.deepStrictEqual(i.volume, { x: 220, y: 200, z: 250 });
});

test('parseInfo mister ikke kolonene i MAC-adressen', () => {
  assert.strictEqual(parse.parseInfo(M115).mac, '88:A9:A7:95:28:30');
});

test('parseStatus leser tilstand, lys og flagg', () => {
  const s = parse.parseStatus(M119);
  assert.strictEqual(s.machineStatus, 'READY');
  assert.strictEqual(s.led, true);
  assert.strictEqual(s.currentFile, null);
  assert.deepStrictEqual(s.flags, { S: 1, L: 0, J: 0, F: 0 });
});

test('parseStatus ser at lyset er slatt av', () => {
  assert.strictEqual(parse.parseStatus(M119.replace('LED: 1', 'LED: 0')).led, false);
});

test('parseTemperatures leser malt og onsket', () => {
  const t = parse.parseTemperatures('CMD M105 Received.\r\nT0:214/220 B:58/60\r\nok\r\n');
  assert.deepStrictEqual(t.nozzle, { current: 214, target: 220 });
  assert.deepStrictEqual(t.bed, { current: 58, target: 60 });
});

test('parseProgress leser prosent og lag', () => {
  const p = parse.parseProgress('CMD M27 Received.\r\nSD printing byte 37/100\r\nLayer: 84/312\r\nok\r\n');
  assert.strictEqual(p.percent, 37);
  assert.strictEqual(p.layer, 84);
  assert.strictEqual(p.layerTotal, 312);
});

test('parseProgress deler ikke paa null', () => {
  const p = parse.parseProgress('CMD M27 Received.\r\nSD printing byte 0/0\r\nLayer: 0/0\r\nok\r\n');
  assert.strictEqual(p.percent, null);
});

test('tilstand skiller pause fra utskrift', () => {
  assert.strictEqual(parse.tilstand({ machineStatus: 'READY', moveMode: 'READY' }), 'ready');
  assert.strictEqual(parse.tilstand({ machineStatus: 'BUILDING_FROM_SD', moveMode: 'MOVING' }), 'printing');
  // Skriveren blir staende paa BUILDING_FROM_SD ogsa mens jobben er i pause.
  assert.strictEqual(parse.tilstand({ machineStatus: 'BUILDING_FROM_SD', moveMode: 'PAUSED' }), 'paused');
  assert.strictEqual(parse.tilstand({ machineStatus: 'BUILDING_COMPLETED', moveMode: 'READY' }), 'completed');
});

test('tilstand mister ikke ukjente statuser', () => {
  assert.strictEqual(parse.tilstand({ machineStatus: 'HOMING', moveMode: '' }), 'homing');
  assert.strictEqual(parse.tilstand({ machineStatus: null, moveMode: null }), 'unknown');
});

test('parseFileList leser den binaere fillista', () => {
  const navn = ['/data/20mm_Box.gx', '/data/Façade_V1.gx', '/data/tee.gx'];
  const deler = [Buffer.from([0x44, 0xaa, 0xaa, 0x44]), lengde(navn.length)];
  for (const n of navn) {
    const b = Buffer.from(n, 'utf8');
    deler.push(Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(b.length), b);
  }
  const buf = Buffer.concat([Buffer.from('CMD M661 Received.\r\nok\r\n'), ...deler]);

  assert.deepStrictEqual(parse.parseFileList(buf), navn);
  assert.strictEqual(parse.fileListExpected(buf), 3);
});

test('parseFileList gir det den rakk naar blokka er avkuttet', () => {
  const b = Buffer.from('/data/en.gx', 'utf8');
  const buf = Buffer.concat([
    Buffer.from([0x44, 0xaa, 0xaa, 0x44]), lengde(2),
    Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(b.length), b,
    Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(99), // lover mer enn som kom
  ]);
  assert.deepStrictEqual(parse.parseFileList(buf), ['/data/en.gx']);
});

function lengde(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
