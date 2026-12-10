import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, CircleHelp, Delete, ExternalLink, Headphones, Languages } from 'lucide-react';
import { memoryLocationUrl } from '../../domain/location';
import { mapPinRecommendation } from '../../domain/mapPinRecommendation';
import { I18nProvider, operatorLocale, useI18n } from '../../i18n/I18nProvider';
import type { TagRepository, VisitorRepository } from '../../storage/repository';
import type { SoundMapEntry, SoundMapRepository } from '../../storage/soundMapRepository';
import { createLocalPublicPlacementRepository, createSupabasePublicPlacementRepository, type PublicPlacementRepository, type PublicTagLookup } from '../../storage/publicPlacementRepository';
import { MemoryLocationMap } from '../visitor/MemoryLocationMap';
import { VisitorAudioPlayer } from '../visitor/VisitorAudioPlayer';
import { locateMessages, type LocateMessages } from './locateMessages';
import { LocateGuide } from './LocateGuide';
import { PlacementBoardViewer } from './PlacementBoardViewer';
import { matchTagsByTrailingNumber, splitTagDisplay } from './tagNumberMatch';
import './locate.css';

const locateHref = (token: string) => `#/locate/${encodeURIComponent(token)}`;
const guideKey = 'locate-guide-seen-v1';
let guideSeenWithoutStorage = false;
type PageProps = { repository: PublicPlacementRepository; token?: string };

export default function ConfiguredLocatePage({ token, visitor, soundMap, localTags }: {
  token?: string; visitor: VisitorRepository; soundMap: SoundMapRepository; localTags?: TagRepository;
}) {
  const repository = useMemo(() => localTags
    ? createLocalPublicPlacementRepository(localTags, soundMap)
    : createSupabasePublicPlacementRepository(visitor, soundMap), [localTags, visitor, soundMap]);
  return <LocatePage token={token} repository={repository} />;
}

export function LocatePage(props: PageProps) {
  return <I18nProvider preferenceKey="locate-language-v1"><LocateContent {...props} /></I18nProvider>;
}

function LocateContent({ repository, token }: PageProps) {
  const { locale, setLocale } = useI18n();
  const language = locale === 'en' ? 'en-US' : operatorLocale(locale);
  const m = locateMessages[language];
  const [guideOpen, setGuideOpen] = useState(false);
  const guideTrigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (token || guideSeenWithoutStorage) return;
    try {
      if (!window.localStorage.getItem(guideKey)) setGuideOpen(true);
    } catch {
      guideSeenWithoutStorage = true;
      setGuideOpen(true);
    }
  }, [token]);

  useLayoutEffect(() => {
    if (!guideOpen && returnFocus.current) {
      returnFocus.current = false;
      guideTrigger.current?.focus();
    }
  }, [guideOpen]);

  function dismissGuide() {
    try {
      window.localStorage.setItem(guideKey, '1');
    } catch {
      guideSeenWithoutStorage = true;
    }
    returnFocus.current = true;
    setGuideOpen(false);
  }

  return <main className={token ? 'locate-page' : 'locate-page locate-list-page'} lang={language}>
    <div className="locate-content" inert={guideOpen} aria-hidden={guideOpen || undefined}>
      <header className="locate-top">
        {token ? <a href="#/locate"><ArrowLeft size={18} aria-hidden="true" />{m.back}</a> : <h1>{m.title}</h1>}
        <div className="locate-top-actions">
          <label className="locate-language"><Languages size={18} aria-hidden="true" />
            <select aria-label="Language / 言語" value={language} onChange={event => {
              const value = event.target.value as keyof typeof locateMessages;
              setLocale(value === 'en-US' ? 'en' : value);
            }}>
              <option value="ja-JP">日本語</option><option value="zh-CN">简体中文</option><option value="en-US">English</option>
            </select>
          </label>
          <button ref={guideTrigger} type="button" className="locate-help" aria-label={m.guideTitle}
            aria-haspopup="dialog" title={m.guideTitle} onClick={() => setGuideOpen(true)}>
            <CircleHelp size={20} aria-hidden="true" />
          </button>
        </div>
      </header>
      {token ? <>
        <nav className="locate-tools" aria-label={m.title}>
          <a href={`#/t/${encodeURIComponent(token)}`}>{m.visitor}<ExternalLink size={16} aria-hidden="true" /></a>
        </nav>
        <TagDetail key={token} repository={repository} token={token} m={m} />
      </> : <TagNumberPad repository={repository} m={m} guideOpen={guideOpen} />}
    </div>
    {guideOpen && <LocateGuide m={m} onClose={dismissGuide} />}
  </main>;
}

