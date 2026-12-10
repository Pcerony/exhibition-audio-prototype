import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, ExternalLink, Languages, Mic, Pencil, RotateCcw, Send, Utensils, Compass, HeartHandshake, Sparkles, X } from 'lucide-react';
import type { Tag } from '../../domain/tags';
import type { VisitorRepository } from '../../storage/repository';
import { useRecorder } from './useRecorder';
import { LanguageSwitch } from '../../i18n/LanguageSwitch';
import { useI18n } from '../../i18n/I18nProvider';
import { transcriptionLanguageForLocale } from '../../domain/transcriptionLanguage';
import './visitor.css';
import { memoryLocationUrl, type MapPoint, type MemoryLocation } from '../../domain/location';
import { LocationPicker } from './LocationPicker';
import { MemoryLocationMap } from './MemoryLocationMap';
import { VisitorAudioPlayer } from './VisitorAudioPlayer';
import { PolicyLinks } from './PolicyPage';
import type { MessageKey } from '../../i18n/messages';
import { displayTagCode, isMemoryCategoryCode, type MemoryCategoryCode } from '../../domain/classification';
import { defaultTranslationLanguage, translationLanguages, type TranslationLanguage } from '../../domain/translation';
import type { SoundMapRepository } from '../../storage/soundMapRepository';
import { soundMapMessages } from './sound-map/soundMapMessages';
import { MapPinned } from 'lucide-react';

const SoundMapPage = lazy(() => import('./sound-map/SoundMapPage').then(({ SoundMapPage: page }) => ({ default: page })));
type Props = { repository: VisitorRepository; token: string; soundMapRepository?: SoundMapRepository };

