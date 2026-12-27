# Flashforge for Homey

Follow a Flashforge Adventurer 3D printer from Homey, over your own network.

The printer speaks a small text protocol on port 8899 and serves its camera on
port 8080. Nothing leaves your house: there is no cloud account, no Flashforge
login and no polling of a remote server.

## Install

Test version in the Homey App Store:
<https://homey.app/a/com.thomastorp.flashforge/test/>

## Features

- Status, nozzle and build plate temperature, progress, layer count and the name
  of the running job, graphed in Insights where a graph makes sense
- Time left, worked out by the app
- The built-in camera as a camera image, also as an image tag in Flows
- Chamber light, pause, resume, stop and preheat

### Time left

The printer reports how far along it is but never how long is left, so the app
measures how fast the percentage climbs and converts that to minutes. It uses a
least-squares fit over a moving window rather than plain elapsed-over-percent,
because the first layers are slow and infill is fast, and a naive figure jumps
around.

### The camera

The camera serves one viewer at a time. That is a limit of the printer, not of
this app, and it is the usual reason the Flashforge app shows nothing: something
else already has the stream. The app therefore fetches a frame only when someone
is actually looking, and lets go immediately afterwards.

### Readings do not take over the printer

Flashforge printers hand control to one program at a time. This app reads
status, temperature and progress without asking for control, and takes it only
for the moment it needs to change something, then releases it again. FlashPrint,
the Flashforge app and the printer's own panel keep working alongside Homey.

## Flow cards

| Type | Card |
| --- | --- |
| Trigger | A print starts |
| Trigger | A print finishes (carries the job name and a camera image) |
| Trigger | A print is paused |
| Trigger | Progress passes a chosen percentage |
| Trigger | The status changes |
| Trigger | The printer stops responding (once, after several missed readings) |
| Condition | The printer is / is not printing |
| Condition | The status is / is not a given status |
| Condition | Progress is / is not above a given percentage |
| Action | Pause, resume or stop the print |
| Action | Turn the light on or off |
| Action | Preheat the nozzle and plate |
| Action | Start a file already stored on the printer |
| Action | Take a camera image (Advanced Flow, returns an image tag) |

## Setup

Add the device in Homey. The app looks for printers by itself. If yours does not
turn up, because some networks block the broadcast it relies on, type the IP
address instead. Either way, give the printer a fixed address in your router so
it does not move and take the device with it.

## Supported printers

Tested on an **Adventurer 4** with firmware v2.3.3. The protocol is shared across
the Adventurer 3 and 4 families and the Guider series, so those should work. The
newer Adventurer 5M and AD5X use a different API and are not supported.

## Development

```bash
npm test
homey app validate --level publish
homey app install
```

The app and driver images are generated without external dependencies:

```bash
node tools/make-icons.js
```

## License

MIT, see [LICENSE](LICENSE). Not affiliated with Flashforge.
