'use strict';

const Homey = require('homey');
const { FlashforgeClient } = require('../../lib/flashforge-client');
const { grabFrame } = require('../../lib/mjpeg');
const { EtaEstimator } = require('../../lib/eta');

// How many readings in a row must fail before the device is reported unavailable.
// The printer occasionally refuses a connection while it is talking to FlashPrint,
// and a single hiccup should not paint the device red.
const FEIL_FOR_UTE = 3;

class AdventurerDevice extends Homey.Device {
  async onInit() {
    this.tilstand = null;        // raw state: ready | printing | paused | completed
    this.sisteJobb = null;       // last known file name, also after the job is finished
    this.framdrift = null;       // percent, used by progress_passed
    this.feilPaaRad = 0;
    this.meldtUte = false;
    this.eta = new EtaEstimator();
    this.poll = null;

    await this.migrerCapabilities();

    this.klient = new FlashforgeClient({
      host: this.getSetting('host'),
      port: this.getSetting('port') || 8899,
    });

    this.registerCapabilityListener('chamber_light', (verdi) => this.settLys(verdi));
    this.registerCapabilityListener('target_temperature.nozzle', (verdi) => this.settDysetemperatur(verdi));
    this.registerCapabilityListener('target_temperature.bed', (verdi) => this.settPlatetemperatur(verdi));

    await this.settOppKamera();

    this.log(`Adventurer at ${this.getSetting('host')} started`);
    this.plan(1000);
  }

  /** Capabilities added in later versions are missing on devices that are already paired. */
  async migrerCapabilities() {
    const skalHa = [
      'printer_state', 'print_progress', 'print_layer', 'print_remaining', 'print_job',
      'measure_temperature.nozzle', 'measure_temperature.bed',
      'target_temperature.nozzle', 'target_temperature.bed', 'chamber_light',
    ];
    for (const c of skalHa) {
      if (!this.hasCapability(c)) await this.addCapability(c).catch((e) => this.error(`addCapability ${c}:`, e.message));
    }
  }

  async onUninit() {
    this.stopp();
  }

  async onDeleted() {
    this.stopp();
  }

  stopp() {
    if (this.poll) {
      this.homey.clearTimeout(this.poll);
      this.poll = null;
    }
    if (this.klient) this.klient.disconnect();
  }

  /**
   * The values are taken from newSettings and not from getSetting: the settings
   * have not been saved yet when this runs, so getSetting would give us the old
   * address and build a client against the machine the user just left.
   */
  async onSettings({ newSettings, changedKeys }) {
    if (changedKeys.includes('host') || changedKeys.includes('port')) {
      this.stopp();
      this.klient = new FlashforgeClient({
        host: newSettings.host,
        port: newSettings.port || 8899,
      });
      this.feilPaaRad = 0;
      if (this.meldtUte) {
        this.meldtUte = false;
        await this.setAvailable().catch(() => {});
      }
      this.plan(1000);
    }
    if (changedKeys.includes('camera_enabled') && newSettings.camera_enabled) {
      // settOppKamera reads the setting itself, so it has to wait until it
      // has been saved.
      this.homey.setTimeout(() => this.settOppKamera().catch((e) => this.error('camera:', e.message)), 1500);
    }
  }

  // -------------------------------------------------------------- reading

  plan(om) {
    if (this.poll) this.homey.clearTimeout(this.poll);
    this.poll = this.homey.setTimeout(() => this.lesAv().catch((e) => this.error('reading:', e.message)), om);
  }

  nesteIntervall() {
    const skriver = this.tilstand === 'printing' || this.tilstand === 'paused';
    const sek = skriver ? (this.getSetting('poll_printing') || 10) : (this.getSetting('poll_idle') || 60);
    return Math.max(3, sek) * 1000;
  }

