'use strict';

const net = require('node:net');
const parse = require('./parse');

const DEFAULT_PORT = 8899;
const DEFAULT_TIMEOUT = 6000;

// Skriveren tar imot en klient om gangen paa 8899. Appen kobler derfor opp,
// henter det den trenger og kobler ned igjen, slik at FlashPrint og
// mobilappen slipper a bli stengt ute mellom avlesningene.
//
// Kontroll (~M601) trengs bare for a skrive. Alle avlesninger - M115, M119,
// M105 og M27 - svarer uten, og appen tar derfor aldri kontrollen fra en
// utskrift som styres fra et annet program.

class FlashforgeError extends Error {
  constructor(melding, kode) {
    super(melding);
    this.name = 'FlashforgeError';
    this.code = kode || 'ERR';
  }
}

class FlashforgeClient {
  constructor({ host, port = DEFAULT_PORT, timeout = DEFAULT_TIMEOUT } = {}) {
    if (!host) throw new FlashforgeError('Mangler adresse', 'NO_HOST');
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
        reject(new FlashforgeError(`Ingen kontakt med ${this.host}:${this.port}`, 'TIMEOUT'));
      }, this.timeout);

      sock.once('connect', () => {
        clearTimeout(opp);
        this.socket = sock;
        // Tom feillytter bare for a hindre en ufanget unntak: den ekte
        // handteringen ligger i _send. Kalte vi disconnect() herfra, ville
        // removeAllListeners rive bort _send sine egne lyttere, og en ekte
        // feil kom tilbake som en intetsigende timeout i stedet.
        sock.on('error', () => {});
        sock.on('close', () => { this.socket = null; });
        resolve();
      });
      sock.once('error', (e) => {
        clearTimeout(opp);
        reject(new FlashforgeError(`Ingen kontakt med ${this.host}:${this.port}: ${e.message}`, 'ECONN'));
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
   * Sender en kommando og leser til "ok". Kommandoene serialiseres i en ko -
   * skriveren blander svarene hvis to sendes samtidig, og da er det ingen vei
   * tilbake til hvilket svar som horte til hva.
   *
   * @param {string} cmd    kommandoen uten tilde og linjeskift, f.eks. "M119"
   * @param {object} [opt]  binary: les videre etter "ok" (bare ~M661)
   */
  send(cmd, opt = {}) {
    const jobb = this.ko.then(() => this._send(cmd, opt));
    // Koen skal ikke bryte sammen fordi en enkelt kommando feilet.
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
        () => feil(new FlashforgeError(`Skriveren svarte ikke paa ${cmd}`, 'TIMEOUT')),
        this.timeout,
      );
      const paaFeil = (e) => feil(new FlashforgeError(e.message, 'ESOCKET'));
      const paaLukket = () => (binary && buf.length ? ferdigMed(buf) : feil(new FlashforgeError('Forbindelsen ble brutt', 'ECLOSED')));

      const paaData = (d) => {
        buf = Buffer.concat([buf, d]);
        if (binary) {
          // Fillista kommer etter "ok". Blokka er komplett naar antallet
          // filer den lover lar seg lese ut - ellers venter vi paa stillhet.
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

  // ------------------------------------------------------------- avlesning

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

  /** Alt appen trenger i en runde, i den rekkefolgen skriveren liker best. */
  async poll() {
    const status = await this.getStatus();
    const temps = await this.getTemperatures();
    const progress = await this.getProgress();
    return { status, temps, progress, state: parse.tilstand(status) };
  }

  async listFiles() {
    return parse.parseFileList(await this.send('M661', { binary: true }));
  }

  // -------------------------------------------------------------- styring

  /**
   * Skrivekommandoer krever kontroll. Kontrollen slippes igjen med en gang,
   * slik at skriverens eget panel og FlashPrint ikke blir laast ute.
   */
  async medKontroll(fn) {
    const svar = await this.send('M601 S1');
    if (!/Control Success/i.test(svar)) {
      throw new FlashforgeError('Skriveren ga ikke kontroll - er den opptatt i et annet program?', 'NO_CONTROL');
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

  /** Starter en fil som allerede ligger i skriverens minne. */
  startPrint(sti) {
    return this.medKontroll(async () => {
      await this.send(`M23 0:${sti}`);
    });
  }
}

module.exports = { FlashforgeClient, FlashforgeError, DEFAULT_PORT };
