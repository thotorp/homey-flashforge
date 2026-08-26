'use strict';

// Adventurer 4 rapporterer ingen gjenstaende tid - bare framdrift i prosent.
// Estimatet er derfor observert: vi maler hvor fort prosenten stiger og
// regner om til minutter.
//
// Utskrifter gar ujevnt - forste lag er trege, infill er raskt - saa en
// enkel "tid brukt / prosent"-utregning spretter. Vi legger i stedet en
// minste kvadraters linje gjennom de siste malingene innenfor et vindu.
// Det demper stotet uten a henge fast i starten av jobben.

const VINDU_MS = 20 * 60 * 1000;   // se maksimalt 20 minutter tilbake
const MIN_PUNKTER = 3;             // farre enn dette er ikke en trend
const MIN_SPENN = 1.5;             // prosentpoeng - under dette er stigningen stoy

class EtaEstimator {
  constructor({ vindu = VINDU_MS } = {}) {
    this.vindu = vindu;
    this.punkter = [];
  }

  /** Nullstilles naar en ny jobb starter - forrige jobbs tempo sier ingenting. */
  reset() {
    this.punkter = [];
  }

  /**
   * @param {number} prosent  0-100
   * @param {number} [naa]    tidspunkt i ms, injiserbart for testenes skyld
   * @returns {number|null}   gjenstaende minutter, eller null naar grunnlaget er for tynt
   */
  update(prosent, naa = Date.now()) {
    if (!Number.isFinite(prosent)) return null;

    // Framdrift som gar bakover betyr ny jobb, ikke en negativ hastighet.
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

    // Minste kvadraters stigning: prosentpoeng per millisekund.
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
