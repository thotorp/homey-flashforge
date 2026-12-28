'use strict';

const dgram = require('node:dgram');

// Flashforge printers listen on UDP 19000 and reply with a 140 byte block
// where the first 128 are the machine name, null terminated. The contents of the
// packet we send do not matter (the printer replies to anything), but
// Flashforge's own client sends a 16 byte block that starts with the host's IP,
// and we stick to that.
//
// The printer replies to unicast and to the subnet's directed broadcast
// (x.x.x.255), but not to 255.255.255.255. We do both: the directed broadcast
// usually finds it right away, and the sweep over all 254 addresses catches it
// on networks where broadcast is filtered.

const DISCOVERY_PORT = 19000;
const NAVN_LENGDE = 128;

function nyttelast(egenIp) {
  const b = Buffer.alloc(16);
  const deler = String(egenIp || '').split('.').map(Number);
  if (deler.length === 4 && deler.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    Buffer.from(deler).copy(b, 0);
  }
  return b;
}

function lesNavn(msg) {
  const slutt = msg.indexOf(0);
  const navn = msg.toString('latin1', 0, slutt < 0 ? Math.min(msg.length, NAVN_LENGDE) : slutt).trim();
  return navn || null;
}

/**
 * Searches for printers on the local network.
 *
 * @param {object}  opt
 * @param {string}  opt.localAddress  Homey's own IP, used to derive the subnet
 * @param {number} [opt.timeout=2500] how long we listen for replies
 * @returns {Promise<Array<{address: string, name: string}>>}
 */
function discover({ localAddress, timeout = 2500 } = {}) {
  return new Promise((resolve) => {
    const funn = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const pakke = nyttelast(localAddress);

    const avslutt = () => {
      try { sock.close(); } catch { /* already closed */ }
      resolve([...funn.values()]);
    };

    sock.on('message', (msg, rinfo) => {
      if (msg.length < 16) return;
      const navn = lesNavn(msg);
      if (navn) funn.set(rinfo.address, { address: rinfo.address, name: navn });
    });
    sock.on('error', avslutt);

    sock.bind(() => {
      try { sock.setBroadcast(true); } catch { /* without broadcast we have to make do with the sweep */ }

      const base = String(localAddress || '').split('.').slice(0, 3);
      if (base.length === 3) {
        const prefiks = base.join('.');
        sock.send(pakke, DISCOVERY_PORT, `${prefiks}.255`, () => {});
        // The sweep is spread out a little; 254 packets in one gulp get dropped
        // by some routers, and Homey is in no hurry here.
        let i = 1;
        const puls = setInterval(() => {
          for (let n = 0; n < 16 && i < 255; n++, i++) {
            sock.send(pakke, DISCOVERY_PORT, `${prefiks}.${i}`, () => {});
          }
          if (i >= 255) clearInterval(puls);
        }, 40);
        setTimeout(() => clearInterval(puls), timeout);
      }

      setTimeout(avslutt, timeout);
    });
  });
}

module.exports = { discover, DISCOVERY_PORT };
