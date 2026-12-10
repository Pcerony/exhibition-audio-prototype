import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink, Headphones, Languages, Nfc, QrCode, Search } from 'lucide-react';
import { memoryLocationUrl } from '../../domain/location';
import { mapPinRecommendation } from '../../domain/mapPinRecommendation';
import { extractTagToken } from '../../domain/tagPlacement';
import { operatorLocale, useI18n } from '../../i18n/I18nProvider';
import type { TagRepository, VisitorRepository } from '../../storage/repository';
import type { SoundMapEntry, SoundMapRepository } from '../../storage/soundMapRepository';
import { createLocalPublicPlacementRepository, createSupabasePublicPlacementRepository, type PublicPlacementRepository, type PublicTagLookup } from '../../storage/publicPlacementRepository';
import { MemoryLocationMap } from '../visitor/MemoryLocationMap';
import { VisitorAudioPlayer } from '../visitor/VisitorAudioPlayer';
import { disableLocateMode, enableLocateMode, isLocateModeActive, wasLocateModeDismissed, LOCATE_MODE_KEY } from './locateMode';
import { locateMessages, type LocateMessages } from './locateMessages';
import { PlacementBoardViewer } from './PlacementBoardViewer';
import './locate.css';

const QrScannerModal = lazy(() => import('./QrScannerModal'));
const locateHref = (token: string) => `#/locate/${encodeURIComponent(token)}`;
type PageProps = { repository: PublicPlacementRepository; token?: string };

export default function ConfiguredLocatePage({ token, visitor, soundMap, localTags }: {
  token?: string; visitor: VisitorRepository; soundMap: SoundMapRepository; localTags?: TagRepository;
}) {
  const repository = useMemo(() => localTags
    ? createLocalPublicPlacementRepository(localTags, soundMap)
    : createSupabasePublicPlacementRepository(visitor, soundMap), [localTags, visitor, soundMap]);
  return <LocatePage token={token} repository={repository} />;
}

