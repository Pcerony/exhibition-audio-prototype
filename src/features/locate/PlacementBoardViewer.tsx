import { MAP_PIECE_SIZE, MAP_PIECE_VERSION, mapPieceLabelPoint, mapPieces } from '../../domain/mapPieces';
import { mapPieceBounds } from '../../domain/tagPlacement';
import type { PublicTagLookup } from '../../domain/publicTagLookup';
import type { LocateMessages } from './locateMessages';

const [width, height] = MAP_PIECE_SIZE;
const boards = mapPieces.map(piece => ({
  code: piece.code,
  bounds: mapPieceBounds(piece),
  label: mapPieceLabelPoint(piece),
  path: piece.geometry.coordinates.map(ring => 'M' + ring.map(([x, y]) => `${x},${height - y}`).join('L') + 'Z').join(''),
}));

export function PlacementBoardViewer({ lookup, m }: { lookup: PublicTagLookup; m: LocateMessages }) {
  if (lookup.tag.status === 'disabled') return null;
  const saved = lookup.placement?.mapVersion === MAP_PIECE_VERSION ? lookup.placement : null;
  const recommendation = lookup.recommendation?.mapVersion === MAP_PIECE_VERSION ? lookup.recommendation : null;
  const point = saved ?? recommendation;
  const board = boards.find(piece => piece.code === point?.pieceCode);
  if (!point || !board || point.x === null || point.y === null) {
    return <p className="locate-badge">{recommendation?.state === 'needs_review' ? m.needs_review
      : recommendation?.state === 'outside_map' ? m.outside_map : m.unplaced}</p>;
  }
  const { x, y } = point;
  const { minX, maxX, minY, maxY } = board.bounds;
  const pad = Math.max(maxX - minX, maxY - minY) * 0.17;
  const neighbors = boards.filter(({ bounds: b }) =>
    b.minX <= maxX + pad && b.maxX >= minX - pad && b.minY <= maxY + pad && b.maxY >= minY - pad);
  const label = `${saved ? m.registered : m.recommended} · ${board.code}`;
  const style = saved ? 'registered' : 'recommended';
  function draw(visible: typeof boards, radius: number, fontSize: number) {
    return <>
      {visible.map(({ code, path }) => <path key={code} d={path} data-board={code} fillRule="evenodd" className={code === board!.code ? 'locate-target' : undefined} />)}
      {visible.map(({ code, label: [lx, ly] }) => <text key={code} x={lx} y={height - ly} fontSize={fontSize} textAnchor="middle" dominantBaseline="central">{code}</text>)}
      <circle cx={x!} cy={height - y!} r={radius} className="locate-point" />
    </>;
  }
  return <section className={`locate-board ${style}`} aria-label={label}>
    <h2 className="locate-badge">{label}</h2>
    {!saved && recommendation?.state === 'needs_review' && <p className="locate-badge">{m.needs_review}</p>}
    <div className="locate-board-grid">
      <figure>
        <figcaption><span>{m.zoom}</span><span>↑ N</span></figcaption>
        <svg role="img" aria-label={`${m.zoom} · ${board.code}`} viewBox={`${minX - pad} ${height - maxY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}`}>
          {draw(neighbors, pad * 0.16, pad * 0.46)}
        </svg>
        <p className="locate-coordinate">({x.toFixed(1)}, {y.toFixed(1)}) mm</p>
      </figure>
      <figure>
        <figcaption><span>{m.overview}</span><span>↑ N</span></figcaption>
        <svg role="img" aria-label={m.overview} viewBox={`0 0 ${width} ${height}`}>{draw(boards, 15, 27)}</svg>
      </figure>
    </div>
  </section>;
}
