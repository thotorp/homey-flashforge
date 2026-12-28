'use strict';

const Homey = require('homey');

class FlashforgeApp extends Homey.App {
  async onInit() {
    // The cards are fetched once and shared, so the devices do not need the
    // card names scattered around.
    this.trigger = {
      started: this.homey.flow.getDeviceTriggerCard('print_started'),
      finished: this.homey.flow.getDeviceTriggerCard('print_finished'),
      paused: this.homey.flow.getDeviceTriggerCard('print_paused'),
      progress: this.homey.flow.getDeviceTriggerCard('progress_passed'),
      stateChanged: this.homey.flow.getDeviceTriggerCard('state_changed'),
      unreachable: this.homey.flow.getDeviceTriggerCard('printer_unreachable'),
    };

    // Progress jumps several percent at a time, so the card must check whether
    // the threshold was crossed by the jump, not whether it was hit exactly.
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

    // The finished notification should arrive even if the camera is off or busy.
    // An empty image is nicer than a card that does not run.
    this.tomtBilde = await this.homey.images.createImage();
    this.tomtBilde.setStream(async (stream) => {
      stream.write(TOM_PNG);
      stream.end();
    });

    this.log('Flashforge Adventurer started');
  }
}

// 1x1 transparent PNG.
const TOM_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

module.exports = FlashforgeApp;