  async lesAv() {
    try {
      const data = await this.klient.poll();
      this.feilPaaRad = 0;
      if (this.meldtUte) {
        this.meldtUte = false;
        await this.setAvailable().catch(() => {});
      }
      await this.oppdater(data);
    } catch (e) {
      this.feilPaaRad += 1;
      this.klient.disconnect();
      if (this.feilPaaRad >= FEIL_FOR_UTE && !this.meldtUte) {
        this.meldtUte = true;
        await this.setUnavailable(this.homey.__('error.unreachable')).catch(() => {});
        this.homey.app.trigger.unreachable.trigger(this, {}, {}).catch((f) => this.error('trigger:', f.message));
      }
      this.log(`reading failed (${this.feilPaaRad}): ${e.message}`);
    } finally {
      // The printer drops the connection between rounds, so that FlashPrint
      // and the mobile app can get in.
      this.klient.disconnect();
      this.plan(this.nesteIntervall());
    }
  }

  async oppdater({ status, temps, progress, state }) {
    const forrigeTilstand = this.tilstand;
    const forrigeFramdrift = this.framdrift;

    // --- temperatures -------------------------------------------------
    if (temps.nozzle) {
      await this.sett('measure_temperature.nozzle', temps.nozzle.current);
      await this.sett('target_temperature.nozzle', temps.nozzle.target);
    }
    if (temps.bed) {
      await this.sett('measure_temperature.bed', temps.bed.current);
      await this.sett('target_temperature.bed', temps.bed.target);
    }

    // --- light --------------------------------------------------------
    if (status.led !== null) await this.sett('chamber_light', status.led);

    // --- job ----------------------------------------------------------
    // The name is remembered: the printer clears CurrentFile when the job finishes,
    // and then the finished notification would not say what had finished.
    const jobb = filnavn(status.currentFile);
    const skriver = state === 'printing' || state === 'paused';
    if (skriver && jobb) this.sisteJobb = jobb;
    await this.sett('print_job', skriver && jobb ? jobb : '—');

    // --- progress -----------------------------------------------------
    if (skriver && progress.percent !== null) {
      this.framdrift = progress.percent;
      await this.sett('print_progress', progress.percent);
      await this.sett(
        'print_layer',
        progress.layerTotal ? `${progress.layer} / ${progress.layerTotal}` : String(progress.layer ?? '—'),
      );
      // The estimate is frozen during a pause: the clock runs, but the job stands still.
      const igjen = state === 'printing' ? this.eta.update(progress.percent) : this.getCapabilityValue('print_remaining');
      await this.sett('print_remaining', igjen);
    } else {
      this.framdrift = null;
      await this.sett('print_progress', state === 'completed' ? 100 : 0);
      await this.sett('print_layer', '—');
      await this.sett('print_remaining', null);
    }

    // --- state --------------------------------------------------------
    this.tilstand = state;
    await this.sett('printer_state', this.tilstandTekst(state));

    if (forrigeTilstand !== null && forrigeTilstand !== state) {
      await this.paaTilstandsskifte(forrigeTilstand, state, jobb);
    }
    if (forrigeTilstand === null && state === 'printing') {
      // The app started in the middle of a print, so this is not a new job.
      this.eta.reset();
    }

    if (this.framdrift !== null && forrigeFramdrift !== null && this.framdrift > forrigeFramdrift) {
      this.homey.app.trigger.progress
        .trigger(this, {}, { fra: forrigeFramdrift, til: this.framdrift })
        .catch((e) => this.error('trigger:', e.message));
    }
  }

  async paaTilstandsskifte(fra, til, jobb) {
    const app = this.homey.app;
    const navn = jobb || this.sisteJobb || '—';

    app.trigger.stateChanged.trigger(this, { state: til }, {}).catch((e) => this.error('trigger:', e.message));

    if (til === 'printing' && fra !== 'paused') {
      this.eta.reset();
      app.trigger.started.trigger(this, { job: navn }, {}).catch((e) => this.error('trigger:', e.message));
    }
    if (til === 'paused') {
      app.trigger.paused.trigger(this, { job: navn }, {}).catch((e) => this.error('trigger:', e.message));
    }
    // The finished notification should also arrive when the printer goes straight
    // from printing to ready, which it does if the panel acknowledges the job at once.
    if ((til === 'completed' || til === 'ready') && (fra === 'printing' || fra === 'paused')) {
      const bilde = await this.lagSnapshot().catch(() => null);
      app.trigger.finished
        .trigger(this, { job: navn, snapshot: bilde || app.tomtBilde }, {})
        .catch((e) => this.error('trigger:', e.message));
    }
  }

