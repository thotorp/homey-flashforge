'use strict';

const net = require('node:net');
const parse = require('./parse');

const DEFAULT_PORT = 8899;
const DEFAULT_TIMEOUT = 6000;

// The printer accepts one client at a time on 8899. The app therefore connects,
// fetches what it needs and disconnects again, so that FlashPrint and the mobile
// app are not locked out between readings.
//
// Control (~M601) is only needed for writing. All readings (M115, M119, M105
// and M27) reply without it, so the app never takes control away from a print
// that is driven from another program.

class FlashforgeError extends Error {
  constructor(melding, kode) {
    super(melding);
    this.name = 'FlashforgeError';
    this.code = kode || 'ERR';
  }
}

class FlashforgeClient {
  constructor({ host, port = DEFAULT_PORT, timeout = DEFAULT_TIMEOUT } = {}) {
    if (!host) throw new FlashforgeError('Missing address', 'NO_HOST');
    this.host = host;
    this.port = port;
    this.timeout = timeout;
    this.socket = null;
    this.ko = Promise.resolve();
  }

  connect() {
    if (this.socket) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host: this.host, port: this.port });
      sock.setNoDelay(true);
      const opp = setTimeout(() => {
        sock.destroy();
        reject(new FlashforgeError(`No contact with ${this.host}:${this.port}`, 'TIMEOUT'));
      }, this.timeout);

      sock.once('connect', () => {
        clearTimeout(opp);
        this.socket = sock;
        // An empty error listener only to prevent an uncaught exception: the real
        // handling is in _send. If we called disconnect() from here,
        // removeAllListeners would tear off _send's own listeners, and a real
        // error would come back as a meaningless timeout instead.
        sock.on('error', () => {});
        sock.on('close', () => { this.socket = null; });
        resolve();
      });
      sock.once('error', (e) => {
        clearTimeout(opp);
        reject(new FlashforgeError(`No contact with ${this.host}:${this.port}: ${e.message}`, 'ECONN'));
      });
    });
  }

  disconnect() {
    const sock = this.socket;
    this.socket = null;
    if (sock) {
      sock.removeAllListeners();
      sock.destroy();
    }
  }

  /**
   * Sends a command and reads until "ok". The commands are serialised in a queue:
   * the printer mixes up the replies if two are sent at once, and then there is no
   * way back to which reply belonged to what.
   *
   * @param {string} cmd    the command without tilde and line break, e.g. "M119"
   * @param {object} [opt]  binary: keep reading after "ok" (only ~M661)
   */
  send(cmd, opt = {}) {
    const jobb = this.ko.then(() => this._send(cmd, opt));
    // The queue must not break down because a single command failed.
    this.ko = jobb.catch(() => {});
    return jobb;
  }

  async _send(cmd, { binary = false } = {}) {
    await this.connect();
    const sock = this.socket;

    return new Promise((resolve, reject) => {
      let buf = Buffer.alloc(0);
      let ferdig = false;
      let stille = null;

      const rydd = () => {
        clearTimeout(opp);
        clearTimeout(stille);
        sock.removeListener('data', paaData);
        sock.removeListener('error', paaFeil);
        sock.removeListener('close', paaLukket);
      };
      const ferdigMed = (verdi) => {
        if (ferdig) return;
        ferdig = true;
        rydd();
        resolve(verdi);
      };
      const feil = (e) => {
        if (ferdig) return;
        ferdig = true;
        rydd();
        this.disconnect();
        reject(e);
      };

      const opp = setTimeout(
        () => feil(new FlashforgeError(`The printer did not reply to ${cmd}`, 'TIMEOUT')),
        this.timeout,
      );
      const paaFeil = (e) => feil(new FlashforgeError(e.message, 'ESOCKET'));
      const paaLukket = () => (binary && buf.length ? ferdigMed(buf) : feil(new FlashforgeError('The connection was broken', 'ECLOSED')));

      const paaData = (d) => {
        buf = Buffer.concat([buf, d]);
        if (binary) {
          // The file list comes after "ok". The block is complete when the number
          // of files it promises can be read out; otherwise we wait for silence.
          const lovet = parse.fileListExpected(buf);
          if (lovet !== null && parse.parseFileList(buf).length >= lovet) return ferdigMed(buf);
          clearTimeout(stille);
          stille = setTimeout(() => ferdigMed(buf), 700);
          return;
        }
        if (/(^|\r?\n)ok\b/.test(buf.toString('latin1'))) ferdigMed(buf.toString('latin1'));
      };

      sock.on('data', paaData);
      sock.once('error', paaFeil);
      sock.once('close', paaLukket);
      sock.write(`~${cmd}\r\n`);
    });
  }

  // ------------------------------------------------------------- reading

  async getInfo() {
    return parse.parseInfo(await this.send('M115'));
  }

  async getStatus() {
    return parse.parseStatus(await this.send('M119'));
  }

  async getTemperatures() {
    return parse.parseTemperatures(await this.send('M105'));
  }

  async getProgress() {
    return parse.parseProgress(await this.send('M27'));
  }

  /** Everything the app needs in one round, in the order the printer likes best. */
  async poll() {
    const status = await this.getStatus();
    const temps = await this.getTemperatures();
    const progress = await this.getProgress();
    return { status, temps, progress, state: parse.tilstand(status) };
  }

  async listFiles() {
    return parse.parseFileList(await this.send('M661', { binary: true }));
  }

  // -------------------------------------------------------------- control

  /**
   * Write commands require control. Control is released again right away,
   * so that the printer's own panel and FlashPrint are not locked out.
   */
  async medKontroll(fn) {
    const svar = await this.send('M601 S1');
    if (!/Control Success/i.test(svar)) {
      throw new FlashforgeError('The printer did not give control - is it busy in another program?', 'NO_CONTROL');
    }
    try {
      return await fn();
    } finally {
      await this.send('M602').catch(() => {});
    }
  }

  setLight(paa) {
    const v = paa ? 255 : 0;
    return this.medKontroll(() => this.send(`M146 r${v} g${v} b${v} F0`));
  }

  pause() {
    return this.medKontroll(() => this.send('M25'));
  }

  resume() {
    return this.medKontroll(() => this.send('M24'));
  }

  cancel() {
    return this.medKontroll(() => this.send('M26'));
  }

  setNozzleTemperature(grader) {
    return this.medKontroll(() => this.send(`M104 S${Math.round(grader)} T0`));
  }

  setBedTemperature(grader) {
    return this.medKontroll(() => this.send(`M140 S${Math.round(grader)} T0`));
  }

  /** Starts a file that is already stored in the printer's memory. */
  startPrint(sti) {
    return this.medKontroll(async () => {
      await this.send(`M23 0:${sti}`);
    });
  }
}

module.exports = { FlashforgeClient, FlashforgeError, DEFAULT_PORT };