export function LocatePage({ repository, token }: PageProps) {
  const { locale, setLocale } = useI18n();
  const language = locale === 'en' ? 'en-US' : operatorLocale(locale);
  const m = locateMessages[language];
  const [direct, setDirect] = useState(() => isLocateModeActive());
  useEffect(() => {
    if (!token && !wasLocateModeDismissed() && !isLocateModeActive()) enableLocateMode();
    const refresh = () => setDirect(isLocateModeActive());
    const onStorage = (event: StorageEvent) => { if (event.key === LOCATE_MODE_KEY || event.key === null) refresh(); };
    refresh();
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [token]);

  return <main className="locate-page" lang={language}>
    <header className="locate-top">
      {token ? <a href="#/locate"><ArrowLeft size={18} aria-hidden="true" />{m.back}</a> : <h1>{m.title}</h1>}
      <label className="locate-language"><Languages size={18} aria-hidden="true" />
        <select aria-label="Language / 言語" value={language} onChange={event => {
          const value = event.target.value as keyof typeof locateMessages;
          setLocale(value === 'en-US' ? 'en' : value);
        }}>
          <option value="ja-JP">日本語</option><option value="zh-CN">简体中文</option><option value="en-US">English</option>
        </select>
      </label>
    </header>
    <nav className="locate-tools" aria-label={m.title}>
      <button type="button" aria-label={direct ? m.disable : m.enable} aria-pressed={direct} title={direct ? m.disable : m.enable} onClick={() => {
        if (isLocateModeActive()) disableLocateMode(); else enableLocateMode();
        setDirect(isLocateModeActive());
      }}><Nfc size={18} aria-hidden="true" />{direct ? m.active : m.enable}</button>
      {token && <a href={`#/t/${encodeURIComponent(token)}?view=visitor`}>{m.visitor}<ExternalLink size={16} aria-hidden="true" /></a>}
    </nav>
    {token ? <TagDetail key={token} repository={repository} token={token} m={m} />
      : <TagList repository={repository} m={m} />}
  </main>;
}

type NfcEvent = Event & { message: { records: { recordType: string; data?: DataView }[] } };
type NfcReader = EventTarget & { scan(options: { signal: AbortSignal }): Promise<void> };

function TagList({ repository, m }: Omit<PageProps, 'token'> & { m: LocateMessages }) {
  const [items, setItems] = useState<SoundMapEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState('');
  const [scanner, setScanner] = useState(false);
  const [nfcStatus, setNfcStatus] = useState<'reading' | 'invalidNfc' | 'nfcError' | null>(null);
  const nfc = useRef<AbortController | null>(null);
  const NDEFReader = (window as Window & { NDEFReader?: new () => NfcReader }).NDEFReader;
  const go = useCallback((token: string) => { setScanner(false); window.location.hash = locateHref(token); }, []);
  useEffect(() => {
    const controller = new AbortController();
    setFailed(false);
    repository.listPublicTags(controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [repository, attempt]);
  useEffect(() => () => nfc.current?.abort(), []);
  const entries = useMemo(() => items?.map(entry => ({
    entry, hint: entry.location?.source === 'pin' ? mapPinRecommendation(entry.location) : null,
  })), [items]);
  const filtered = entries?.filter(({ entry }) => entry.label.toLowerCase().includes(query.trim().toLowerCase()));

  async function readNfc() {
    if (!NDEFReader) return;
    nfc.current?.abort();
    const controller = new AbortController();
    nfc.current = controller;
    try {
      const reader = new NDEFReader();
      reader.addEventListener('reading', event => {
        if (controller.signal.aborted) return;
        for (const record of (event as NfcEvent).message.records) {
          if ((record.recordType === 'url' || record.recordType === 'absolute-url') && record.data) {
            const token = extractTagToken(new TextDecoder().decode(record.data));
            if (token) { controller.abort(); go(token); return; }
          }
        }
        setNfcStatus('invalidNfc');
      });
      reader.addEventListener('readingerror', () => {
        if (!controller.signal.aborted) setNfcStatus('nfcError');
      });
      setNfcStatus('reading');
      await reader.scan({ signal: controller.signal });
    } catch {
      if (!controller.signal.aborted) setNfcStatus('nfcError');
    }
  }

  return <>
    <div className="locate-tools">
      <button type="button" className="locate-primary" onClick={() => { nfc.current?.abort(); setNfcStatus(null); setScanner(true); }}><QrCode size={20} aria-hidden="true" />{m.qr}</button>
      {NDEFReader && window.isSecureContext && <button type="button" onClick={() => void readNfc()}><Nfc size={20} aria-hidden="true" />{m.nfc}</button>}
    </div>
    {nfcStatus && <p role="status">{m[nfcStatus]}</p>}
    <form className="locate-search" role="search" onSubmit={event => {
      event.preventDefault();
      const token = extractTagToken(query);
      if (token) go(token);
      else if (filtered?.length === 1) go(filtered[0].entry.token);
    }}>
      <input type="search" aria-label={m.search} placeholder={m.search} value={query} onChange={event => setQuery(event.target.value)} autoCapitalize="none" autoComplete="off" spellCheck={false} />
      <button type="submit" aria-label={m.lookup} title={m.lookup}><Search size={20} aria-hidden="true" /></button>
    </form>
    <section aria-label={m.list}>
      <h2>{m.list}</h2>
      {failed ? <LoadError m={m} retry={() => setAttempt(value => value + 1)} />
        : !filtered ? <p role="status">{m.loading}</p>
        : !filtered.length ? <p role="status">{m.noResults}</p>
        : <ul className="locate-list">{filtered.map(({ entry, hint }) => <li key={entry.id}>
          <a href={locateHref(entry.token)}>
            <strong>{entry.label}</strong>
            {entry.categoryCode && <span className="locate-badge">{entry.categoryCode}</span>}
            {hint && <span className="locate-badge">{hint.state === 'assigned' ? hint.pieceCode : m[hint.state]}</span>}
          </a>
        </li>)}</ul>}
    </section>
    {scanner && <Suspense fallback={<button type="button" onClick={() => setScanner(false)}>{m.close}</button>}>
      <QrScannerModal m={m} onToken={go} onClose={() => setScanner(false)} />
    </Suspense>}
  </>;
}

function LoadError({ m, retry }: { m: LocateMessages; retry: () => void }) {
  return <div className="locate-tools"><span role="alert">{m.error}</span><button type="button" onClick={retry}>{m.retry}</button></div>;
}

function TagDetail({ repository, token, m }: Required<PageProps> & { m: LocateMessages }) {
  const [lookup, setLookup] = useState<PublicTagLookup | null>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [audio, setAudio] = useState('');
  const [audioState, setAudioState] = useState<'idle' | 'loading' | 'failed'>('idle');
  useEffect(() => {
    let live = true;
    setFailed(false);
    repository.locateByToken(token).then(result => {
      if (live) setLookup(result);
    }).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [repository, token, attempt]);
  if (failed) return <LoadError m={m} retry={() => setAttempt(value => value + 1)} />;
  if (lookup === undefined) return <p role="status">{m.loading}</p>;
  if (!lookup) return <h1>{m.missing}</h1>;
  const { tag } = lookup;
  const label = tag.serialNumber ?? tag.label;
  const location = tag.status === 'bound' ? lookup.recommendation?.confirmedLocation ?? lookup.memoryLocation : null;
  return <>
    <section className="locate-summary" aria-labelledby="locate-tag-title">
      <h1 id="locate-tag-title">{label}</h1>
      {tag.inventoryLabel && tag.inventoryLabel !== label && <p>{tag.inventoryLabel}</p>}
      <span className="locate-badge">{m[tag.status]}</span>
      {tag.status === 'bound' && tag.recording && <div className="locate-audio">
        {audio ? <VisitorAudioPlayer src={audio} purpose="recording" onPlaybackError={() => { setAudio(''); setAudioState('failed'); }} />
          : <button type="button" disabled={audioState === 'loading'} onClick={async () => {
            setAudioState('loading');
            try { setAudio(await repository.getPlaybackUrl(token)); setAudioState('idle'); }
            catch { setAudioState('failed'); }
          }}><Headphones size={18} aria-hidden="true" />{audioState === 'loading' ? m.loading : m.listen}</button>}
        {audioState === 'failed' && <p role="alert">{m.audioError}</p>}
      </div>}
    </section>
    <PlacementBoardViewer lookup={lookup} m={m} />
    {location && <section>
      <h2>{m.memory}</h2>
      <MemoryLocationMap location={location} />
      <a href={memoryLocationUrl(location)!} target="_blank" rel="noopener noreferrer">Google Maps <ExternalLink size={16} aria-hidden="true" /></a>
    </section>}
  </>;
}
