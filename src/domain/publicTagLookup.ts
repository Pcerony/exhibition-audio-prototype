import { isMemoryCategoryCode, type MemoryCategoryCode } from './classification.ts';
import { parseMemoryLocation, type MemoryLocation } from './location.ts';

type Position = { pieceCode: string; x: number; y: number };
export type PublicPlacement = Position & { mapVersion: string };
export type PublicRecommendation = {
  mapVersion: string;
  state: 'assigned' | 'needs_review' | 'outside_map';
  confirmedLocation: MemoryLocation | null;
} & (Position | { pieceCode: null; x: null; y: null });
export type PublicTagLookup = {
  tag: {
    id: string; label: string; serialNumber: string | null; inventoryLabel: string | null;
    categoryCode: MemoryCategoryCode | null; status: 'bound' | 'unbound' | 'disabled'; createdAt: string;
    recording: { id: string; durationSeconds: number; createdAt: string } | null;
  };
  placement: PublicPlacement | null;
  memoryLocation: MemoryLocation | null;
  recommendation: PublicRecommendation | null;
};

function invalid(): never { throw Error('INVALID_PUBLIC_PLACEMENT'); }
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}
function string(value: unknown) { return typeof value === 'string' ? value : invalid(); }
function number(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : invalid(); }
function position(value: Record<string, unknown>): Position {
  const { pieceCode, x, y } = value;
  return { pieceCode: string(pieceCode), x: number(x), y: number(y) };
}
export function safeMemoryLocation(value: unknown): MemoryLocation | null {
  try { return parseMemoryLocation(value); } catch { return null; }
}
function parseRecommendation(value: unknown): PublicRecommendation | null {
  if (value == null) return null;
  const data = record(value);
  const { state } = data;
  if (state !== 'assigned' && state !== 'needs_review' && state !== 'outside_map') invalid();
  const point = data.pieceCode === null && data.x === null && data.y === null
    ? { pieceCode: null, x: null, y: null } : position(data);
  if ((state === 'assigned' && point.pieceCode === null) || (state === 'outside_map' && point.pieceCode !== null)) invalid();
  return { mapVersion: string(data.mapVersion), state, ...point, confirmedLocation: safeMemoryLocation(data.confirmedLocation) };
}

export function parsePublicTagLookup(value: unknown): PublicTagLookup {
  const data = record(value);
  const tag = record(data.tag);
  const { status, categoryCode } = tag;
  if (status !== 'bound' && status !== 'unbound' && status !== 'disabled') invalid();
  const recording = status === 'bound' && tag.recording != null ? record(tag.recording) : null;
  const placement = status !== 'disabled' && data.placement != null ? record(data.placement) : null;
  return {
    tag: {
      id: string(tag.id), label: string(tag.label), status, createdAt: string(tag.createdAt),
      serialNumber: tag.serialNumber == null ? null : string(tag.serialNumber),
      inventoryLabel: tag.inventoryLabel == null ? null : string(tag.inventoryLabel),
      categoryCode: isMemoryCategoryCode(categoryCode) ? categoryCode : null,
      recording: recording && { id: string(recording.id), durationSeconds: number(recording.durationSeconds), createdAt: string(recording.createdAt) },
    },
    placement: placement && { mapVersion: string(placement.mapVersion), ...position(placement) },
    memoryLocation: status === 'bound' ? safeMemoryLocation(data.memoryLocation) : null,
    recommendation: status === 'bound' ? parseRecommendation(data.recommendation) : null,
  };
}
