'use strict';

// Parsers for the text replies from the Flashforge printer's TCP API. Each command
// replies with "CMD Mxxx Received.", a few lines of payload and finally "ok".
// The fields are verified against an Adventurer 4 with firmware v2.3.3.

/**
 * Picks the value of a "Key: value" field without being confused by colons in
 * the value: the MAC address is full of them.
 *
 * The whitespace is matched with [ \t] and not \s: \s includes line breaks, and
 * then an empty field like "CurrentFile: " would take its value from the next line.
 */
function felt(tekst, navn) {
  const m = tekst.match(new RegExp(`^[ \\t]*${navn}[ \\t]*:[ \\t]*(.*)$`, 'im'));
  return m ? m[1].trim() : null;
}

/** ~M115: machine info. */
function parseInfo(svar) {
  const dim = svar.match(/^\s*X:\s*(\d+)\s+Y:\s*(\d+)\s+Z:\s*(\d+)\s*$/im);
  return {
    type: felt(svar, 'Machine Type'),
    name: felt(svar, 'Machine Name'),
    firmware: felt(svar, 'Firmware'),
    serial: felt(svar, 'SN'),
    mac: felt(svar, 'Mac Address'),
    toolCount: Number(felt(svar, 'Tool Count')) || 1,
    volume: dim ? { x: Number(dim[1]), y: Number(dim[2]), z: Number(dim[3]) } : null,
  };
}

/**
 * ~M119: state. MachineStatus is the one the user sees; MoveMode tells pause
 * from printing, because MachineStatus stays on BUILDING_FROM_SD also while
 * the job is paused.
 */
function parseStatus(svar) {
  const led = felt(svar, 'LED');
  const s = felt(svar, 'Status');
  const flagg = {};
  if (s) {
    for (const [, nokkel, verdi] of s.matchAll(/([A-Z]):(\d+)/g)) flagg[nokkel] = Number(verdi);
  }
  return {
    machineStatus: felt(svar, 'MachineStatus'),
    moveMode: felt(svar, 'MoveMode'),
    endstop: felt(svar, 'Endstop'),
    led: led === null ? null : led === '1',
    currentFile: felt(svar, 'CurrentFile') || null,
    flags: flagg,
  };
}

/** ~M105: "T0:25/0 B:15/0", that is measured/target for nozzle and plate. */
function parseTemperatures(svar) {
  const les = (nokkel) => {
    const m = svar.match(new RegExp(`${nokkel}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)\\s*/\\s*(-?\\d+(?:\\.\\d+)?)`, 'i'));
    return m ? { current: Number(m[1]), target: Number(m[2]) } : null;
  };
  return { nozzle: les('T0') || les('T'), bed: les('B') };
}

/**
 * ~M27: progress. The printer reports "SD printing byte 12/100", which is
 * percent and not bytes despite the wording. The layer numbers are the reliable
 * ones when the job was started from the printer's own memory.
 */
function parseProgress(svar) {
  const b = svar.match(/byte\s+(\d+)\s*\/\s*(\d+)/i);
  const l = svar.match(/Layer\s*:\s*(\d+)\s*\/\s*(\d+)/i);
  const nevner = b ? Number(b[2]) : 0;
  return {
    percent: b && nevner > 0 ? Math.round((Number(b[1]) / nevner) * 100) : null,
    layer: l ? Number(l[1]) : null,
    layerTotal: l ? Number(l[2]) : null,
  };
}

/**
 * ~M661: the file list. After "ok" comes a binary block: magic 0x44AAAA44,
 * the number of files as 4 byte big-endian, and then one entry per file with
 * the separator 0x3A3AA3A3, the length as 4 byte big-endian and the name in UTF-8.
 */
const FILE_MAGIC = Buffer.from([0x44, 0xaa, 0xaa, 0x44]);
const FILE_SEP = Buffer.from([0x3a, 0x3a, 0xa3, 0xa3]);

function parseFileList(buf) {
  const start = buf.indexOf(FILE_MAGIC);
  if (start < 0) return [];
  const antall = buf.readUInt32BE(start + 4);
  const filer = [];
  let p = start + 8;
  while (filer.length < antall) {
    const sep = buf.indexOf(FILE_SEP, p);
    if (sep < 0 || sep + 8 > buf.length) break;
    const len = buf.readUInt32BE(sep + 4);
    if (sep + 8 + len > buf.length) break;
    filer.push(buf.toString('utf8', sep + 8, sep + 8 + len));
    p = sep + 8 + len;
  }
  return filer;
}

/** Number of files the list promises, so the reader knows when the block is complete. */
function fileListExpected(buf) {
  const start = buf.indexOf(FILE_MAGIC);
  return start >= 0 && buf.length >= start + 8 ? buf.readUInt32BE(start + 4) : null;
}

/**
 * Translates the printer's raw state into the four states the app cares
 * about. Unknown statuses are passed through as they are rather than disappearing.
 */
function tilstand({ machineStatus, moveMode }) {
  const m = (machineStatus || '').toUpperCase();
  const mm = (moveMode || '').toUpperCase();
  if (mm === 'PAUSED' || m === 'PAUSED') return 'paused';
  if (m === 'BUILDING_FROM_SD' || mm === 'MOVING') return 'printing';
  if (m === 'BUILDING_COMPLETED') return 'completed';
  if (m === 'READY') return 'ready';
  if (!m) return 'unknown';
  return m.toLowerCase();
}

module.exports = {
  parseInfo,
  parseStatus,
  parseTemperatures,
  parseProgress,
  parseFileList,
  fileListExpected,
  tilstand,
};
