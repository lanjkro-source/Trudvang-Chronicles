function occupiedPolygons(token, scene) {
 const grid = scene.grid;
 const {x, y, width, height, shape, elevation, depth} = token._source ?? token;
 const position = {x, y, width, height, shape, elevation, depth};
 if (!grid.isGridless && grid.getVertices && token.getOccupiedGridSpaceOffsets) {
  return token.getOccupiedGridSpaceOffsets(position).map(offset => grid.getVertices(offset));
 }
 const size = token.getSize?.({width, height}) ?? {width: width * grid.size, height: height * grid.size};
 if (!(size.width > 0 && size.height > 0)) return [];
 return [[{x, y}, {x: x + size.width, y},
  {x: x + size.width, y: y + size.height}, {x, y: y + size.height}]];
}

function circleOverlapsCell(center, radius, vertices) {
 let positive = false;
 let negative = false;
 for (let i = 0; i < vertices.length; i++) {
  const start = vertices[i];
  const end = vertices[(i + 1) % vertices.length];
  const dx = end.x - start.x, dy = end.y - start.y;
  const x = center.x - start.x, y = center.y - start.y;
  const cross = dx * y - dy * x;
  positive ||= cross > 0;
  negative ||= cross < 0;
  const fraction = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy)));
  if (Math.hypot(x - fraction * dx, y - fraction * dy) < radius) return true;
 }
 return !positive || !negative;
}

export function tokenOverlapsCircle(token, scene, center, radius) {
 return radius > 0 && occupiedPolygons(token, scene).some(vertices => circleOverlapsCell(center, radius, vertices));
}

export function tokenOverlapsRegion(token, region) {
 const tree = region.polygonTree;
 const Polygon = globalThis.PIXI?.Polygon;
 if (!tree?.intersectPolygon || !Polygon || !region.parent?.grid) return undefined;
 const levels = Array.from(region.levels ?? []);
 if (levels.length && !levels.some(level => token.includedInLevel?.(level) ?? (!token.level || token.level === level))) return false;
 const elevation = Number(token._source?.elevation ?? token.elevation ?? 0);
 if (elevation < (region.elevation?.bottom ?? -Infinity) || elevation > (region.elevation?.top ?? Infinity)) return false;
 return occupiedPolygons(token, region.parent).some(vertices => {
  const polygon = new Polygon(vertices.flatMap(({x, y}) => [x, y]));
  return !tree.intersectPolygon(polygon).isEmpty;
 });
}

export function tokenOccupancyChanged(changes) {
 return ['x', 'y', 'elevation', 'width', 'height', 'depth', 'shape', 'level'].some(key => Object.hasOwn(changes, key));
}
