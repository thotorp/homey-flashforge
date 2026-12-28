'use strict';

const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const { FlashforgeClient } = require('../lib/flashforge-client');

// A fake Adventurer 4 that plays back the verbatim replies from a real printer
// with firmware v2.3.3, including the quirks: the file list arrives as a binary
// block after "ok", and the printer only accepts one client at a time.

const SVAR = {
  M115: 'CMD M115 Received.\r\nMachine Type: Flashforge Adventurer 4\r\n'
    + 'Machine Name: Adventurer4\r\nFirmware: v2.3.3\r\nSN: SNADVA1234567\r\n'
    + 'X: 220 Y: 200 Z: 250\r\nTool Count: 1\r\nMac Address:88:A9:A7:00:00:01\r\n \r\nok\r\n',
  M119: 'CMD M119 Received.\r\nEndstop: X-max:0 Y-max:0 Z-max:1\r\n'
    + 'MachineStatus: BUILDING_FROM_SD\r\nMoveMode: MOVING\r\nStatus: S:1 L:0 J:0 F:0\r\n'
    + 'LED: 1\r\nCurrentFile: Krokskjuler.gx\r\nok\r\n',
  M105: 'CMD M105 Received.\r\nT0:214/220 B:58/60\r\nok\r\n',
  M27: 'CMD M27 Received.\r\nSD printing byte 37/100\r\nLayer: 84/312\r\nok\r\n',
  M601: 'CMD M601 Received.\r\nControl Success V2.1.\r\nok\r\n',
  M602: 'CMD M602 Received.\r\nControl Release.\r\nok\r\n',
  M146: 'CMD M146 Received.\r\nok\r\n',
  M25: 'CMD M25 Received.\r\nok\r\n',
};

function lengde(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
}

function fillisteSvar(navn) {
  const deler = [
    Buffer.from('CMD M661 Received.\r\nok\r\n'),
    Buffer.from([0x44, 0xaa, 0xaa, 0x44]),
    lengde(navn.length),
  ];
  for (const n of navn) {
    const b = Buffer.from(n, 'utf8');
    deler.push(Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]), lengde(b.length), b);
  }
  return Buffer.concat(deler);
}

/**
 * @param {object} [opt]
 * @param {string[]} [opt.filer]
 * @param {boolean} [opt.nekterKontroll]  replies to M601 as if someone else is in control
 * @param {boolean} [opt.stum]            does not reply at all
 * @param {boolean} [opt.legger_pa]       closes the connection without replying
 */
function startFalskSkriver(opt = {}) {
  const mottatt = [];
  const server = net.createServer((sock) => {
    sock.on('data', (d) => {
      for (const linje of d.toString('latin1').split(/\r?\n/).filter(Boolean)) {
        const cmd = linje.replace(/^~/, '').split(' ')[0];
        mottatt.push(linje.replace(/^~/, ''));
        if (opt.legger_pa) { sock.destroy(); return; }
        if (opt.stum) return;

        if (cmd === 'M661') {
          // The printer sends the block in two pieces; the client must be able to stitch them together.
          const hel = fillisteSvar(opt.filer || ['/data/en.gx', '/data/to.gx']);
          sock.write(hel.subarray(0, 30));
          setTimeout(() => sock.write(hel.subarray(30)), 20);
          return;
        }
        if (cmd === 'M601' && opt.nekterKontroll) {
          sock.write('CMD M601 Received.\r\nControl Failed.\r\nok\r\n');
          return;
        }
        sock.write(SVAR[cmd] || `CMD ${cmd} Received.\r\nok\r\n`);
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, mottatt });
    });
  });
}

test('reads info without asking for control', async () => {
  const { server, port, mottatt } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    const info = await k.getInfo();
    assert.strictEqual(info.type, 'Flashforge Adventurer 4');
    // The most important thing in the whole app: reading must not lock out FlashPrint.
    assert.ok(!mottatt.some((m) => m.startsWith('M601')), `sent ${mottatt}`);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('poll fetches status, temperature and progress in one round', async () => {
  const { server, port } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    const d = await k.poll();
    assert.strictEqual(d.state, 'printing');
    assert.strictEqual(d.temps.nozzle.current, 214);
    assert.strictEqual(d.progress.percent, 37);
    assert.strictEqual(d.status.currentFile, 'Krokskjuler.gx');
  } finally {
    k.disconnect();
    server.close();
  }
});

test('reads the file list even when the block arrives in pieces', async () => {
  const filer = ['/data/Krokskjuler.gx', '/data/Façade_V1.gx', '/data/20mm_Box.gx'];
  const { server, port } = await startFalskSkriver({ filer });
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    assert.deepStrictEqual(await k.listFiles(), filer);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('takes control for a change and releases it again', async () => {
  const { server, port, mottatt } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    await k.setLight(true);
    assert.deepStrictEqual(mottatt, ['M601 S1', 'M146 r255 g255 b255 F0', 'M602']);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('releases control also when the command fails', async () => {
  const { server, port, mottatt } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    await k.medKontroll(async () => { throw new Error('something went wrong'); }).catch(() => {});
    assert.ok(mottatt.includes('M602'), `sent ${mottatt}`);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('reports when another program controls the printer', async () => {
  const { server, port } = await startFalskSkriver({ nekterKontroll: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    await assert.rejects(() => k.pause(), /control/i);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('commands are not mixed up when sent at the same time', async () => {
  const { server, port } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    const [info, status, temps] = await Promise.all([k.getInfo(), k.getStatus(), k.getTemperatures()]);
    assert.strictEqual(info.serial, 'SNADVA1234567');
    assert.strictEqual(status.machineStatus, 'BUILDING_FROM_SD');
    assert.strictEqual(temps.bed.target, 60);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('gives up with an understandable error when the printer is silent', async () => {
  const { server, port } = await startFalskSkriver({ stum: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port, timeout: 300 });
  try {
    await assert.rejects(() => k.getStatus(), (e) => e.code === 'TIMEOUT');
  } finally {
    k.disconnect();
    server.close();
  }
});

test('says the connection broke, not that it timed out', async () => {
  // The printer hangs up when another program takes control. The error should
  // then say exactly that, not wait out the whole timeout and lie.
  const { server, port } = await startFalskSkriver({ legger_pa: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port, timeout: 5000 });
  const start = Date.now();
  try {
    await assert.rejects(() => k.getStatus(), (e) => e.code === 'ECLOSED' || e.code === 'ESOCKET');
    assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms - waited out the timeout`);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('the queue survives a failed command', async () => {
  const { server, port } = await startFalskSkriver({ stum: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port, timeout: 300 });
  await k.getStatus().catch(() => {});
  server.close();
  k.disconnect();

  // New printer on a new port: the client must not stay stuck in the previous error.
  const neste = await startFalskSkriver();
  const k2 = new FlashforgeClient({ host: '127.0.0.1', port: neste.port });
  try {
    assert.strictEqual((await k2.getStatus()).machineStatus, 'BUILDING_FROM_SD');
  } finally {
    k2.disconnect();
    neste.server.close();
  }
});
