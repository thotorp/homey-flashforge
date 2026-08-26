'use strict';

const Homey = require('homey');
const { FlashforgeClient } = require('../../lib/flashforge-client');
const { grabFrame } = require('../../lib/mjpeg');
const { EtaEstimator } = require('../../lib/eta');

// Hvor mange avlesninger paa rad som ma feile for enheten meldes utilgjengelig.
// Skriveren nekter av og til en tilkobling mens den snakker med FlashPrint,
// og enkelthikk skal ikke fargelegge enheten rod.
const FEIL_FOR_UTE = 3;

class AdventurerDevice extends Homey.Device {
  async onInit() {
    this.tilstand = null;        // raa tilstand: ready | printing | paused | completed
    this.sisteJobb = null;       // siste kjente filnavn, ogsa etter at jobben er ferdig
    this.framdrift = null;       // prosent, brukt av progress_passed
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

    this.log(`Adventurer paa ${this.getSetting('host')} startet`);
    this.plan(1000);
  }

  /** Capabilities lagt til i senere versjoner mangler paa enheter som alt er paret. */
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
   * Verdiene tas fra newSettings og ikke fra getSetting: innstillingene er
   * ikke lagret enda naar denne kjorer, saa getSetting ville gitt oss den
   * gamle adressen og bygd en klient mot maskina brukeren nettopp forlot.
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
      // settOppKamera leser innstillingen selv, saa den maa vente til den
      // er lagret.
      this.homey.setTimeout(() => this.settOppKamera().catch((e) => this.error('kamera:', e.message)), 1500);
    }
  }

  // -------------------------------------------------------------- avlesning

  plan(om) {
    if (this.poll) this.homey.clearTimeout(this.poll);
    this.poll = this.homey.setTimeout(() => this.lesAv().catch((e) => this.error('avlesning:', e.message)), om);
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
      this.log(`avlesning feilet (${this.feilPaaRad}): ${e.message}`);
    } finally {
      // Skriveren slipper forbindelsen mellom rundene, slik at FlashPrint
      // og mobilappen kan komme til.
      this.klient.disconnect();
      this.plan(this.nesteIntervall());
    }
  }

  async oppdater({ status, temps, progress, state }) {
    const forrigeTilstand = this.tilstand;
    const forrigeFramdrift = this.framdrift;

    // --- temperaturer -------------------------------------------------
    if (temps.nozzle) {
      await this.sett('measure_temperature.nozzle', temps.nozzle.current);
      await this.sett('target_temperature.nozzle', temps.nozzle.target);
    }
    if (temps.bed) {
      await this.sett('measure_temperature.bed', temps.bed.current);
      await this.sett('target_temperature.bed', temps.bed.target);
    }

    // --- lys ----------------------------------------------------------
    if (status.led !== null) await this.sett('chamber_light', status.led);

    // --- jobb ---------------------------------------------------------
    // Navnet huskes: skriveren tommer CurrentFile i det jobben er ferdig,
    // og da ville ferdig-varselet kommet uten a si hva som ble ferdig.
    const jobb = filnavn(status.currentFile);
    const skriver = state === 'printing' || state === 'paused';
    if (skriver && jobb) this.sisteJobb = jobb;
    await this.sett('print_job', skriver && jobb ? jobb : '—');

    // --- framdrift ----------------------------------------------------
    if (skriver && progress.percent !== null) {
      this.framdrift = progress.percent;
      await this.sett('print_progress', progress.percent);
      await this.sett(
        'print_layer',
        progress.layerTotal ? `${progress.layer} / ${progress.layerTotal}` : String(progress.layer ?? '—'),
      );
      // Estimatet fryses i pause - klokka gar, men jobben star stille.
      const igjen = state === 'printing' ? this.eta.update(progress.percent) : this.getCapabilityValue('print_remaining');
      await this.sett('print_remaining', igjen);
    } else {
      this.framdrift = null;
      await this.sett('print_progress', state === 'completed' ? 100 : 0);
      await this.sett('print_layer', '—');
      await this.sett('print_remaining', null);
    }

    // --- tilstand -----------------------------------------------------
    this.tilstand = state;
    await this.sett('printer_state', this.tilstandTekst(state));

    if (forrigeTilstand !== null && forrigeTilstand !== state) {
      await this.paaTilstandsskifte(forrigeTilstand, state, jobb);
    }
    if (forrigeTilstand === null && state === 'printing') {
      // Appen startet midt i en utskrift; da er ikke dette en ny jobb.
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
    // Ferdig-varselet skal ogsa komme naar skriveren gar rett fra utskrift
    // til klar, noe den gjor hvis panelet kvitterer ut jobben med en gang.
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

  /** setCapabilityValue som ikke velter avlesningen naar en verdi mangler. */
  async sett(capability, verdi) {
    if (verdi === undefined) return;
    if (!this.hasCapability(capability)) return;
    if (this.getCapabilityValue(capability) === verdi) return;
    await this.setCapabilityValue(capability, verdi).catch((e) => this.error(`${capability}:`, e.message));
  }

  // ---------------------------------------------------------------- kamera

  kameraValg() {
    return {
      host: this.getSetting('host'),
      port: this.getSetting('camera_port') || 8080,
    };
  }

  /**
   * SDK-en har ingen removeCameraImage, saa bildet kan ikke tas bort igjen
   * naar det forst er registrert. Vi registrerer det derfor bare naar
   * kameraet er slatt paa, og lar strommen si fra hvis det slas av etterpa -
   * feltet blir staaende til appen starter neste gang.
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

  /** Et ferskt enkeltbilde som egen brikke, til varsler og flowkort. */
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

  // --------------------------------------------------------------- styring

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
