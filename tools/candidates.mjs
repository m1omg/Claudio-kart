/* Candidate circuit layouts, validated in bulk via tools/checkall.mjs.
   Authored as [x, z, y] map-space waypoints. */
export const CANDIDATES = {
  'cupertino-ring': { halfWidth: 11, points: [
    // start/finish straight — the long one
    [-520, -360, 0], [-260, -372, 1], [0, -376, 2], [260, -368, 3], [480, -345, 5],
    // T1: fast right onto the east side
    [600, -280, 7], [650, -170, 9], [640, -60, 10],
    // high-speed esses complex
    [590, 40, 10], [500, 90, 9], [420, 60, 9], [340, 120, 8], [270, 90, 7],
    // top straight running west
    [140, 150, 6], [0, 175, 5],
    // hairpin
    [-140, 190, 4], [-260, 190, 3], [-330, 130, 3],
    // long sweeper back down the west side
    [-360, 20, 2], [-380, -100, 1], [-480, -230, 0],
  ] },

  'silicon-valley': { halfWidth: 10, points: [
    // low leg: start straight climbing gently east
    [-450, -300, 0], [-200, -320, 2], [50, -320, 5], [280, -300, 9],
    // esses climbing hard up the east side
    [400, -220, 14], [440, -120, 19], [380, -40, 23], [430, 50, 27], [370, 140, 31],
    // top of the circuit, running west
    [250, 220, 34], [30, 250, 35],
    // hairpin at the top left
    [-150, 240, 34], [-280, 190, 32], [-300, 90, 30],
    // the crossover: this leg flies OVER the start straight
    [-180, -20, 27], [-30, -160, 23], [100, -290, 19],
    // and drops away around the outside to close the eight
    [180, -420, 14], [120, -520, 9], [-60, -560, 5], [-260, -520, 2], [-400, -420, 1],
  ] },

  'retina-bay': { halfWidth: 8, points: [
    // start/finish straight between the buildings
    [-450, -340, 0], [-160, -350, 0], [150, -346, 1],
    [300, -340, 1], [345, -300, 2], [358, -240, 2],      // T1, sharp right
    [362, -120, 3], [366, -10, 4],
    [360, 60, 4], [326, 110, 5], [268, 128, 5],          // T2
    [170, 140, 5],
    [120, 178, 5], [56, 196, 4],                          // T3, chicane
    [-40, 200, 4], [-150, 206, 4],
    [-240, 208, 3], [-306, 180, 3],                       // T4
    [-350, 132, 3], [-344, 84, 3], [-292, 62, 3],         // the grand hairpin
    [-190, 52, 3], [-128, 70, 3], [-66, 38, 3],          // Nouvelle-chicane analogue
    [30, 36, 3], [110, 20, 2],                            // T5 kink
    [178, -30, 2], [186, -110, 1],                        // T6
    [130, -186, 1], [30, -216, 1],                        // T7
    [-90, -236, 0], [-230, -262, 0],
    [-350, -290, 0], [-420, -318, 0],                     // T8 onto the straight
  ] },

  'mission-control': { halfWidth: 11, points: [
    // downhill start straight
    [-600, -400, 55], [-350, -432, 47], [-100, -444, 34],
    // compression at the bottom
    [80, -424, 14], [182, -362, 10],
    // the climb: left-right-left, blind over the crest
    [232, -280, 22], [200, -186, 36], [262, -108, 48],
    // long downhill straight
    [344, 12, 46], [424, 142, 40], [486, 272, 33],
    // slow chicane
    [432, 342, 29], [362, 332, 27], [322, 392, 26],
    [180, 442, 24], [20, 452, 24],
    // double-apex right
    [-140, 422, 26], [-262, 352, 29], [-322, 240, 33],
    [-362, 120, 38], [-402, 0, 43],
    [-482, -132, 49], [-562, -272, 53],
  ] },

  'cooling-lattice': { halfWidth: 9, points: [
    // the one straight
    [-500, -300, 0], [-200, -318, 4], [120, -312, 9], [380, -286, 13],
    [470, -210, 16], [492, -110, 19],
    [440, -30, 21], [340, -6, 22],
    // three linked corners that tighten progressively
    [270, 60, 23], [330, 150, 25], [250, 232, 26],
    [110, 262, 25], [-40, 268, 24],
    // hairpin one
    [-170, 240, 22], [-236, 178, 20], [-200, 110, 19], [-100, 86, 18],
    // hairpin two
    [-160, 20, 16], [-290, 10, 14],
    [-380, -40, 11], [-410, -140, 7], [-470, -220, 3],
  ] },

  'titan-ridge': { halfWidth: 9.5, points: [
    // the long uphill drag
    [-560, -400, 0], [-220, -440, 8], [140, -430, 20], [430, -350, 32],
    [560, -230, 42], [590, -90, 50],
    // very long fast left over the crest
    [540, 40, 54], [420, 150, 52],
    [250, 200, 48], [70, 210, 44],
    // plunging downhill esses
    [-90, 180, 38], [-200, 110, 32],
    [-160, 20, 27], [-270, -30, 22],
    // stadium section: three slow corners before the pit straight
    [-360, -90, 16], [-300, -170, 12], [-400, -230, 8], [-540, -280, 3],
  ] },
};
