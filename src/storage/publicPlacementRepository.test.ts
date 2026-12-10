import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAP_PIECE_VERSION } from '../domain/mapPieceVersion';
import { extractTagToken } from '../domain/tagPlacement';
import type { Tag } from '../domain/tags';
import { createSupabasePublicPlacementRepository, type PublicTagLookup } from './publicPlacementRepository';
import type { VisitorRepository } from './repository';
import type { SoundMapEntry, SoundMapRepository } from './soundMapRepository';

const token = 'a'.repeat(48);
const createdAt = '2026-12-10T00:00:00Z';
const pin = { source: 'pin', lng: 130.4063520063, lat: 33.5946138544 } as const;
const place = { source: 'place', placeId: 'example-place' } as const;
const placement = { mapVersion: MAP_PIECE_VERSION, pieceCode: 'B6', x: 900, y: 950 };
const recommendation = { mapVersion: MAP_PIECE_VERSION, state: 'assigned', pieceCode: 'B4', x: 600, y: 970, confirmedLocation: null } as const;
const lookup: PublicTagLookup = {
  tag: {
    id: 'tag-1', label: 'CARD-01', serialNumber: null, inventoryLabel: null, categoryCode: null,
    status: 'bound', createdAt, recording: { id: 'audio-1', durationSeconds: 12, createdAt },
  },
  placement, recommendation, memoryLocation: pin,
};

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal('fetch', fetch);
  const visitor = {
    getTag: vi.fn<VisitorRepository['getTag']>(),
    claim: vi.fn<VisitorRepository['claim']>(),
    getVisitorPlaybackUrl: vi.fn<VisitorRepository['getVisitorPlaybackUrl']>(),
    translateTranscript: vi.fn<VisitorRepository['translateTranscript']>(),
  };
  const soundMap = {
    list: vi.fn<SoundMapRepository['list']>(),
    playback: vi.fn<SoundMapRepository['playback']>(),
  };
  return { fetch, visitor, soundMap, repository: createSupabasePublicPlacementRepository(visitor, soundMap) };
}

describe('public placement repository', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_SUPABASE_URL', 'https://supabase.example');
    vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'test-publishable-key');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('sends only the public API key on GET and parses both positions', async () => {
    const { fetch, visitor, repository } = setup();
    fetch.mockResolvedValue(Response.json({ ...lookup, privateNote: 'not public' }));

    expect(await repository.locateByToken(token)).toEqual(lookup);
    expect(fetch).toHaveBeenCalledTimes(1);
    const request = new Request(...fetch.mock.calls[0]);
    expect(request.method).toBe('GET');
    expect(request.url).toBe(`https://supabase.example/functions/v1/public-placement?token=${token}`);
    expect([...request.headers]).toEqual([['apikey', 'test-publishable-key']]);
    expect(request.headers.has('authorization')).toBe(false);
    expect(visitor.getTag).not.toHaveBeenCalled();
  });

  it('derives a B4 recommendation from an unsaved bound pin in the GET response', async () => {
    const { fetch, visitor, repository } = setup();
    fetch.mockResolvedValue(Response.json({ ...lookup, recommendation: null }));

    await expect(repository.locateByToken(token)).resolves.toEqual({
      ...lookup,
      recommendation: { ...recommendation, x: expect.any(Number), y: expect.any(Number) },
    });
    expect(visitor.getTag).not.toHaveBeenCalled();
  });

  it('leaves an unsaved place recommendation null in the GET response', async () => {
    const { fetch, repository } = setup();
    const unsavedPlace = { ...lookup, memoryLocation: place, recommendation: null };
    fetch.mockResolvedValue(Response.json(unsavedPlace));

    await expect(repository.locateByToken(token)).resolves.toEqual(unsavedPlace);
  });

  it('preserves a saved recommendation instead of reprojecting the pin', async () => {
    const { fetch, repository } = setup();
    const saved = { ...lookup, recommendation: { ...placement, state: 'assigned', confirmedLocation: pin } };
    fetch.mockResolvedValue(Response.json(saved));

    await expect(repository.locateByToken(token)).resolves.toEqual(saved);
  });

  it('does not fall back on an authoritative TAG_NOT_FOUND', async () => {
    const { fetch, visitor, repository } = setup();
    fetch.mockResolvedValue(Response.json({ code: 'TAG_NOT_FOUND' }, { status: 404 }));
    await expect(repository.locateByToken(token)).resolves.toBeNull();
    expect(visitor.getTag).not.toHaveBeenCalled();
  });

  it.each(['503', 'network failure', 'undeployed 404'])('falls back on %s without exposing a transcript', async failure => {
    const { fetch, visitor, repository } = setup();
    if (failure === 'network failure') fetch.mockRejectedValue(new TypeError('Network error'));
    else if (failure === '503') fetch.mockImplementation(async () => Response.json({ code: 'SERVICE_UNAVAILABLE' }, { status: 503 }));
    else fetch.mockImplementation(async () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }));

    for (const location of [pin, place]) {
      const tag: Tag = {
        id: 'tag-1', token, label: 'CARD-01', batch: '', createdAt, status: 'bound',
        recording: { id: 'audio-1', duration: 12, createdAt, nickname: '', mimeType: 'audio/webm', location, transcript: 'private draft' },
      };
      visitor.getTag.mockResolvedValueOnce(tag);
      const result = await repository.locateByToken(token);
      expect(result).toEqual({
        tag: lookup.tag, placement: null, memoryLocation: location,
        recommendation: location.source === 'pin' ? {
          mapVersion: MAP_PIECE_VERSION, state: 'assigned', pieceCode: 'B4',
          x: expect.any(Number), y: expect.any(Number), confirmedLocation: null,
        } : null,
      });
    }
    expect(visitor.getTag.mock.calls).toEqual([[token], [token]]);
  });

  it('delegates listing with its signal and playback with its token', async () => {
    const { fetch, visitor, soundMap, repository } = setup();
    const signal = new AbortController().signal;
    const entries: SoundMapEntry[] = [{ id: 'tag-1', token, label: 'CARD-01', categoryCode: null, durationSeconds: 12, createdAt, location: pin }];
    soundMap.list.mockResolvedValue(entries);
    visitor.getVisitorPlaybackUrl.mockResolvedValue('https://audio.example/signed');
    await expect(repository.listPublicTags(signal)).resolves.toBe(entries);
    await expect(repository.getPlaybackUrl(token)).resolves.toBe('https://audio.example/signed');
    expect(soundMap.list).toHaveBeenCalledExactlyOnceWith(signal);
    expect(visitor.getVisitorPlaybackUrl).toHaveBeenCalledExactlyOnceWith(token);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('extractTagToken', () => {
  it.each([
    token, `/t/${token}`, `#/t/${token}`, `/locate/${token}`, `#/locate/${token}`,
    `#/locate?token=${token}`, `https://voice.heisei.space/#/t/${token}`,
    `${window.location.origin}/#/locate/${token}`,
  ])('extracts a token from %s', input => expect(extractTagToken(input)).toBe(token));

  it.each([
    `https://evil.example/#/t/${token}`, `//evil.example/#/t/${token}`,
    `http://voice.heisei.space/#/t/${token}`, `https://voice.heisei.space:8443/#/t/${token}`,
    token.toUpperCase(), `/t/${token.slice(1)}`, `/locate?token=${'g'.repeat(48)}`,
  ])('rejects %s', input => expect(extractTagToken(input)).toBeNull());
});
