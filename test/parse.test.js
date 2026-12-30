'use strict';

const test = require('node:test');
const assert = require('node:assert');
const parse = require('../lib/parse');

// Example replies in the format an Adventurer 4 with firmware v2.3.3 uses.

const M115 = 'CMD M115 Received.\r\n'
  + 'Machine Type: Flashforge Adventurer 4\r\n'
  + 'Machine Name: Adventurer4\r\n'
  + 'Firmware: v2.3.3\r\n'
  + 'SN: SNADVA1234567\r\n'
  + 'X: 220 Y: 200 Z: 250\r\n'
  + 'Tool Count: 1\r\n'
  + 'Mac Address:88:A9:A7:00:00:01\r\n \r\nok\r\n';

const M119 = 'CMD M119 Received.\r\n'
  + 'Endstop: X-max:0 Y-max:0 Z-max:1\r\n'
  + 'MachineStatus: READY\r\n'
  + 'MoveMode: READY\r\n'
  + 'Status: S:1 L:0 J:0 F:0\r\n'
  + 'LED: 1\r\n'
  + 'CurrentFile: \r\nok\r\n';

test('parseInfo reads the machine\'s identity', () => {
  const i = parse.parseInfo(M115);
  assert.strictEqual(i.type, 'Flashforge Adventurer 4');
  assert.strictEqual(i.firmware, 'v2.3.3');
  assert.strictEqual(i.serial, 'SNADVA1234567');
  assert.strictEqual(i.toolCount, 1);
  assert.deepStrictEqual(i.volume, { x: 220, y: 200, z: 250 });
});

test('parseInfo does not lose the colons in the MAC address', () => {
  assert.strictEqual(parse.parseInfo(M115).mac, '88:A9:A7:00:00:01');
});

test('parseStatus reads state, light and flags', () => {
  const s = parse.parseStatus(M119);
  assert.strictEqual(s.machineStatus, 'READY');
  assert.strictEqual(s.led, true);
  assert.strictEqual(s.currentFile, null);
  assert.deepStrictEqual(s.flags, { S: 1, L: 0, J: 0, F: 0 });
});

test('parseStatus sees that the light is off', () => {
  assert.strictEqual(parse.parseStatus(M119.replace('LED: 1', 'LED: 0')).led, false);
});

test('parseTemperatures reads measured and target', () => {
  const t = parse.parseTemperatures('CMD M105 Received.\r\nT0:214/220 B:58/60\r\nok\r\n');
  assert.deepStrictEqual(t.nozzle, { current: 214, target: 220 });
  assert.deepStrictEqual(t.bed, { current: 58, target: 60 });
});

test('parseProgress reads percent and layers', () => {
  const p = parse.parseProgress('CMD M27 Received.\r\nSD printing byte 37/100\r\nLayer: 84/312\r\nok\r\n');
  assert.strictEqual(p.percent, 37);
  assert.strictEqual(p.layer, 84);
  assert.strictEqual(p.layerTotal, 312);
});

test('parseProgress does not divide by zero', () => {
  const p = parse.parseProgress('CMD M27 Received.\r\nSD printing byte 0/0\r\nLayer: 0/0\r\nok\r\n');
  assert.strictEqual(p.percent, null);
});

test('tilstand tells pause from printing', () => {
  assert.strictEqual(parse.tilstand({ machineStatus: 'READY', moveMode: 'READY' }), 'ready');
  assert.strictEqual(parse.tilstand({ machineStatus: 'BUILDING_FROM_SD', moveMode: 'MOVING' }), 'printing');
  // The printer stays on BUILDING_FROM_SD also while the job is paused.
  assert.strictEqual(parse.tilstand({ machineStatus: 'BUILDING_FROM_SD', moveMode: 'PAUSED' }), 'paused');
  assert.strictEqual(parse.tilstand({ machineStatus: 'BUILDING_COMPLETED', moveMode: 'READY' }), 'completed');
});

test('tilstand does not lose unknown statuses', () => {
  assert.strictEqual(parse.tilstand({ machineStatus: 'HOMING', moveMode: '' }), 'homing');
  assert.strictEqual(parse.tilstand({ machineStatus: null, moveMode: null }), 'unknown');
});

test('parseFileList reads the binary file list', () => {
  const navn = ['/data/calibration_cube.gx', '/data/Fenêtre_V2.gx', '/data/clip.gx'];
  const deler = [Buffer.from([0x44, 0xaa, 0xaa, 0x44]), lengde(navn.length)];
  for (const n of navn) {
    const b = Buffer.from(n, 'utf8');
    deler.push(Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(b.length), b);
  }
  const buf = Buffer.concat([Buffer.from('CMD M661 Received.\r\nok\r\n'), ...deler]);

  assert.deepStrictEqual(parse.parseFileList(buf), navn);
  assert.strictEqual(parse.fileListExpected(buf), 3);
});

test('parseFileList returns what it got when the block is truncated', () => {
  const b = Buffer.from('/data/en.gx', 'utf8');
  const buf = Buffer.concat([
    Buffer.from([0x44, 0xaa, 0xaa, 0x44]), lengde(2),
    Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(b.length), b,
    Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(99), // promises more than arrived
  ]);
  assert.deepStrictEqual(parse.parseFileList(buf), ['/data/en.gx']);
});

function lengde(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}
