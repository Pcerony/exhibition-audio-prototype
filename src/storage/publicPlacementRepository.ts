import { mapPinRecommendation } from '../domain/mapPinRecommendation';
import { MAP_PIECE_VERSION } from '../domain/mapPieceVersion';
import { parsePublicTagLookup, safeMemoryLocation, type PublicTagLookup } from '../domain/publicTagLookup';
import type { TagRepository, VisitorRepository } from './repository';
import type { SoundMapEntry, SoundMapRepository } from './soundMapRepository';

export type { PublicTagLookup } from '../domain/publicTagLookup';

export interface PublicPlacementRepository {
  locateByToken(token: string): Promise<PublicTagLookup | null>;
  listPublicTags(signal?: AbortSignal): Promise<SoundMapEntry[]>;
  getPlaybackUrl(token: string): Promise<string>;
}

function withPinRecommendation(lookup: PublicTagLookup): PublicTagLookup {
  if (lookup.tag.status === 'bound' && !lookup.recommendation && lookup.memoryLocation?.source === 'pin') {
    return {
      ...lookup,
      recommendation: { mapVersion: MAP_PIECE_VERSION, ...mapPinRecommendation(lookup.memoryLocation), confirmedLocation: null },
    };
  }
  return lookup;
}

function visitorAdapter(visitor: Pick<VisitorRepository, 'getTag' | 'getVisitorPlaybackUrl'>, soundMap: SoundMapRepository): PublicPlacementRepository {
  return {
    async locateByToken(token) {
      const tag = await visitor.getTag(token);
      if (!tag) return null;
      const status = tag.status ?? (tag.recording ? 'bound' : 'unbound');
      const recording = status === 'bound' ? tag.recording : null;
      const memoryLocation = safeMemoryLocation(recording?.location);
      return {
        tag: {
          id: tag.id, label: tag.serialNumber ?? tag.label, serialNumber: tag.serialNumber ?? null,
          inventoryLabel: tag.inventoryLabel ?? null, categoryCode: tag.categoryCode ?? null, status, createdAt: tag.createdAt,
          recording: recording && { id: recording.id, durationSeconds: recording.duration, createdAt: recording.createdAt },
        },
        placement: null, memoryLocation,
        recommendation: memoryLocation?.source === 'pin'
          ? { mapVersion: MAP_PIECE_VERSION, ...mapPinRecommendation(memoryLocation), confirmedLocation: null } : null,
      };
    },
    listPublicTags: signal => soundMap.list(signal),
    async getPlaybackUrl(token) {
      const url = await visitor.getVisitorPlaybackUrl(token);
      if (!url) throw Error('PLAYBACK_UNAVAILABLE');
      return url;
    },
  };
}

export function createSupabasePublicPlacementRepository(visitor: VisitorRepository, soundMap: SoundMapRepository): PublicPlacementRepository {
  const fallback = visitorAdapter(visitor, soundMap);
  return {
    ...fallback,
    async locateByToken(token) {
      if (!/^[a-f0-9]{48}$/.test(token)) return null;
      try {
        const endpoint = new URL(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/public-placement`);
        endpoint.searchParams.set('token', token);
        const response = await fetch(endpoint, { headers: { apikey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY }, cache: 'no-store' });
        if (response.ok) return withPinRecommendation(parsePublicTagLookup(await response.json()));
        if (response.status === 404 && (await response.json()).code === 'TAG_NOT_FOUND') return null;
      } catch {
        // Older deployments still expose the visitor lookup, but not saved placements.
      }
      return fallback.locateByToken(token);
    },
  };
}

export function createLocalPublicPlacementRepository(tagRepository: TagRepository, soundMap: SoundMapRepository): PublicPlacementRepository {
  return visitorAdapter(tagRepository, soundMap);
}
