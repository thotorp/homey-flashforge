'use strict';

// The Adventurer 4 reports no remaining time, only progress in percent.
// The estimate is therefore observed: we measure how fast the percentage climbs
// and convert that to minutes.
//
// Prints progress unevenly (the first layers are slow, infill is fast), so a
// simple "time spent / percent" calculation jumps around. Instead we fit a
// least-squares line through the latest measurements within a window.
// That dampens the noise without getting stuck in the start of the job.

const VINDU_MS = 20 * 60 * 1000;   // look back at most 20 minutes
const MIN_PUNKTER = 3;             // fewer than this is not a trend
const MIN_SPENN = 1.5;             // percentage points: below this the slope is noise

class EtaEstimator {
  constructor({ vindu = VINDU_MS } = {}) {
    this.vindu = vindu;
    this.punkter = [];
  }

  /** Reset when a new job starts: the previous job's pace says nothing. */
  reset() {
    this.punkter = [];
  }

  /**
   * @param {number} prosent  0-100
   * @param {number} [naa]    time in ms, injectable for the sake of the tests
   * @returns {number|null}   remaining minutes, or null when the data is too thin
   */
  update(prosent, naa = Date.now()) {
    if (!Number.isFinite(prosent)) return null;

    // Progress going backwards means a new job, not a negative speed.
    const forrige = this.punkter[this.punkter.length - 1];
    if (forrige && prosent < forrige.p - 1) this.reset();

    this.punkter.push({ t: naa, p: prosent });
    this.punkter = this.punkter.filter((pt) => naa - pt.t <= this.vindu);

    return this.estimate(prosent, naa);
  }

  estimate(prosent, naa = Date.now()) {
    const pts = this.punkter;
    if (pts.length < MIN_PUNKTER) return null;
    if (pts[pts.length - 1].p - pts[0].p < MIN_SPENN) return null;

    // Least-squares slope: percentage points per millisecond.
    const n = pts.length;
    const t0 = pts[0].t;
    let sx = 0; let sy = 0; let sxy = 0; let sxx = 0;
    for (const { t, p } of pts) {
      const x = t - t0;
      sx += x; sy += p; sxy += x * p; sxx += x * x;
    }
    const nevner = n * sxx - sx * sx;
    if (nevner === 0) return null;
    const stigning = (n * sxy - sx * sy) / nevner;
    if (!(stigning > 0)) return null;

    const igjen = Math.max(0, 100 - prosent);
    const minutter = igjen / stigning / 60000;
    if (!Number.isFinite(minutter) || minutter > 60 * 24 * 7) return null;

    return Math.round(minutter);
  }
}

module.exports = { EtaEstimator };
