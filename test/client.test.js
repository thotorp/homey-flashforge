'use strict';

const test = require('node:test');
const assert = require('node:assert');
const net = require('node:net');
const { FlashforgeClient } = require('../lib/flashforge-client');

// En falsk Adventurer 4 som spiller av de ordrette svarene fra en ekte
// skriver med firmware v2.3.3, inkludert saerhetene: fillista kommer som en
// binaerblokk etter "ok", og skriveren tar bare en klient om gangen.

const SVAR = {
  M115: 'CMD M115 Received.\r\nMachine Type: Flashforge Adventurer 4\r\n'
    + 'Machine Name: Adventurer4\r\nFirmware: v2.3.3\r\nSN: SNADVB9100874\r\n'
    + 'X: 220 Y: 200 Z: 250\r\nTool Count: 1\r\nMac Address:88:A9:A7:95:28:30\r\n \r\nok\r\n',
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
 * @param {boolean} [opt.nekterKontroll]  svarer paa M601 som om noen andre styrer
 * @param {boolean} [opt.stum]            svarer ikke i det hele tatt
 * @param {boolean} [opt.legger_pa]       lukker forbindelsen uten a svare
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
          // Skriveren sender blokka i to biter; klienten ma tale a sy sammen.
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

test('leser info uten a be om kontroll', async () => {
  const { server, port, mottatt } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    const info = await k.getInfo();
    assert.strictEqual(info.type, 'Flashforge Adventurer 4');
    // Det viktigste i hele appen: avlesning skal ikke stenge ute FlashPrint.
    assert.ok(!mottatt.some((m) => m.startsWith('M601')), `sendte ${mottatt}`);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('poll henter status, temperatur og framdrift i en runde', async () => {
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

test('leser fillista selv om blokka kommer i biter', async () => {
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

test('tar kontroll for en endring og slipper den igjen', async () => {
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

test('slipper kontrollen ogsa naar kommandoen feiler', async () => {
  const { server, port, mottatt } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    await k.medKontroll(async () => { throw new Error('noe gikk galt'); }).catch(() => {});
    assert.ok(mottatt.includes('M602'), `sendte ${mottatt}`);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('sier fra naar et annet program styrer skriveren', async () => {
  const { server, port } = await startFalskSkriver({ nekterKontroll: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    await assert.rejects(() => k.pause(), /kontroll/i);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('kommandoer blandes ikke naar de sendes samtidig', async () => {
  const { server, port } = await startFalskSkriver();
  const k = new FlashforgeClient({ host: '127.0.0.1', port });
  try {
    const [info, status, temps] = await Promise.all([k.getInfo(), k.getStatus(), k.getTemperatures()]);
    assert.strictEqual(info.serial, 'SNADVB9100874');
    assert.strictEqual(status.machineStatus, 'BUILDING_FROM_SD');
    assert.strictEqual(temps.bed.target, 60);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('gir opp med en forstaelig feil naar skriveren tier', async () => {
  const { server, port } = await startFalskSkriver({ stum: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port, timeout: 300 });
  try {
    await assert.rejects(() => k.getStatus(), (e) => e.code === 'TIMEOUT');
  } finally {
    k.disconnect();
    server.close();
  }
});

test('sier at forbindelsen rok, ikke at den gikk ut paa tid', async () => {
  // Skriveren legger paa naar et annet program tar kontrollen. Da skal
  // feilen si nettopp det - ikke vente ut hele tidsavbruddet og lyve.
  const { server, port } = await startFalskSkriver({ legger_pa: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port, timeout: 5000 });
  const start = Date.now();
  try {
    await assert.rejects(() => k.getStatus(), (e) => e.code === 'ECLOSED' || e.code === 'ESOCKET');
    assert.ok(Date.now() - start < 2000, `brukte ${Date.now() - start} ms - ventet ut tidsavbruddet`);
  } finally {
    k.disconnect();
    server.close();
  }
});

test('koen overlever at en kommando feilet', async () => {
  const { server, port } = await startFalskSkriver({ stum: true });
  const k = new FlashforgeClient({ host: '127.0.0.1', port, timeout: 300 });
  await k.getStatus().catch(() => {});
  server.close();
  k.disconnect();

  // Ny skriver pa ny port: klienten skal ikke sitte fast i den forrige feilen.
  const neste = await startFalskSkriver();
  const k2 = new FlashforgeClient({ host: '127.0.0.1', port: neste.port });
  try {
    assert.strictEqual((await k2.getStatus()).machineStatus, 'BUILDING_FROM_SD');
  } finally {
    k2.disconnect();
    neste.server.close();
  }
});
