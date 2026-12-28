'use strict';

const net = require('node:net');

// The camera in the Adventurer 4 runs MJPG-Streamer on port 8080. Only
// ?action=stream replies (?action=snapshot and / hang without replying), so a
// single frame has to be cut out of the stream.
//
// The server accepts one client at a time. We therefore disconnect as soon as we
// have a frame: if the app keeps the stream open, neither the Flashforge app nor
// the browser gets to see the camera. That is also why Homey only fetches an
// image when someone is actually looking at it.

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
 * Fetches one JPEG image from an MJPEG stream.
 *
 * @param {object}  opt
 * @param {string}  opt.host
 * @param {number} [opt.port=8080]
 * @param {string} [opt.path='/?action=stream']
 * @param {number} [opt.timeout=8000]
 * @param {number} [opt.maxBytes=4194304]  guard against a stream that never yields EOI
 * @returns {Promise<Buffer>} a complete JPEG image
 */
function grabFrame({
  host,
  port = DEFAULT_CAMERA_PORT,
  path = DEFAULT_PATH,
  timeout = 8000,
  maxBytes = 4 * 1024 * 1024,
} = {}) {
  if (!host) return Promise.reject(new MjpegError('Missing address', 'NO_HOST'));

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
      () => avslutt(new MjpegError(`The camera at ${host}:${port} did not reply`, 'TIMEOUT')),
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

      // The first image starts after the HTTP and part headers. Looking for SOI
      // instead of parsing the headers makes us independent of how MJPG-Streamer
      // sets up the boundary between the parts.
      const start = buf.indexOf(SOI);
      if (start < 0) {
        if (buf.length > maxBytes) avslutt(new MjpegError('Found no JPEG in the stream', 'NO_FRAME'));
        return;
      }
      const slutt = buf.indexOf(EOI, start + 2);
      if (slutt < 0) {
        if (buf.length > maxBytes) avslutt(new MjpegError('The image was never terminated', 'NO_FRAME'));
        return;
      }
      avslutt(null, buf.subarray(start, slutt + 2));
    });

    sock.on('error', (e) => avslutt(new MjpegError(`The camera did not reply: ${e.message}`, 'ECONN')));
    sock.on('close', () => avslutt(new MjpegError('The camera closed the connection without sending an image', 'ECLOSED')));
  });
}

module.exports = { grabFrame, MjpegError, DEFAULT_CAMERA_PORT };
