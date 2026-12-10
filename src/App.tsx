import { lazy, Suspense, useEffect, useState } from 'react';
import { ArrowUpRight, Nfc, MapPinned } from 'lucide-react';
import { AdminPage } from './features/admin/AdminPage';
import { CloudAdminPage } from './features/admin/CloudAdminPage';
import { VisitorPage } from './features/visitor/VisitorPage';
import { createBrowserRepository, type TagRepository } from './storage/repository';
import { createSupabaseVisitorRepository, hasSupabaseConfig } from './storage/supabaseVisitorRepository';
import { createConfiguredCloudAdminRepository } from './storage/cloudAdminRepository';
import { LanguageSwitch } from './i18n/LanguageSwitch';
import { operatorLocale, useI18n } from './i18n/I18nProvider';
import './styles.css';
import { PolicyLinks, PolicyPage } from './features/visitor/PolicyPage';
import { VisitorPreviewPage } from './features/visitor/VisitorPreviewPage';
const StaffEntry=lazy(()=>import('./features/staff/StaffEntry'));
const AndroidLocationMap = lazy(() => import('./features/staff/AndroidLocationMap'));
const StaffQrEntry = lazy(() => import('./features/staff/StaffQrEntry'));
const QrFallbackPage = lazy(() => import('./features/admin/QrFallbackPage').then(({ QrFallbackPage: page }) => ({ default: page })));
import { createLocalSoundMapRepository, createSupabaseSoundMapRepository } from './storage/soundMapRepository';
import { soundMapMessages } from './features/visitor/sound-map/soundMapMessages';
import { isLocateModeActive } from './features/locate/locateMode';

const SoundMapPage = lazy(() => import('./features/visitor/sound-map/SoundMapPage').then(({ SoundMapPage: page }) => ({ default: page })));
const LocatePage = lazy(() => import('./features/locate/LocatePage'));

const repository = createBrowserRepository();
const cloudConfigured = hasSupabaseConfig();
const visitorRepository = cloudConfigured ? createSupabaseVisitorRepository() : repository;
const soundMapRepository = cloudConfigured ? createSupabaseSoundMapRepository(visitorRepository) : import.meta.env.PROD ? null : createLocalSoundMapRepository(repository);
const adminRepository = cloudConfigured ? createConfiguredCloudAdminRepository() : null;
const DEMO_TOKEN = 'demo-001';
let seedPromise: Promise<void> | null = null;

function seedDemoTag() {
  if (!seedPromise) {
    seedPromise = repository.listTags().then(async (tags) => {
      if (!tags.length && !(await repository.getTag(DEMO_TOKEN))) {
        await repository.createTag({ id: 'demo-tag', token: DEMO_TOKEN, label: 'Demo 01', batch: 'Demo' });
      }
    });
  }
  return seedPromise;
}

