'use strict';

const Homey = require('homey');
const { FlashforgeClient, DEFAULT_PORT } = require('../../lib/flashforge-client');
const { DEFAULT_CAMERA_PORT } = require('../../lib/mjpeg');
const { discover } = require('../../lib/discover');

class AdventurerDriver extends Homey.Driver {
  async onInit() {
    this.log('Flashforge Adventurer driver started');
  }

  /**
   * A custom pairing view instead of the list_devices template: the template cannot
   * be driven from a custom view, and we need a custom view to be able to offer
   * a manual IP when discovery does not find the printer. The view therefore
   * creates the device itself with Homey.createDevice.
   */
  async onPair(session) {
    session.setHandler('discover', async () => {
      let egenIp = null;
      try {
        // getLocalAddress returns "192.168.1.10:80"; we only need the address,
        // and only to know which subnet to search.
        const adr = await this.homey.cloud.getLocalAddress();
        egenIp = String(adr).split(':')[0];
      } catch (e) {
        this.error('Could not find Homey\'s own address:', e.message);
      }

      const funn = await discover({ localAddress: egenIp, timeout: 3000 });
      this.log(`Discovery found ${funn.length} printer(s)`);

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

    // Manual address: the same check as for a discovery hit, so the user learns
    // whether it is the wrong address or a printer that does not speak this language.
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

      // The serial number follows the printer, not the address, so the device survives
      // the IP changing. Without a serial number we fall back to the address.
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

  /** Asks an address who it is. Throws with an explanatory message. */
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
