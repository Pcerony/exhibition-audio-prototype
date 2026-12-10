import type { MapPiece, MapPoint } from './mapPieces.ts';

export function extractTagToken(input: string): string | null {
  const text = input.trim();
  if (/^[a-f0-9]{48}$/.test(text)) return text;
  if (!/^(?:https?:\/\/|#?\/)/i.test(text)) return null;
  try {
    const exhibitionOrigin = 'https://voice.heisei.space';
    const url = new URL(text, exhibitionOrigin);
    if (url.origin !== exhibitionOrigin &&
        !(typeof window !== 'undefined' && url.origin === window.location.origin)) return null;
    const route = url.hash.startsWith('#/') ? url.hash.slice(1) : url.pathname + url.search;
    const [path, query] = route.split('?');
    const token = path.match(/^\/(?:t|locate)\/([a-f0-9]{48})\/?$/)?.[1]
      ?? (/^\/locate\/?$/.test(path) ? new URLSearchParams(query).get('token') : null);
    return token && /^[a-f0-9]{48}$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

export function isPointInMapPiece(piece: MapPiece, [x, y]: MapPoint): boolean {
  function inside(ring: MapPoint[]) {
    let hit = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[j], [bx, by] = ring[i];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  }
  const [outer, ...holes] = piece.geometry.coordinates;
  return inside(outer) && !holes.some(inside);
}

export function mapPieceBounds(piece: MapPiece) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of piece.geometry.coordinates[0]) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { minX, minY, maxX, maxY };
}
