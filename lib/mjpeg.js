'use strict';

const net = require('node:net');

// Kameraet i Adventurer 4 kjorer MJPG-Streamer paa port 8080. Bare
// ?action=stream svarer - ?action=snapshot og / henger uten a svare, saa
// et enkeltbilde ma klippes ut av stromen.
//
// Serveren tar en klient om gangen. Derfor kobler vi ned med en gang vi har
// et bilde: holder appen stromen apen, far verken Flashforge-appen eller
// nettleseren se kameraet. Det er ogsa grunnen til at Homey bare henter
// bilde naar noen faktisk ser paa det.

const SOI = Buffer.from([0xff, 0xd8]); // start of image
const EOI = Buffer.from([0xff, 0xd9]); // end of image

const DEFAULT_CAMERA_PORT = 8080;
const DEFAULT_PATH = '/?action=stream';

class MjpegError extends Error {
  constructor(melding, kode) {
    super(melding);
    this.name = 'MjpegError';
    this.code = kode || 'ERR';
  }
}

/**
 * Henter ett JPEG-bilde fra en MJPEG-strom.
 *
 * @param {object}  opt
 * @param {string}  opt.host
 * @param {number} [opt.port=8080]
 * @param {string} [opt.path='/?action=stream']
 * @param {number} [opt.timeout=8000]
 * @param {number} [opt.maxBytes=4194304]  vern mot en strom som aldri gir EOI
 * @returns {Promise<Buffer>} et komplett JPEG-bilde
 */
function grabFrame({
  host,
  port = DEFAULT_CAMERA_PORT,
  path = DEFAULT_PATH,
  timeout = 8000,
  maxBytes = 4 * 1024 * 1024,
} = {}) {
  if (!host) return Promise.reject(new MjpegError('Mangler adresse', 'NO_HOST'));

  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    sock.setNoDelay(true);

    let buf = Buffer.alloc(0);
    let ferdig = false;

    const avslutt = (feil, bilde) => {
      if (ferdig) return;
      ferdig = true;
      clearTimeout(klokke);
      sock.removeAllListeners();
      sock.destroy();
      if (feil) reject(feil); else resolve(bilde);
    };

    const klokke = setTimeout(
      () => avslutt(new MjpegError(`Kameraet paa ${host}:${port} svarte ikke`, 'TIMEOUT')),
      timeout,
    );

    sock.on('connect', () => {
      sock.write(
        `GET ${path} HTTP/1.0\r\n`
        + `Host: ${host}:${port}\r\n`
        + 'Accept: */*\r\n'
        + 'Connection: close\r\n\r\n',
      );
    });

    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);

      // Forste bilde starter etter HTTP- og deldokument-hodene. A lete etter
      // SOI framfor a tolke hodene gjor oss upavirket av hvordan
      // MJPG-Streamer setter opp grensa mellom delene.
      const start = buf.indexOf(SOI);
      if (start < 0) {
        if (buf.length > maxBytes) avslutt(new MjpegError('Fant ingen JPEG i strommen', 'NO_FRAME'));
        return;
      }
      const slutt = buf.indexOf(EOI, start + 2);
      if (slutt < 0) {
        if (buf.length > maxBytes) avslutt(new MjpegError('Bildet ble aldri avsluttet', 'NO_FRAME'));
        return;
      }
      avslutt(null, buf.subarray(start, slutt + 2));
    });

    sock.on('error', (e) => avslutt(new MjpegError(`Kameraet svarte ikke: ${e.message}`, 'ECONN')));
    sock.on('close', () => avslutt(new MjpegError('Kameraet lukket forbindelsen uten a sende bilde', 'ECLOSED')));
  });
}

module.exports = { grabFrame, MjpegError, DEFAULT_CAMERA_PORT };
