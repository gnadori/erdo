import { CHAR_TO_TERRAIN, TERRAIN } from './terrain.js';

function reverseStr(s) {
  return s.split('').reverse().join('');
}

function mirrorRows(topHalf) {
  return [...topHalf, ...topHalf.slice().reverse().map(reverseStr)];
}

// Point-symmetric 16x16 maps.
// Legend: . grass, = path, # bush, ~ water, ^ rock, T tree
const RAW_MAPS = [
  {
    id: 'tolgyes',
    name: 'Tölgyes tisztás',
    description: 'Kiegyensúlyozott erdei pálya tisztással, ösvénnyel és patakkal.',
    topHalf: [
      'T..###..T...#..T',
      '=...#...##..#..#',
      '.===..T..^....T.',
      '.==..#..T...##..',
      '#..=...#..^....~',
      '#.T.=....##.~=.T',
      '..^..=..T..~=...',
      '.#..~==..^~=..#.',
    ],
    breakthroughTraps: [
      { x: 5, y: 6 },
      { x: 6, y: 5 },
      { x: 9, y: 5 },
      { x: 10, y: 6 },
      { x: 5, y: 9 },
      { x: 6, y: 10 },
      { x: 9, y: 10 },
      { x: 10, y: 9 },
      { x: 7, y: 5 },
      { x: 8, y: 10 },
    ],
  },
  {
    id: 'labirintus',
    name: 'Erdei labirintus',
    description: 'Sűrű fák és bokrok alkotta kanyargós ösvényhálózat központi tisztással.',
    topHalf: [
      'T..=..T#T..=..TT',
      '.==.T..=..T.==.#',
      '.=..T#.=.#T.=..T',
      '.=.TT..=..TT.=.#',
      '#.=...T#T..=.#..',
      'T.=TT.=..=TT.=T.',
      '#.=...#..#...=..',
      '..=T#..==..#T=..',
    ],
    breakthroughTraps: [
      { x: 6, y: 5 },
      { x: 9, y: 5 },
      { x: 5, y: 6 },
      { x: 6, y: 6 },
      { x: 9, y: 6 },
      { x: 10, y: 6 },
      { x: 5, y: 9 },
      { x: 6, y: 9 },
      { x: 9, y: 9 },
      { x: 10, y: 9 },
      { x: 6, y: 10 },
      { x: 9, y: 10 },
    ],
  },
  {
    id: 'patakvolgy',
    name: 'Patakvölgy',
    description: 'Széles patakátkelők és sziklás partok szoros gázlókkal.',
    topHalf: [
      'T..#..T...#..~~T',
      '.==..#...#..~=.#',
      '.=..^..#...~=..T',
      '#..=..^...~=..#.',
      '..#..=..^~=..#..',
      'T...#..=~=...^..',
      '.^..#.~=..#..=..',
      '..#..~=..=~..#..',
    ],
    breakthroughTraps: [
      { x: 7, y: 6 },
      { x: 8, y: 6 },
      { x: 9, y: 6 },
      { x: 6, y: 7 },
      { x: 9, y: 7 },
      { x: 6, y: 8 },
      { x: 9, y: 8 },
      { x: 6, y: 9 },
      { x: 7, y: 9 },
      { x: 8, y: 9 },
    ],
  },
  {
    id: 'osi_tisztas',
    name: 'Ősi tisztás',
    description: 'Nyílt központi aréna szikla- és bokorgyűrűvel körbevéve.',
    topHalf: [
      'TT..#..T..#..TT.',
      '.=...#...#....=.',
      '.==..T...T..#...',
      '..=...#.#....T..',
      '#..=..^.^..=..#.',
      '.T..#.....#..^..',
      '..#..^...^..#...',
      'T..#.......#..T.',
    ],
    breakthroughTraps: [
      { x: 7, y: 5 },
      { x: 8, y: 5 },
      { x: 7, y: 6 },
      { x: 8, y: 6 },
      { x: 6, y: 7 },
      { x: 9, y: 7 },
      { x: 6, y: 8 },
      { x: 9, y: 8 },
      { x: 7, y: 9 },
      { x: 8, y: 9 },
      { x: 7, y: 10 },
      { x: 8, y: 10 },
    ],
  },
];

export const MAPS = Object.fromEntries(
  RAW_MAPS.map((m) => [
    m.id,
    {
      id: m.id,
      name: m.name,
      description: m.description,
      width: 16,
      height: 16,
      rows: mirrorRows(m.topHalf),
      deployZones: {
        red: { minX: 0, maxX: 4, minY: 0, maxY: 4, defaultFacing: 3 },
        blue: { minX: 11, maxX: 15, minY: 11, maxY: 15, defaultFacing: 7 },
      },
      objectives: {
        flags: {
          red: { x: 2, y: 2 },
          blue: { x: 13, y: 13 },
          redDelivery: [
            { x: 2, y: 1 },
            { x: 1, y: 2 },
            { x: 3, y: 2 },
            { x: 2, y: 3 },
          ],
          blueDelivery: [
            { x: 13, y: 14 },
            { x: 14, y: 13 },
            { x: 12, y: 13 },
            { x: 13, y: 12 },
          ],
        },
        breakthrough: {
          goals: [
            { x: 7, y: 7 },
            { x: 8, y: 7 },
            { x: 7, y: 8 },
            { x: 8, y: 8 },
          ],
          traps: m.breakthroughTraps,
        },
        kothPoints: [
          { id: 'I', label: 'ÉK', x: 11, y: 4 },
          { id: 'II', label: 'Közép', x: 7, y: 8 },
          { id: 'III', label: 'DNy', x: 4, y: 11 },
        ],
      },
    },
  ])
);

export const MAP_LIST = RAW_MAPS.map((m) => MAPS[m.id]);

export function buildMapGrid(mapId = 'tolgyes') {
  const def = MAPS[mapId] || MAPS.tolgyes;
  const tiles = def.rows.map((row) =>
    row.split('').map((ch) => CHAR_TO_TERRAIN[ch] || 'grass')
  );
  return {
    id: def.id,
    name: def.name,
    width: def.width,
    height: def.height,
    tiles,
    deployZones: JSON.parse(JSON.stringify(def.deployZones)),
    objectives: JSON.parse(JSON.stringify(def.objectives)),
  };
}

export function isValidDeployTile(map, team, x, y) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const zone = map.deployZones?.[team];
  if (!zone) return false;
  if (x < zone.minX || x > zone.maxX || y < zone.minY || y > zone.maxY) return false;
  const terrain = TERRAIN[map.tiles[y][x]];
  return !!terrain?.trappable;
}
