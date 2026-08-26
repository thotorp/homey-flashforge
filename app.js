'use strict';

const Homey = require('homey');

class FlashforgeApp extends Homey.App {
  async onInit() {
    // Kortene hentes en gang og deles, slik at enhetene slipper a kjenne
    // kortnavnene spredt utover.
    this.trigger = {
      started: this.homey.flow.getDeviceTriggerCard('print_started'),
      finished: this.homey.flow.getDeviceTriggerCard('print_finished'),
      paused: this.homey.flow.getDeviceTriggerCard('print_paused'),
      progress: this.homey.flow.getDeviceTriggerCard('progress_passed'),
      stateChanged: this.homey.flow.getDeviceTriggerCard('state_changed'),
      unreachable: this.homey.flow.getDeviceTriggerCard('printer_unreachable'),
    };

    // Framdriften hopper flere prosent om gangen, saa kortet ma sjekke om
    // grensa ble passert i spranget - ikke om den ble truffet paa.
    this.trigger.progress.registerRunListener(async (args, state) => (
      state.fra < args.percent && state.til >= args.percent
    ));

    this.homey.flow.getConditionCard('is_printing')
      .registerRunListener(async (args) => args.device.tilstand === 'printing');

    this.homey.flow.getConditionCard('state_is')
      .registerRunListener(async (args) => args.device.tilstand === args.state);

    this.homey.flow.getConditionCard('progress_above')
      .registerRunListener(async (args) => (args.device.getCapabilityValue('print_progress') || 0) > args.percent);

    this.homey.flow.getActionCard('pause_print')
      .registerRunListener(async (args) => args.device.pause());

    this.homey.flow.getActionCard('resume_print')
      .registerRunListener(async (args) => args.device.fortsett());

    this.homey.flow.getActionCard('cancel_print')
      .registerRunListener(async (args) => args.device.avbryt());

    this.homey.flow.getActionCard('set_light')
      .registerRunListener(async (args) => args.device.settLys(args.state === 'on'));

    this.homey.flow.getActionCard('preheat')
      .registerRunListener(async (args) => args.device.forvarm(args.nozzle, args.bed));

    const startFil = this.homey.flow.getActionCard('start_file');
    startFil.registerRunListener(async (args) => args.device.startFil(args.file.id));
    startFil.registerArgumentAutocompleteListener('file', async (sok, args) => {
      const filer = await args.device.listFiler();
      return filer
        .map((sti) => ({ id: sti, name: sti.split('/').pop() }))
        .filter((f) => f.name.toLowerCase().includes(sok.toLowerCase()));
    });

    this.homey.flow.getActionCard('take_snapshot')
      .registerRunListener(async (args) => {
        const bilde = await args.device.lagSnapshot();
        if (!bilde) throw new Error(this.homey.__('error.camera_off'));
        return { snapshot: bilde };
      });

    // Ferdig-varselet skal komme selv om kameraet er avslatt eller opptatt.
    // Et tomt bilde er finere enn et kort som ikke kjorer.
    this.tomtBilde = await this.homey.images.createImage();
    this.tomtBilde.setStream(async (stream) => {
      stream.write(TOM_PNG);
      stream.end();
    });

    this.log('Flashforge Adventurer startet');
  }
}

// 1x1 gjennomsiktig PNG.
const TOM_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

module.exports = FlashforgeApp;
