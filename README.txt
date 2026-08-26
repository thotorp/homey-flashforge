Follow a Flashforge Adventurer from Homey, over your own network.

The printer speaks a small text protocol on port 8899 and serves its camera
on port 8080. Nothing leaves your house: there is no cloud account, no
Flashforge login and no polling of a remote server.

WHAT YOU GET

Status, nozzle and build plate temperature, progress, layer count and the
name of the running job, each on the device page and graphed in Insights
where a graph makes sense.

Time left is worked out here. The printer reports how far along it is but
never how long is left, so the app measures how fast the percentage climbs
and converts that to minutes. It uses a least-squares fit over a moving
window rather than plain elapsed-over-percent, because the first layers are
slow and infill is fast, and a naive figure jumps around.

THE CAMERA

The built-in camera appears as a camera image on the device, and the flow
card "Take a camera image" hands back an image tag you can attach to a
notification - a photo of the plate the moment a print finishes. A card that
hands something back is an advanced card, so that one lives in Advanced
Flows; the print-finished trigger carries its image in an ordinary Flow too.

The camera serves one viewer at a time. That is a limit of the printer, not
of this app, and it is the usual reason the Flashforge app shows nothing:
something else already has the stream. The app therefore fetches a frame
only when someone is actually looking, and lets go immediately afterwards.

READINGS DO NOT TAKE OVER THE PRINTER

Flashforge printers hand control to one program at a time. This app reads
status, temperature and progress without asking for control, and takes it
only for the moment it needs to change something - light, temperature,
pause, resume, stop - then releases it again. FlashPrint, the Flashforge app
and the printer's own panel keep working alongside Homey.

FLOWS

A print starts, is paused, passes a chosen percentage, or finishes. The
finished card carries both the job name and a camera image.

The printer stops responding, which fires once after several missed
readings rather than on a single hiccup.

Conditions for whether the printer is printing, what its status is, and
whether progress is past a given point.

Actions to pause, resume and stop a print, turn the light on or off,
preheat the nozzle and plate, take a camera image, and start a file that is
already stored on the printer.

FINDING THE PRINTER

The app looks for printers by itself when you add a device. If yours does
not turn up - some networks block the broadcast it relies on - type the IP
address instead. Give the printer a fixed address in your router either
way, so it does not move and take the device with it.

TESTED ON

Adventurer 4, firmware v2.3.3. The protocol is shared across the Adventurer
3 and 4 families and the Guider series, so those should work; the newer
Adventurer 5M and AD5X use a different API and are not supported.
