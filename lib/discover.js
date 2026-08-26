'use strict';

const dgram = require('node:dgram');

// Flashforge-skrivere lytter paa UDP 19000 og svarer med en 140 bytes blokk
// der de forste 128 er maskinnavnet, nullterminert. Innholdet i pakka vi
// sender spiller ingen rolle - skriveren svarer paa hva som helst - men
// Flashforge sin egen klient sender en 16 bytes blokk som starter paa
// verten sin IP, og den holder vi oss til.
//
// Skriveren svarer paa unicast og paa subnettets rettede kringkasting
// (x.x.x.255), men ikke paa 255.255.255.255. Vi gjor begge deler: den
// rettede kringkastinga finner den vanligvis med det samme, og feiingen
// over alle 254 adressene fanger den opp i nett der kringkasting er filtrert.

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
 * Leter etter skrivere paa det lokale nettet.
 *
 * @param {object}  opt
 * @param {string}  opt.localAddress  Homeys egen IP, brukt til a utlede subnettet
 * @param {number} [opt.timeout=2500] hvor lenge vi lytter etter svar
 * @returns {Promise<Array<{address: string, name: string}>>}
 */
function discover({ localAddress, timeout = 2500 } = {}) {
  return new Promise((resolve) => {
    const funn = new Map();
    const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const pakke = nyttelast(localAddress);

    const avslutt = () => {
      try { sock.close(); } catch { /* allerede lukket */ }
      resolve([...funn.values()]);
    };

    sock.on('message', (msg, rinfo) => {
      if (msg.length < 16) return;
      const navn = lesNavn(msg);
      if (navn) funn.set(rinfo.address, { address: rinfo.address, name: navn });
    });
    sock.on('error', avslutt);

    sock.bind(() => {
      try { sock.setBroadcast(true); } catch { /* uten kringkasting far vi klare oss med feiingen */ }

      const base = String(localAddress || '').split('.').slice(0, 3);
      if (base.length === 3) {
        const prefiks = base.join('.');
        sock.send(pakke, DISCOVERY_PORT, `${prefiks}.255`, () => {});
        // Feiingen spres litt utover; 254 pakker i ett jafs blir sluppet av
        // enkelte rutere, og Homey har ingen hast her.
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
