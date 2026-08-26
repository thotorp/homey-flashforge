'use strict';

// Parsere for tekstsvarene fra Flashforge-skriverens TCP-API. Hver kommando
// svarer med "CMD Mxxx Received.", et par linjer nyttelast og til slutt "ok".
// Feltene er verifisert mot en Adventurer 4 med firmware v2.3.3.

/**
 * Plukker verdien til et "Nokkel: verdi"-felt uten a bli forvirret av kolon i
 * verdien - MAC-adressen er full av dem.
 *
 * Mellomrommene matches med [ \t] og ikke \s: \s tar med linjeskift, og da
 * ville et tomt felt som "CurrentFile: " hentet verdien sin fra neste linje.
 */
function felt(tekst, navn) {
  const m = tekst.match(new RegExp(`^[ \\t]*${navn}[ \\t]*:[ \\t]*(.*)$`, 'im'));
  return m ? m[1].trim() : null;
}

/** ~M115 - maskininfo. */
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
 * ~M119 - tilstand. MachineStatus er den brukeren ser; MoveMode skiller
 * pause fra utskrift, for MachineStatus blir staende paa BUILDING_FROM_SD
 * ogsa mens jobben star i pause.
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

/** ~M105 - "T0:25/0 B:15/0", altsaa maalt/onsket for dyse og plate. */
function parseTemperatures(svar) {
  const les = (nokkel) => {
    const m = svar.match(new RegExp(`${nokkel}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)\\s*/\\s*(-?\\d+(?:\\.\\d+)?)`, 'i'));
    return m ? { current: Number(m[1]), target: Number(m[2]) } : null;
  };
  return { nozzle: les('T0') || les('T'), bed: les('B') };
}

/**
 * ~M27 - framdrift. Skriveren rapporterer "SD printing byte 12/100", altsaa
 * prosent og ikke bytes tross ordlyden. Lagtallene er de palitelige naar
 * jobben er startet fra skriverens eget minne.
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
 * ~M661 - fillista. Etter "ok" folger en binaerblokk: magic 0x44AAAA44,
 * antall filer som 4 byte big-endian, og deretter ett innslag per fil med
 * skilletegnet 0x3A3AA3A3, lengde som 4 byte big-endian og navnet i UTF-8.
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

/** Antall filer lista lover, slik at leseren vet naar blokka er komplett. */
function fileListExpected(buf) {
  const start = buf.indexOf(FILE_MAGIC);
  return start >= 0 && buf.length >= start + 8 ? buf.readUInt32BE(start + 4) : null;
}

/**
 * Oversetter skriverens rastilstand til de fire tilstandene appen bryr seg
 * om. Ukjente statuser slippes gjennom som de er framfor a bli borte.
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