const digitKeys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

function TagNumberPad({ repository, m, guideOpen }: Omit<PageProps, 'token'> & { m: LocateMessages; guideOpen: boolean }) {
  const [items, setItems] = useState<SoundMapEntry[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [digits, setDigits] = useState('');
  const appendDigit = useCallback((digit: string) => {
    setDigits(previous => previous.length < 4 ? previous + digit : previous);
  }, []);
  const backspace = useCallback(() => setDigits(previous => previous.slice(0, -1)), []);

  useEffect(() => {
    const controller = new AbortController();
    setItems(null);
    setFailed(false);
    repository.listPublicTags(controller.signal).then(result => {
      if (!controller.signal.aborted) setItems(result);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [repository, attempt]);

  useEffect(() => {
    if (guideOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.target instanceof HTMLElement && event.target.matches('select, input, textarea')) return;
      if (/^[0-9]$/.test(event.key)) appendDigit(event.key);
      else if (event.key === 'Backspace') backspace();
      else if (event.key === 'Escape') setDigits('');
      else return;
      event.preventDefault();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appendDigit, backspace, guideOpen]);

  const matches = useMemo(() => matchTagsByTrailingNumber(items ?? [], digits).map(entry => ({
    entry, ...splitTagDisplay(entry.label),
    hint: entry.location?.source === 'pin' ? mapPinRecommendation(entry.location) : null,
  })), [items, digits]);

  return <div className="locate-pad-shell">
    <div className={`locate-display${digits ? '' : ' is-empty'}`} role="status" aria-label={m.numberInput}>
      {digits || '\u2014'}
    </div>
    <section className="locate-candidates" aria-label={m.matches}>
      {failed ? <LoadError m={m} retry={() => setAttempt(value => value + 1)} />
        : items === null ? <p className="locate-status" role="status">{m.loading}</p>
        : digits && (matches.length === 0 ? <p className="locate-status" role="status">{m.noResults}</p>
        : <ul className="locate-candidate-grid">{matches.map(({ entry, primary, datePrefix, hint }) => <li key={entry.id}>
          <a className="locate-candidate" href={locateHref(entry.token)}>
            <strong className="locate-candidate-code">{primary}</strong>
            {(datePrefix || hint) && <span className="locate-candidate-meta">
              {datePrefix && <span className="locate-candidate-date">{datePrefix}</span>}
              {hint && <span className="locate-badge">{hint.state === 'assigned' ? hint.pieceCode : m[hint.state]}</span>}
            </span>}
          </a>
        </li>)}</ul>)}
    </section>
    <div className="locate-keypad" role="group" aria-label={m.keypad}>
      {digitKeys.map(digit => <button key={digit} type="button" className="locate-key" onClick={() => appendDigit(digit)}>{digit}</button>)}
      <button type="button" className="locate-key locate-key-action" aria-label={m.clear} disabled={!digits} onClick={() => setDigits('')}>C</button>
      <button type="button" className="locate-key" onClick={() => appendDigit('0')}>0</button>
      <button type="button" className="locate-key locate-key-action" aria-label={m.backspace} disabled={!digits} onClick={backspace}>
        <Delete size={24} aria-hidden="true" />
      </button>
    </div>
  </div>;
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
