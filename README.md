# Flashforge for Homey

<p align="center">
  <img src="docs/images/overview.png" alt="Flashforge for Homey: the printer and Homey talk directly over the local network" width="100%">
</p>

<p>
  <a href="https://homey.app/a/com.thomastorp.flashforge/test/"><img src="docs/images/badge-homey.svg" alt="Homey: test version"></a>
  <img src="https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fthotorp%2Fhomey-flashforge%2Fmain%2Fapp.json&query=%24.version&label=version&color=2ea44f" alt="App version">
  <img src="https://img.shields.io/badge/Homey%20Pro-%E2%89%A5%2012.2.0-475569" alt="Requires Homey Pro 12.2.0 or newer">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</p>

**[Installation](#installation)** · **[Supported printers](#supported-printers)** · **[Flow cards](#flow-cards)** · **[How it works](#how-it-works)** · **[Development](#development)**

**Flashforge for Homey** follows and controls a Flashforge Adventurer 3D printer over your own
network. Nothing leaves your house: there is no cloud account, no Flashforge login and no
polling of a remote server.

> [!IMPORTANT]
> Tested on an **Adventurer 4**. The newer Adventurer 5M and AD5X use a different API and are
> not supported. See [Supported printers](#supported-printers).

## Highlights

- **Live status.** Nozzle and build plate temperature, progress, layer count and the name of
  the running job, graphed in Insights where a graph makes sense.
- **Time left.** Worked out by the app, because the printer does not report it.
- **The built-in camera.** As a camera image, and as an image tag in Flows.
- **Control.** Chamber light, pause, resume, stop and preheat.
- **Shares the printer.** FlashPrint, the Flashforge app and the printer's own panel keep
  working alongside Homey.

## Installation

1. Install the [test version from the Homey App Store](https://homey.app/a/com.thomastorp.flashforge/test/).
2. Add the device in Homey. The app looks for printers by itself. If yours does not turn up,
   because some networks block the broadcast it relies on, type the IP address instead.
3. Give the printer a fixed address in your router, so it does not move and take the device
   with it.

## Supported printers

Tested on an **Adventurer 4** with firmware v2.3.3. The protocol is shared across
the Adventurer 3 and 4 families and the Guider series, so those should work. The
newer Adventurer 5M and AD5X use a different API and are not supported.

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

## How it works

The printer speaks a small text protocol on port 8899 and serves its camera on port 8080.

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

Version history is in [.homeychangelog.json](.homeychangelog.json).

## Disclaimer

This is a community project. It is not made by, affiliated with or endorsed by Flashforge.
Product names and logos belong to their owners and are used only to show what the app
works with. The Homey logo is a trademark of Athom B.V.

## License

MIT, see [LICENSE](LICENSE).