export function VisitorPage({ repository, token, soundMapRepository }: Props) {
  const { t, locale } = useI18n();
  const mapCopy = soundMapMessages[locale];
  const [exploring, setExploring] = useState(false);
  const [stage, setStage] = useState<'intro' | 'theme' | 'map' | 'record'>('intro');
  const [theme, setTheme] = useState<MemoryCategoryCode | ''>('');
  const [mapVisited, setMapVisited] = useState(false);
  const [tag, setTag] = useState<Tag | null | undefined>(undefined);
  const [loadedToken, setLoadedToken] = useState('');
  const [audioUrl, setAudioUrl] = useState('');
  const [justSubmitted, setJustSubmitted] = useState(false);
  const [playbackFailed, setPlaybackFailed] = useState(false);
  const [playbackRevision, setPlaybackRevision] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
  const [message, setMessage] = useState<MessageKey | ''>('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [location, setLocation] = useState<MemoryLocation | null>(null);
  const [mapPoint, setMapPoint] = useState<MapPoint | null>(null);
  const [selectedTranslationLanguage, setSelectedTranslationLanguage] = useState<TranslationLanguage | null>(null);
  const [translatedText, setTranslatedText] = useState('');
  const [translatedLanguage, setTranslatedLanguage] = useState<TranslationLanguage | null>(null);
  const [translationLoading, setTranslationLoading] = useState(false);
  const [translationFailed, setTranslationFailed] = useState(false);
  const audioObjectUrl = useRef('');
  const shellRef = useRef<HTMLElement>(null);
  const categoryButtonRef = useRef<HTMLButtonElement>(null);
  const categoryDialogRef = useRef<HTMLDivElement>(null);
  const activeToken = useRef(token);
  activeToken.current = token;
  const translationLanguage = selectedTranslationLanguage ?? defaultTranslationLanguage(locale);
  const translationLanguageRef = useRef(translationLanguage);
  translationLanguageRef.current = translationLanguage;
  const recorder = useRecorder();
  useEffect(() => {
    if (exploring) shellRef.current?.querySelectorAll('audio').forEach(audio => audio.pause());
  }, [exploring]);

  useEffect(() => {
    let active = true;
    setTag(undefined);
    setLoadedToken('');
    setLoadFailed(false);
    setMessage('');
    setAudioUrl('');
    setJustSubmitted(false);
    setStage('intro'); setTheme(''); setMapVisited(false);
    setLocation(null);
    setMapPoint(null);
    setSubmitting(false);
    setCategoryDialogOpen(false);
    setSelectedTranslationLanguage(null);
    setTranslatedText('');
    setTranslatedLanguage(null);
    setTranslationLoading(false);
    setTranslationFailed(false);
    recorder.discard();
    repository.getTag(token).then((value) => {
      if (active) {
        setTag(value);
        setLoadedToken(token);
      }
    }).catch(() => {
      if (active) {
        setLoadFailed(true);
        setTag(null);
        setLoadedToken(token);
      }
    });
    return () => { active = false; };
  }, [repository, token, recorder.discard]);

  useEffect(() => {
    let active = true;
    setPlaybackFailed(false);
    setAudioUrl('');
    if (justSubmitted || !tag?.recording) {
      setAudioUrl('');
      return;
    }
    repository.getVisitorPlaybackUrl(token).then((url) => {
      if (active && url) {
        audioObjectUrl.current = url.startsWith('blob:') ? url : '';
        setAudioUrl(url);
      } else if (active) setPlaybackFailed(true);
    }).catch(() => { if (active) setPlaybackFailed(true); });
    return () => {
      active = false;
      if (audioObjectUrl.current) URL.revokeObjectURL(audioObjectUrl.current);
      audioObjectUrl.current = '';
    };
  }, [repository, token, tag?.recording?.id, playbackRevision, justSubmitted]);

  async function submitRecording() {
    if (!recorder.blob || submitting) return;
    if (!isMemoryCategoryCode(theme)) { setStage('theme'); return; }
    setSubmitting(true);
    setMessage('');
    try {
      const result = await repository.claim(token, {
        id: crypto.randomUUID(), blob: recorder.blob, nickname: '', duration: recorder.duration, location, mapPoint, categoryCode: theme, transcriptionConsent: true, transcriptionLanguage: transcriptionLanguageForLocale(locale),
      });
      if (activeToken.current !== token) return;
      if (result.status === 'claimed' || result.status === 'already-bound') {
        setTag(result.tag);
        setJustSubmitted(result.status === 'claimed');
        recorder.discard();
        setMessage(result.status === 'claimed' ? 'visitor.success' : 'visitor.duplicate');
      } else {
        setMessage('visitor.unavailable');
      }
    } catch {
      if (activeToken.current === token) setMessage('visitor.submitFailure');
    } finally {
      if (activeToken.current === token) setSubmitting(false);
    }
  }

  async function translateTranscript() {
    if (translationLoading) return;
    const requestedLanguage = translationLanguage;
    setTranslationLoading(true);
    setTranslationFailed(false);
    setTranslatedText('');
    try {
      const value = await repository.translateTranscript(token, requestedLanguage);
      if (activeToken.current === token && translationLanguageRef.current === requestedLanguage) {
        setTranslatedText(value);
        setTranslatedLanguage(requestedLanguage);
      }
    } catch {
      if (activeToken.current === token && translationLanguageRef.current === requestedLanguage) setTranslationFailed(true);
    } finally {
      if (activeToken.current === token) setTranslationLoading(false);
    }
  }

  async function retryLoading() {
    setLoadedToken('');
    try {
      const value = await repository.getTag(token);
      if (activeToken.current !== token) return;
      setTag(value);
      setLoadFailed(false);
    } finally {
      if (activeToken.current === token) setLoadedToken(token);
    }
  }


  const footer = <footer className="outdoor-flow-footer"><LanguageSwitch visitor /><div className="outdoor-brand"><img src={`${import.meta.env.BASE_URL}sodeslab-logo.png`} alt="SoDesLab" width="150" height="48" /></div></footer>;
  const loading = loadedToken !== token || tag === undefined;
  const step = stage === 'intro' ? 1 : stage === 'theme' ? 2 : stage === 'map' ? 3 : recorder.state === 'ready' ? 5 : 4;
  const stepLabel = [t('flow.intro'), t('flow.theme'), t('flow.map'), t('flow.record'), t('flow.confirm')];
  const categories = [
    { code: 'A', label: t('flow.food'), Icon: Utensils },
    { code: 'B', label: t('flow.travel'), Icon: Compass },
    { code: 'C', label: t('flow.encounter'), Icon: HeartHandshake },
    { code: 'D', label: t('flow.otherOption'), Icon: Sparkles },
  ] as const;
  const selectedCategory = categories.find(category => category.code === theme);
  const topic = tag?.categoryCode === 'D' ? t('flow.other') : categories.find(category => category.code === tag?.categoryCode)?.label;
  const tagNumber = tag ? displayTagCode(tag.categoryCode, tag.serialNumber, tag.label) : '';
  const tagNumberTitle = topic ? `${topic} ${tagNumber}` : undefined;
  const header = <header className="outdoor-header"><LanguageSwitch visitor /><div className="outdoor-brand"><img src={`${import.meta.env.BASE_URL}sodeslab-logo.png`} alt="SoDesLab" width="150" height="48" />{tag && stage === 'intro' && <span className="visitor-tag-number" data-testid="visitor-tag-number" title={tagNumberTitle}>{tagNumber}</span>}</div></header>;
  const recordedTitle = () => {
    const dateValue = new Date(tag?.recording?.createdAt ?? tag?.createdAt ?? '');
    const date = Number.isNaN(dateValue.getTime()) ? '' : new Intl.DateTimeFormat(locale, {
      timeZone: 'Asia/Tokyo', dateStyle: 'long',
    }).format(dateValue);
    const name = tag?.recording?.nickname.trim();
    if (!topic || tag?.categoryCode === 'D') {
      if (name) return date ? t('visitor.recordedFukuokaNamedDated', { name, date }) : t('visitor.recordedFukuokaNamed', { name });
      return date ? t('visitor.recordedFukuokaDated', { date }) : t('visitor.recordedFukuoka');
    }
    if (name) return date ? t('visitor.recordedNamedDated', { name, date, topic }) : t('visitor.recordedNamed', { name, topic });
    return date ? t('visitor.recordedAnonymousDated', { date, topic }) : t('visitor.recordedAnonymous', { topic });
  };
  const memoryKicker = t('flow.memory');
  const thanksKicker = `${memoryKicker} · ${t('flow.thanks')}`;
  useEffect(() => {
    if (loading) return;
    if (document.scrollingElement) document.scrollingElement.scrollTop = 0;
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const heading = Array.from(shellRef.current?.querySelectorAll('h1') ?? [])
      .find(element => !element.closest('[hidden]'));
    if (heading) {
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    }
  }, [stage, step, loading, Boolean(tag?.recording)]);
  useEffect(() => {
    if (categoryDialogOpen) categoryDialogRef.current?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    else categoryButtonRef.current?.focus();
  }, [categoryDialogOpen]);
  const back = () => {
    if (stage === 'theme') setStage('intro');
    else if (stage === 'map') setStage('theme');
    else if (stage === 'record') setStage('map');
  };
  return <><main ref={shellRef} hidden={exploring} className={`visitor-shell outdoor-shell ${stage !== 'intro' ? 'flow-layout' : ''}`}>
    {stage === 'intro' && header}
    {stage !== 'intro' && tag && <span className="visitor-tag-number visitor-tag-number-corner" data-testid="visitor-tag-number" title={tagNumberTitle}>{tagNumber}</span>}
    {loading ? <section className="outdoor-loading" role="status"><span className="loading-ring" aria-hidden="true" /><p>{t('app.loading')}</p></section>
      : !tag || tag.status === 'disabled' ? <section className="outdoor-step"><h1>{!tag && !loadFailed ? t('visitor.notFoundTitle') : t('visitor.unavailable')}</h1><p>{!tag && !loadFailed ? t('visitor.notFoundBody') : t('visitor.submitFailure')}</p>{loadFailed && <button className="primary-action" onClick={() => { void retryLoading().catch(() => {}); }}>{t('flow.retry')}</button>}</section>
      : tag.recording && justSubmitted ? <section className="outdoor-step placement-view">
        <p className="step-kicker">{thanksKicker}</p>
        <h1>{mapCopy.saved}</h1>
        <p className="placement-help">{mapCopy.savedHelp}</p>
        {soundMapRepository && <button className="primary-action sound-map-entry" onClick={() => setExploring(true)}><MapPinned size={24}/>{mapCopy.after}<ArrowRight size={22}/></button>}
        {tag.recording.location && <>
          <MemoryLocationMap location={tag.recording.location} />
          <a className="secondary-action placement-map-link" href={memoryLocationUrl(tag.recording.location)!} target="_blank" rel="noreferrer"><ExternalLink size={20}/>{t('location.openInMaps')}</a>
        </>}
        {message && <p role="status" className="visitor-message"><Check size={22}/>{t(message)}</p>}
        <p className="optional-physical-placement">{mapCopy.physical}</p>
      </section> : tag.recording ? <section className="outdoor-step recorded-view">
        <p className="step-kicker">{message ? thanksKicker : memoryKicker}</p>
        <h1>{recordedTitle()}</h1>
        <div className="outdoor-wave" aria-hidden="true">{Array.from({length:25}, (_,i) => <i key={i} style={{height: `${20+(i*37)%80}%`}} />)}</div>
        {playbackFailed ? <button className="secondary-action" onClick={() => setPlaybackRevision(v => v+1)}><RotateCcw />{t('visitor.retryPlayback')}</button> : audioUrl ? <VisitorAudioPlayer src={audioUrl} purpose="recording" onPlaybackError={() => setPlaybackFailed(true)} /> : <p role="status">{t('visitor.loadingAudio')}</p>}
        {tag.recording.location && <a className="secondary-action" href={memoryLocationUrl(tag.recording.location)!} target="_blank" rel="noreferrer">{t('location.view')}<ArrowRight size={22}/></a>}
        {soundMapRepository && <button className="secondary-action sound-map-entry" onClick={() => setExploring(true)}><MapPinned size={22}/>{mapCopy.more}<ArrowRight size={22}/></button>}
        {message && <p role="status" className="visitor-message"><Check size={22}/>{t(message)}</p>}
        {tag.recording.transcript?.trim() && <details className="visitor-transcript"><summary>{t('transcription.show')}</summary>
          <p>{tag.recording.transcript}</p>
          <small>{t('transcription.accuracy')}</small>
          <div className="visitor-translation-controls">
            <label className="visitor-translation-language" htmlFor="visitor-translation-language">
              {t('transcription.translationLanguage')}
              <select id="visitor-translation-language" value={translationLanguage} onChange={event => {
                setSelectedTranslationLanguage(event.target.value as TranslationLanguage);
                setTranslatedText('');
                setTranslatedLanguage(null);
                setTranslationFailed(false);
              }}>
                {translationLanguages.map(language => <option key={language.code} value={language.code}>{language.name}</option>)}
              </select>
            </label>
            <button className="visitor-translate-button" type="button" disabled={translationLoading} onClick={() => void translateTranscript()}>
              <Languages size={18} aria-hidden="true" />{t('transcription.translate')}
            </button>
          </div>
          {translationLoading && <p role="status" className="visitor-translation-status">{t('transcription.translating')}</p>}
          {translationFailed && <p role="alert" className="visitor-translation-status">{t('transcription.translationFailed')}</p>}
          {translatedText && translatedLanguage === translationLanguage && <><p className="visitor-translation-result" lang={translatedLanguage} dir="auto">{translatedText}</p><small>{t('transcription.translationAccuracy')}</small></>}
        </details>}
      </section> : <>
        <div className="outdoor-progress">
          <div className="outdoor-progress-track" role="progressbar" aria-label={t('flow.progress')} aria-valuemin={1} aria-valuemax={5} aria-valuenow={step} aria-valuetext={`${step} / 05`}>
            {Array.from({ length: 5 }, (_, index) => <span key={index} aria-hidden="true" className={`outdoor-progress-segment${index < step ? ' is-complete' : ''}`} />)}
          </div>
          <div className="outdoor-progress-row">
            {stage !== 'intro' && <button title={t('flow.back')} aria-label={t('flow.back')} disabled={submitting || recorder.starting || recorder.state === 'recording'} onClick={back}><ArrowLeft size={22}/><span>{t('flow.back')}</span></button>}
            <div className="outdoor-progress-meta">
              <span className="step-number">{String(step).padStart(2,'0')}<small> / 05</small></span>
              <span className="outdoor-progress-label">{stepLabel[step-1]}</span>
            </div>
          </div>
        </div>
        {stage === 'intro' && <section className="outdoor-step intro-step"><p className="step-kicker">{t('app.title')}</p><h1>{t('flow.slogan')}</h1><p className="outdoor-notice">{t('transcription.notice')}</p><PolicyLinks includeGroqPrivacy /><p className="map-public-notice">{mapCopy.published}</p><button className="primary-action" onClick={() => setStage('theme')}>{t('flow.begin')}<ArrowRight size={25}/></button>{soundMapRepository && <button className="secondary-action sound-map-entry" onClick={() => setExploring(true)}><MapPinned size={22}/>{mapCopy.before}<ArrowRight size={22}/></button>}</section>}
        {stage === 'theme' && <section className="outdoor-step"><h1>{t('flow.themeTitle')}</h1><div className="theme-options">{categories.map(({ code, label, Icon }) => <button key={code} aria-pressed={theme === code} onClick={() => { setTheme(code); setMapVisited(true); setStage('map'); }}><Icon size={30}/><span>{label}</span><ArrowRight size={22}/></button>)}</div></section>}
        {mapVisited && <div hidden={stage !== 'map'}><LocationPicker key={token} onDone={(value, point) => { setLocation(value); setMapPoint(point ?? null); setStage('record'); }} /></div>}
        {stage === 'record' && <section className="outdoor-step recording-view">
          <h1>{recorder.state === 'ready' ? t('flow.preview') : t('visitor.promptTitle')}</h1>
          {recorder.state === 'ready' && <><div className="outdoor-actions review-submit-actions"><button className="primary-action" disabled={submitting} onClick={submitRecording}><Send size={24}/>{submitting ? t('visitor.submitting') : t('visitor.submit')}</button></div><p className="outdoor-notice review-public-notice">{t('flow.publicNotice')}</p></>}
          {recorder.state !== 'ready' && <div className={`outdoor-recorder ${recorder.state}`}><Mic size={52} strokeWidth={1.7}/><p className="record-time">{formatDuration(recorder.duration)}</p><p>{recorder.state === 'recording' ? t('visitor.recordingNow') : t('visitor.recordHint')}</p></div>}
          {recorder.error && <p className="inline-error" role="alert">{recorder.error}</p>}
          {recorder.state === 'ready' && <h2 className="review-audio-heading">{t('flow.reviewAgainTitle')}</h2>}
          {recorder.state === 'ready' && <div className="review-audio-actions">
            {recorder.previewUrl && <><div className="outdoor-wave" aria-hidden="true">{Array.from({length:25},(_,i)=><i key={i} style={{height:`${20+(i*37)%80}%`}}/>)}</div><VisitorAudioPlayer src={recorder.previewUrl} purpose="preview" /></>}
            <button className="secondary-action" disabled={submitting} onClick={recorder.discard}><RotateCcw size={21}/>{t('visitor.retake')}</button>
          </div>}
          {recorder.state === 'ready' && <div className="review-confirmations">
            <section className="review-confirmation review-category" data-testid="review-category">
              <div className="review-confirmation-copy"><p>{t('flow.categoryConfirm', { category: selectedCategory?.label ?? '' })}</p></div>
              <button ref={categoryButtonRef} className="review-edit-button" type="button" onClick={() => setCategoryDialogOpen(true)}><Pencil size={16}/>{t('flow.changeCategory')}</button>
            </section>
            {location && <section className="review-confirmation review-location" data-testid="review-location">
              <div className="review-location-heading"><p>{t('flow.locationConfirm')}</p><button className="review-edit-button" type="button" onClick={() => setStage('map')}><Pencil size={16}/>{t('flow.changeLocation')}</button></div>
              <MemoryLocationMap location={location} />
            </section>}
          </div>}
          {categoryDialogOpen && recorder.state === 'ready' && <div className="category-dialog-backdrop" onClick={event => { if (event.target === event.currentTarget) setCategoryDialogOpen(false); }}>
            <div ref={categoryDialogRef} className="category-dialog" role="dialog" aria-modal="true" aria-labelledby="category-dialog-title" onKeyDown={event => {
              if (event.key === 'Escape') setCategoryDialogOpen(false);
              if (event.key === 'Tab') {
                const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
                const first = buttons[0];
                const last = buttons.at(-1);
                if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
                else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
              }
            }}>
              <div className="category-dialog-heading"><h2 id="category-dialog-title">{t('flow.changeCategory')}</h2><button className="category-dialog-close" type="button" aria-label={t('flow.cancel')} onClick={() => setCategoryDialogOpen(false)}><X size={22}/></button></div>
              <div className="category-dialog-options">{categories.map(({ code, label, Icon }) => <button key={code} type="button" aria-pressed={theme === code} onClick={() => { setTheme(code); setCategoryDialogOpen(false); }}><Icon size={20}/><span>{label}</span></button>)}</div>
            </div>
          </div>}
          {recorder.state !== 'ready' && <div className="outdoor-actions">{recorder.state === 'recording' ? <button className="primary-action stop-action" onClick={recorder.stop}><span className="stop-square"/>{t('visitor.stop')}</button> : <button className="primary-action" onClick={recorder.start} disabled={recorder.starting || submitting}><Mic size={26}/>{t('visitor.start')}</button>}</div>}
          {recorder.state !== 'ready' && <p className="outdoor-notice">{t('flow.publicNotice')}</p>}
          {message && <p className="visitor-message" role="status">{t(message)}</p>}
        </section>}
      </>}
    {stage !== 'intro' && footer}
  </main>{exploring && soundMapRepository && <Suspense fallback={<div className="outdoor-loading" role="status">{t('app.loading')}</div>}><SoundMapPage repository={soundMapRepository} onClose={() => setExploring(false)} onContinue={!tag?.recording ? () => { setExploring(false); setStage('theme'); } : undefined} focusRecordingId={justSubmitted ? tag?.recording?.id : undefined} /></Suspense>}</>;
}

function formatDuration(seconds: number) {
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
}
