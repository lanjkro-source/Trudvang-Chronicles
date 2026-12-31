import assert from 'node:assert/strict';
import test from 'node:test';
import {tokenOverlapsCircle, tokenOverlapsRegion} from '../modules/rules/zone-coverage.mjs';

const square = (x, y) => [{x, y}, {x: x + 100, y}, {x: x + 100, y: y + 100}, {x, y: y + 100}];
const scene = {grid: {size: 100, distance: 1, getVertices: ({i, j}) => square(j * 100, i * 100)}};

test('one partially covered cell counts for a large token; tangency and unoccupied cells do not', () => {
 const token = {
  getOccupiedGridSpaceOffsets: () => [{i: 0, j: 0}, {i: 0, j: 1}, {i: 1, j: 0}]
 };
 assert.equal(tokenOverlapsCircle(token, scene, {x: 210, y: 80}, 11), true);
 assert.equal(tokenOverlapsCircle(token, scene, {x: 210, y: 80}, 10), false);
 assert.equal(tokenOverlapsCircle(token, scene, {x: 160, y: 160}, 20), false);
});

test('region targeting uses occupied grid polygons and respects levels and elevation', t => {
 const pixi = globalThis.PIXI;
 t.after(() => {globalThis.PIXI = pixi;});
 globalThis.PIXI = {Polygon: class {
  constructor(points) {this.points = points;}
 }};
 const token = {
  level: 'ground',
  elevation: 0,
  _source: {x: 0},
  x: 900,
  getOccupiedGridSpaceOffsets: ({x}) => {
   assert.equal(x, 0);
   return [{i: 0, j: 0}, {i: 0, j: 1}];
  },
  testInsideRegion: () => false
 };
 const tested = [];
 const region = {
  parent: scene,
  levels: new Set(['ground']),
  elevation: {bottom: 0, top: 3},
  polygonTree: {intersectPolygon: ({points}) => {
   tested.push(points);
   return {isEmpty: points[0] !== 100};
  }}
 };
 assert.equal(tokenOverlapsRegion(token, region), true);
 assert.deepEqual(tested, [[0, 0, 100, 0, 100, 100, 0, 100], [100, 0, 200, 0, 200, 100, 100, 100]]);
 assert.equal(tokenOverlapsRegion({...token, level: 'upper'}, region), false);
 assert.equal(tokenOverlapsRegion({...token, elevation: 4}, region), false);
});
