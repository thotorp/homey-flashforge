'use strict';

const Homey = require('homey');
const { FlashforgeClient, DEFAULT_PORT } = require('../../lib/flashforge-client');
const { DEFAULT_CAMERA_PORT } = require('../../lib/mjpeg');
const { discover } = require('../../lib/discover');

class AdventurerDriver extends Homey.Driver {
  async onInit() {
    this.log('Flashforge Adventurer-driveren startet');
  }

  /**
   * Egen paringsvisning framfor list_devices-malen: malen lar seg ikke drive
   * fra en egen visning, og vi trenger en egen visning for a kunne tilby
   * manuell IP naar oppdagelsen ikke finner skriveren. Visningen oppretter
   * derfor enheten selv med Homey.createDevice.
   */
  async onPair(session) {
    session.setHandler('discover', async () => {
      let egenIp = null;
      try {
        // getLocalAddress gir "192.168.1.10:80"; vi trenger bare adressen,
        // og bare for a vite hvilket subnett vi skal lete i.
        const adr = await this.homey.cloud.getLocalAddress();
        egenIp = String(adr).split(':')[0];
      } catch (e) {
        this.error('Fant ikke Homeys egen adresse:', e.message);
      }

      const funn = await discover({ localAddress: egenIp, timeout: 3000 });
      this.log(`Oppdagelse fant ${funn.length} skriver(e)`);

      const alleredeLagt = new Set(this.getDevices().map((d) => d.getSetting('host')));
      const resultat = [];
      for (const f of funn) {
        const detaljer = await this.hentDetaljer(f.address).catch(() => null);
        resultat.push({
          address: f.address,
          name: detaljer?.type || f.name,
          firmware: detaljer?.firmware || null,
          serial: detaljer?.serial || null,
          reachable: Boolean(detaljer),
          added: alleredeLagt.has(f.address),
        });
      }
      return resultat;
    });

    // Manuell adresse: samme sjekk som for et funn, saa brukeren far vite om
    // det er feil adresse eller en skriver som ikke snakker dette spraket.
    session.setHandler('check', async (input) => {
      const host = String(input?.host || '').trim();
      if (!host) throw new Error(this.homey.__('pair.missing_host'));
      const detaljer = await this.hentDetaljer(host);
      return { address: host, name: detaljer.type, firmware: detaljer.firmware, serial: detaljer.serial };
    });

    session.setHandler('create', async (input) => {
      const host = String(input?.host || '').trim();
      if (!host) throw new Error(this.homey.__('pair.missing_host'));
      const detaljer = await this.hentDetaljer(host);

      // Serienummeret folger skriveren, ikke adressen, saa enheten overlever
      // at IP-en endrer seg. Uten serienummer faller vi tilbake til adressen.
      const id = detaljer.serial || detaljer.mac || host;

      return {
        name: detaljer.type || detaljer.name || 'Flashforge Adventurer',
        data: { id },
        store: {
          model: detaljer.type || null,
          firmware: detaljer.firmware || null,
        },
        settings: {
          host,
          port: DEFAULT_PORT,
          camera_enabled: true,
          camera_port: DEFAULT_CAMERA_PORT,
          poll_printing: 10,
          poll_idle: 60,
        },
      };
    });
  }

  /** Sporr en adresse om hvem den er. Kaster med en forklarende tekst. */
  async hentDetaljer(host) {
    const klient = new FlashforgeClient({ host, port: DEFAULT_PORT, timeout: 5000 });
    try {
      const info = await klient.getInfo();
      if (!info.type && !info.serial) throw new Error(this.homey.__('pair.not_flashforge'));
      return info;
    } catch (e) {
      if (e.code === 'TIMEOUT' || e.code === 'ECONN') {
        throw new Error(this.homey.__('pair.no_answer', { host }));
      }
      throw e;
    } finally {
      klient.disconnect();
    }
  }
}

module.exports = AdventurerDriver;