export function App() {
  const [route, setRoute] = useState(readLocation);
  const [ready, setReady] = useState(false);
  const { locale, t } = useI18n();
  const resolvedRoute = resolveAppRoute(route.pathname, route.hash, route.search);
  const locating = resolvedRoute.type === 'locate'
    || (resolvedRoute.type === 'tag' && shouldLocateTag(route.search, route.hash));

  useEffect(() => {
    const updatePath = () => setRoute(readLocation());
    window.addEventListener('popstate', updatePath);
    window.addEventListener('hashchange', updatePath);
    return () => {
      window.removeEventListener('popstate', updatePath);
      window.removeEventListener('hashchange', updatePath);
    };
  }, []);

  useEffect(() => {
    if (locating || cloudConfigured || import.meta.env.PROD) setReady(true);
    else void seedDemoTag().then(() => setReady(true));
  }, [locating]);

  useEffect(() => {
    document.documentElement.lang = locating
      ? (locale === 'en' ? 'en-US' : operatorLocale(locale))
      : ['admin', 'qr', 'staff', 'staffQr'].includes(resolvedRoute.type) ? operatorLocale(locale) : locale;
    document.title = t('app.title');
  }, [locale, t, locating, resolvedRoute.type]);

  if (!ready) return <main className="outdoor-loading" role="status"><span className="loading-ring" aria-hidden="true" /><p>{t('app.loading')}</p></main>;
  if (locating && (resolvedRoute.type === 'locate' || resolvedRoute.type === 'tag')) {
    if (!soundMapRepository) return <main className="visitor-shell"><p role="alert">{t('app.cloudMissing')}</p></main>;
    return <Suspense fallback={<main className="outdoor-loading" role="status">{t('app.loading')}</main>}>
      <LocatePage token={resolvedRoute.token} visitor={visitorRepository} localTags={cloudConfigured ? undefined : repository} soundMap={soundMapRepository} />
    </Suspense>;
  }
  if (resolvedRoute.type === 'androidLocation') return <Suspense fallback={null}><AndroidLocationMap key={route.hash} hash={route.hash} /></Suspense>;
  if (resolvedRoute.type === 'staffQr') {
    if (!cloudConfigured) return <main className="visitor-shell"><p className="visitor-intro">{t('app.cloudMissing')}</p></main>;
    return <Suspense fallback={<main className="outdoor-loading" role="status">{t('app.loading')}</main>}><StaffQrEntry /></Suspense>;
  }
  if(resolvedRoute.type==='staff') {
    if(!cloudConfigured)return <main className="visitor-shell"><p>{t('app.cloudMissing')}</p></main>;
    return <Suspense fallback={<main className="outdoor-loading" role="status">{t('app.loading')}</main>}><StaffEntry/></Suspense>;
  }
  if (resolvedRoute.type === 'map') {
    if (!soundMapRepository) return <main className="visitor-shell"><p>{t('app.cloudMissing')}</p></main>;
    return <Suspense fallback={<main className="outdoor-loading" role="status"><span className="loading-ring"/><p>{t('app.loading')}</p></main>}><SoundMapPage repository={soundMapRepository} onClose={() => { window.location.hash = '#/'; }} /></Suspense>;
  }
  if (resolvedRoute.type === 'preview') return <VisitorPreviewPage />;
  if (resolvedRoute.type === 'privacy' || resolvedRoute.type === 'terms') return <PolicyPage kind={resolvedRoute.type} />;
  if (resolvedRoute.type === 'tag') {
    if (import.meta.env.PROD && !cloudConfigured) return <main className="visitor-shell"><p className="visitor-intro">{t('app.cloudMissing')}</p></main>;
    return <VisitorPage key={resolvedRoute.token} repository={visitorRepository} soundMapRepository={soundMapRepository ?? undefined} token={decodeURIComponent(resolvedRoute.token)} />;
  }
  const baseUrl = new URL(import.meta.env.BASE_URL, window.location.origin).href;
  if (resolvedRoute.type === 'admin' || resolvedRoute.type === 'qr') {
    if (resolvedRoute.type === 'qr') {
      if (!adminRepository) return <main className="visitor-shell"><p className="visitor-intro">{t('app.cloudMissing')}</p></main>;
      return <Suspense fallback={<main className="outdoor-loading" role="status"><span className="loading-ring" aria-hidden="true" /><p>{t('app.loading')}</p></main>}><QrFallbackPage repository={adminRepository} /></Suspense>;
    }
    if (adminRepository) return <CloudAdminPage repository={adminRepository} baseUrl="https://voice.heisei.space/" />;
    if (import.meta.env.PROD) return <main className="visitor-shell"><p className="visitor-intro">{t('app.cloudMissing')}</p></main>;
    return <AdminPage repository={repository} baseUrl={baseUrl} />;
  }
  return <main className="visitor-shell welcome-shell outdoor-shell">
    <header className="outdoor-header"><LanguageSwitch visitor /><img src={`${import.meta.env.BASE_URL}sodeslab-logo.png`} alt="SoDesLab" width="150" height="48" /></header>
    <section className="welcome-content">
      <p className="eyebrow">{t('welcome.kicker')}</p>
      <h1>{t('welcome.title')}</h1>
      <p className="visitor-intro">{t('welcome.body')}</p>
      <div className="nfc-instruction"><Nfc size={30} strokeWidth={1.6} /><p>{t('welcome.instruction')}</p></div>
      {soundMapRepository && <a className="secondary-action sound-map-entry" href={`${baseUrl}#/map`}><MapPinned size={22}/>{soundMapMessages[locale].before}<ArrowUpRight size={18}/></a>}
      {!cloudConfigured && !import.meta.env.PROD && <a className="welcome-demo-link" href={`${baseUrl}#/t/${DEMO_TOKEN}`}>{t('welcome.demo')} <ArrowUpRight size={16} /></a>}
    </section>
    {!cloudConfigured && !import.meta.env.PROD && <footer className="visitor-footer"><a href={`${baseUrl}#/admin`}>{t('welcome.admin')}</a></footer>}
    <PolicyLinks />
  </main>;
}

export function resolveTagToken(pathname: string, hash: string) {
  const activePath = (hash.startsWith('#/') ? hash.slice(1) : pathname).split('?')[0];
  return activePath.match(/^\/t\/([^/]+)\/?$/)?.[1] ?? null;
}

function readLocation() {
  const { pathname, hash, search } = window.location;
  return { pathname, hash, search };
}

export function shouldLocateTag(search: string, hash: string) {
  return isLocateModeActive() && ![search, hash.split('?')[1]].some(query => new URLSearchParams(query).getAll('view').includes('visitor'));
}

export function resolveAppRoute(pathname: string, hash: string, search = ''): { type: 'tag'; token: string } | { type: 'locate'; token?: string } | { type: 'admin' | 'qr' | 'staff' | 'staffQr' | 'preview' | 'map' | 'androidLocation' } | { type: 'welcome' } | { type: 'privacy' | 'terms' } {
  const [activePath, query] = (hash.startsWith('#/') ? hash.slice(1) : pathname + search).split('?');
  if (hash.startsWith('#/android-location?')) return { type: 'androidLocation' };
  const locate = activePath.match(/^\/locate(?:\/([^/]+))?\/?$/);
  if (locate) {
    const token = locate[1] ?? new URLSearchParams(query).get('token');
    return token ? { type: 'locate', token } : { type: 'locate' };
  }
  if (activePath === '/staff/qr' || activePath === '/staff/qr/') return { type: 'staffQr' };
  if(activePath==='/staff'||activePath==='/staff/')return {type:'staff'};
  if (activePath === '/map' || activePath === '/map/') return { type: 'map' };
  if (activePath === '/preview' || activePath === '/preview/') return { type: 'preview' };
  if (activePath === '/privacy') return { type: 'privacy' };
  if (activePath === '/terms') return { type: 'terms' };
  if (activePath === '/admin/qr' || activePath === '/admin/qr/') return { type: 'qr' };
  const token = activePath.match(/^\/t\/([^/]+)\/?$/)?.[1];
  if (token) return { type: 'tag', token };
  if (activePath === '/admin' || activePath === '/admin/') return { type: 'admin' };
  return { type: 'welcome' };
}

export function getRepositoryForTesting(): TagRepository {
  return repository;
}
