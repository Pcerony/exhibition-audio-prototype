import { MAP_PIECE_VERSION, mapPieces } from '../../../src/domain/mapPieces.ts';
import { isPointInMapPiece } from '../../../src/domain/tagPlacement.ts';

export function validPlacement(body: Record<string, unknown>): boolean {
  const { pieceCode, mapVersion, x, y, expectedVersion } = body;
  if (mapVersion !== MAP_PIECE_VERSION || typeof x !== 'number' || typeof y !== 'number'
    || !Number.isFinite(x) || !Number.isFinite(y) || typeof expectedVersion !== 'number'
    || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion >= 2147483647) return false;
  const piece = mapPieces.find(p => p.code === pieceCode);
  return !!piece && isPointInMapPiece(piece, [x, y]);
}