  tilstandTekst(state) {
    const kjent = ['ready', 'printing', 'paused', 'completed'];
    return kjent.includes(state) ? this.homey.__(`state.${state}`) : (state || this.homey.__('state.unknown'));
  }

  /** setCapabilityValue that does not upset the reading when a value is missing. */
  async sett(capability, verdi) {
    if (verdi === undefined) return;
    if (!this.hasCapability(capability)) return;
    if (this.getCapabilityValue(capability) === verdi) return;
    await this.setCapabilityValue(capability, verdi).catch((e) => this.error(`${capability}:`, e.message));
  }

  // ---------------------------------------------------------------- camera

  kameraValg() {
    return {
      host: this.getSetting('host'),
      port: this.getSetting('camera_port') || 8080,
    };
  }

  /**
   * The SDK has no removeCameraImage, so the image cannot be taken away again
   * once it has been registered. We therefore only register it when the camera
   * is turned on, and let the stream report it if it is turned off afterwards:
   * the tile stays until the next time the app starts.
   */
  async settOppKamera() {
    if (this.kamera) return;
    if (this.getSetting('camera_enabled') === false) return;

    this.kamera = await this.homey.images.createImage();
    this.kamera.setStream(async (stream) => {
      if (this.getSetting('camera_enabled') === false) throw new Error(this.homey.__('error.camera_off'));
      const bilde = await grabFrame(this.kameraValg());
      stream.write(bilde);
      stream.end();
    });
    await this.setCameraImage('stream', this.homey.__('camera.title'), this.kamera);
  }

  /** A fresh single frame as its own image token, for notifications and flow cards. */
  async lagSnapshot() {
    if (this.getSetting('camera_enabled') === false) return null;
    const data = await grabFrame(this.kameraValg());
    const bilde = await this.homey.images.createImage();
    bilde.setStream(async (stream) => {
      stream.write(data);
      stream.end();
    });
    return bilde;
  }

  // --------------------------------------------------------------- control

  async settLys(paa) {
    await this.klient.setLight(Boolean(paa));
    this.plan(1500);
  }

  async settDysetemperatur(grader) {
    await this.klient.setNozzleTemperature(grader);
    this.plan(1500);
  }

  async settPlatetemperatur(grader) {
    await this.klient.setBedTemperature(grader);
    this.plan(1500);
  }

  async pause() {
    if (this.tilstand !== 'printing') throw new Error(this.homey.__('error.not_printing'));
    await this.klient.pause();
    this.plan(1500);
  }

  async fortsett() {
    if (this.tilstand !== 'paused') throw new Error(this.homey.__('error.not_paused'));
    await this.klient.resume();
    this.plan(1500);
  }

  async avbryt() {
    if (this.tilstand !== 'printing' && this.tilstand !== 'paused') throw new Error(this.homey.__('error.not_printing'));
    await this.klient.cancel();
    this.plan(1500);
  }

  async forvarm(dyse, plate) {
    await this.klient.setNozzleTemperature(dyse);
    await this.klient.setBedTemperature(plate);
    this.plan(1500);
  }

  async listFiler() {
    return this.klient.listFiles();
  }

  async startFil(sti) {
    if (this.tilstand === 'printing' || this.tilstand === 'paused') {
      throw new Error(this.homey.__('error.already_printing'));
    }
    await this.klient.startPrint(sti);
    this.plan(3000);
  }
}

/** "/data/Krokskjuler.gx" -> "Krokskjuler" */
function filnavn(sti) {
  if (!sti) return null;
  const siste = String(sti).split('/').pop();
  return siste.replace(/\.(gx|g|gcode|3mf)$/i, '') || null;
}

module.exports = AdventurerDevice;
