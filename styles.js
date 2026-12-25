// The looks you can pick in the panel. Each "look" is a set of dials for shaders.js:
//
//  fireCold, fireMid, fireHot   colours of cracks, sparks and flashes, from dull to brightest
//  charTint, charAmount, charLead, carry
//      colour your surface takes on before it breaks, how strongly, how early, and how much
//      of that colour the loose specks keep
//  grain         how sandy the surface looks
//  ashTint       colour the specks fade to
//  smokeTint, smokeAmount       the haze trailing behind
//  airflow       strength of the breeze: sideways, upwards
//  gravity       pulls specks down (up if negative)
//  swirls        strength of the curls in the air
//  sparks        share of specks that are glowing sparks
//  glowing       how much every speck glows
//  twinkle       glitter
//  strands       1 = hair and clothes come apart in strands and threads
//  puffs         1 = specks become soft puffs of smoke
//  glitch        1 = no dust at all: you break up like a bad video signal
//
// "sign" is the hand sign that plays it (hand-signs.js). Ember has none: it has your snap.
// "start" says where it begins: at your 'hand', at the 'top' of you, or at the 'bottom'.
globalThis.DustSnapStyles = (() => {
  const STYLES = [
    {
      id: 'ember', start: 'hand', sign: null, icon: '🫰', name: 'Ember', swatch: ['#ffdf9e', '#ff5c0f', '#5b1405'],
      look: {
        fireCold: [0.45, 0.05, 0.01], fireMid: [1, 0.36, 0.06], fireHot: [1, 0.88, 0.62],
        charTint: [0.55, 0.48, 0.45], charAmount: 1, charLead: 0.10, carry: 0, grain: 0,
        ashTint: [1, 0.96, 0.92], smokeTint: [0.50, 0.45, 0.41], smokeAmount: 0.26,
        airflow: [1, 1], gravity: 0, swirls: 1, sparks: 0.014, glowing: 0, twinkle: 0,
        strands: 1, puffs: 0, glitch: 0,
      },
    },
    {
      id: 'energy', start: 'hand', sign: 'ILoveYou', icon: '🤟', name: 'Blue energy', swatch: ['#e6fbff', '#1e9bff', '#1b1f8f'],
      look: {
        fireCold: [0.05, 0.08, 0.55], fireMid: [0.10, 0.52, 1], fireHot: [0.86, 0.98, 1],
        charTint: [0.35, 0.55, 0.95], charAmount: 0.8, charLead: 0.16, carry: 0.4, grain: 0,
        ashTint: [0.45, 0.80, 1.5], smokeTint: [0.20, 0.42, 0.85], smokeAmount: 0.16,
        airflow: [0.35, 1.7], gravity: -0.05, swirls: 1.7, sparks: 0.05, glowing: 0.6, twinkle: 0.5,
        strands: 1, puffs: 0, glitch: 0,
      },
    },
    {
      id: 'smoke', start: 'bottom', sign: 'Inverted_L', icon: '👇', name: 'Black smoke', swatch: ['#8d84a0', '#2b2633', '#050407'],
      look: {
        fireCold: [0.01, 0.01, 0.015], fireMid: [0.05, 0.035, 0.07], fireHot: [0.20, 0.16, 0.26],
        charTint: [0.10, 0.09, 0.12], charAmount: 1.5, charLead: 0.26, carry: 1, grain: 0,
        ashTint: [0.12, 0.11, 0.14], smokeTint: [0.05, 0.045, 0.06], smokeAmount: 0.20,
        airflow: [0.75, 1.15], gravity: -0.03, swirls: 1.5, sparks: 0, glowing: 0, twinkle: 0,
        strands: 0, puffs: 1, glitch: 0,
      },
    },
    {
      id: 'sand', start: 'top', sign: 'Thumb_Down', icon: '👎', name: 'Golden sand', swatch: ['#fff0b8', '#e0a63a', '#7a4d12'],
      look: {
        fireCold: [0.45, 0.27, 0.07], fireMid: [0.88, 0.60, 0.22], fireHot: [1, 0.93, 0.68],
        charTint: [1.42, 1.06, 0.56], charAmount: 1.5, charLead: 0.30, carry: 1, grain: 0.55,
        ashTint: [1.9, 1.42, 0.76], smokeTint: [0.80, 0.63, 0.36], smokeAmount: 0.12,
        airflow: [0.30, -0.15], gravity: 0.42, swirls: 0.35, sparks: 0, glowing: 0, twinkle: 1,
        strands: 0, puffs: 0, glitch: 0,
      },
    },
    {
      id: 'glitch', start: 'hand', sign: 'Victory', icon: '✌️', name: 'Digital glitch', swatch: ['#c8fff4', '#00e5ff', '#ff1fb4'],
      look: {
        fireCold: [0.45, 0.02, 0.40], fireMid: [0, 0.90, 1], fireHot: [0.80, 1, 0.95],
        charTint: [0.55, 0.95, 1.05], charAmount: 0.5, charLead: 0.12, carry: 0, grain: 0,
        ashTint: [0.5, 1.5, 1.6], smokeTint: [0, 0, 0], smokeAmount: 0,
        airflow: [1, 1], gravity: 0, swirls: 0, sparks: 0, glowing: 0.35, twinkle: 0,
        strands: 0, puffs: 0, glitch: 1,
      },
    },
  ];
  const styleOf = (id) => STYLES.find((style) => style.id === id) ?? STYLES[0];
  return { STYLES, styleOf };
})();
