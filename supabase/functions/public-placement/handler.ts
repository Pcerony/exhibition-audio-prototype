import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { json, preflight } from '../_shared/http.ts';
import { primaryAudio } from '../_shared/primaryAudio.ts';
import { mapPinRecommendation } from '../../../src/domain/mapPinRecommendation.ts';
import { MAP_PIECE_VERSION } from '../../../src/domain/mapPieceVersion.ts';
import { parsePublicTagLookup } from '../../../src/domain/publicTagLookup.ts';

export function createHandler(getClient: () => SupabaseClient) {
  return async (request: Request) => {
    const options = preflight(request);
    if (options) return options;
    if (request.method !== 'GET') return json({ code: 'METHOD_NOT_ALLOWED' }, 405);
    const token = new URL(request.url).searchParams.get('token') ?? '';
    if (!/^[a-f0-9]{48}$/.test(token)) return json({ code: 'TAG_NOT_FOUND' }, 404);

    try {
      const client = getClient();
      const { data, error } = await client.rpc('public_tag_placement', { p_token: token });
      if (error) throw error;
      if (data == null) return json({ code: 'TAG_NOT_FOUND' }, 404);
      const lookup = parsePublicTagLookup(data);
      if (lookup.tag.status === 'bound') {
        const recording = lookup.tag.recording;
        if (recording) recording.durationSeconds = (await primaryAudio(client, recording.id, '')).duration ?? recording.durationSeconds;
        if (!lookup.recommendation && lookup.memoryLocation?.source === 'pin') {
          lookup.recommendation = { mapVersion: MAP_PIECE_VERSION, ...mapPinRecommendation(lookup.memoryLocation), confirmedLocation: null };
        }
      }
      return json(lookup, 200);
    } catch {
      return json({ code: 'SERVICE_UNAVAILABLE' }, 503);
    }
  };
}
