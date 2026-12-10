import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAP_PIECE_VERSION } from '../../domain/mapPieceVersion';
import { I18nProvider } from '../../i18n/I18nProvider';
import type { PublicPlacementRepository, PublicTagLookup } from '../../storage/publicPlacementRepository';
import type { SoundMapEntry } from '../../storage/soundMapRepository';
import { LocatePage } from './LocatePage';
import { enableLocateMode, isLocateModeActive, LOCATE_MODE_KEY } from './locateMode';

const token = 'a'.repeat(48);
const detailHash = `#/locate/${token}`;
const createdAt = '2026-12-10T00:00:00Z';
const placement = { mapVersion: MAP_PIECE_VERSION, pieceCode: 'B4', x: 600, y: 970 };
const recommendation = { ...placement, pieceCode: 'B6', x: 900, state: 'assigned', confirmedLocation: null } as const;
const lookup: PublicTagLookup = {
  tag: {
    id: 'tag-1', label: 'CARD-01', serialNumber: 'CARD-01', inventoryLabel: null,
    categoryCode: null, status: 'bound', createdAt, recording: { id: 'audio-1', durationSeconds: 12, createdAt },
  },
  placement: null, recommendation: null, memoryLocation: null,
};
const firstCard: SoundMapEntry = {
  id: 'tag-1', token, label: 'CARD-01', categoryCode: null, durationSeconds: 12, createdAt, location: null,
};

function setup(result: PublicTagLookup | null = lookup) {
  const repository = {
    locateByToken: vi.fn<PublicPlacementRepository['locateByToken']>().mockResolvedValue(result),
    listPublicTags: vi.fn<PublicPlacementRepository['listPublicTags']>().mockResolvedValue([
      firstCard, { ...firstCard, id: 'tag-2', token: 'b'.repeat(48), label: 'CARD-02' },
    ]),
    getPlaybackUrl: vi.fn<PublicPlacementRepository['getPlaybackUrl']>().mockResolvedValue('https://audio.example/signed'),
  };
  function open(hash: string) {
    window.history.replaceState(null, '', hash);
    const token = hash.startsWith('#/locate/') ? hash.slice('#/locate/'.length) : undefined;
    return render(<I18nProvider><LocatePage repository={repository} token={token} /></I18nProvider>);
  }
  return { repository, open };
}

function expectReadOnly() {
  expect(document.querySelector('input[type="password"]')).not.toBeInTheDocument();
  expect(screen.queryAllByRole('button', {
    name: /编辑|編輯|保存|储存|儲存|覆盖|覆蓋|删除|刪除|重置|編集|上書き|削除|リセット|\b(edit|save|overwrite|delete|reset)\b/i,
    hidden: true,
  })).toHaveLength(0);
}

beforeEach(() => {
  enableLocateMode(0); // Clear in-memory dismissal without leaving an active expiry.
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('exhibition-audio-language-v2', 'zh-CN');
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

it('lists recorded cards, filters by number, and opens a pasted exhibit URL', async () => {
  setup().open('#/locate');
  expect(await screen.findByRole('link', { name: 'CARD-01' })).toHaveAttribute('href', detailHash);
  expect(screen.getByRole('link', { name: 'CARD-02' })).toBeInTheDocument();
  expectReadOnly();

  const search = screen.getByRole('searchbox', { name: '卡号或展签 URL' });
  fireEvent.change(search, { target: { value: 'card-02' } });
  expect(screen.queryByRole('link', { name: 'CARD-01' })).not.toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'CARD-02' })).toBeInTheDocument();

  fireEvent.change(search, { target: { value: `https://voice.heisei.space/#/t/${token}` } });
  expect(screen.queryByRole('link', { name: /CARD-/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '查询' }));
  expect(window.location.hash).toBe(detailHash);
});

it('prefers the registered position and renders the zoomed board and all 73 boards', async () => {
  const { open, repository } = setup({ ...lookup, placement, recommendation });
  open(detailHash);
  expect(await screen.findByRole('heading', { name: '已登记 · B4' })).toBeInTheDocument();
  expect(screen.queryByText(/推荐位置/)).not.toBeInTheDocument();
  expect(repository.locateByToken).toHaveBeenCalledExactlyOnceWith(token);
  const zoom = screen.getByRole('img', { name: '单板放大 · B4' });
  expect(zoom.tagName).toBe('svg');
  expect(zoom.querySelector('path[data-board="B4"].locate-target')).toBeInTheDocument();
  expect(screen.getByRole('img', { name: '73 块总览' }).querySelectorAll('path[data-board]')).toHaveLength(73);
  expectReadOnly();
});

it('shows a recommended position when no placement is registered', async () => {
  setup({ ...lookup, recommendation }).open(detailHash);
  expect(await screen.findByRole('heading', { name: '推荐位置 · B6' })).toBeInTheDocument();
  expect(screen.queryByText(/已登记 ·/)).not.toBeInTheDocument();
  expectReadOnly();
});

it.each([
  ['needs_review', '边界附近·需核对'],
  ['outside_map', '地图范围外'],
] as const)('shows the %s recommendation state without a board', async (state, message) => {
  setup({
    ...lookup, recommendation: { ...recommendation, state, pieceCode: null, x: null, y: null },
  }).open(detailHash);
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.queryAllByRole('img')).toHaveLength(0);
  expectReadOnly();
});

it('shows the disabled state without a board or playback', async () => {
  setup({ ...lookup, tag: { ...lookup.tag, status: 'disabled', recording: null } }).open(detailHash);
  expect(await screen.findByText('已停用')).toBeInTheDocument();
  expect(screen.queryAllByRole('img')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: '试听' })).not.toBeInTheDocument();
  expectReadOnly();
});

it('shows a not-found heading for an unknown tag', async () => {
  setup(null).open(detailHash);
  expect(await screen.findByRole('heading', { name: '未找到展签' })).toBeInTheDocument();
  expectReadOnly();
});

it('loads and plays a bound recording on demand', async () => {
  const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const { open, repository } = setup();
  const { container } = open(detailHash);
  const listen = await screen.findByRole('button', { name: '试听' });
  expect(repository.getPlaybackUrl).not.toHaveBeenCalled();
  fireEvent.click(listen);

  const playback = await screen.findByRole('button', { name: '播放录音' });
  expect(repository.getPlaybackUrl).toHaveBeenCalledExactlyOnceWith(token);
  expect(container.querySelector('audio')).toHaveAttribute('src', 'https://audio.example/signed');
  fireEvent.click(playback);
  expect(await screen.findByRole('button', { name: '暂停播放' })).toHaveAttribute('aria-pressed', 'true');
  expect(play).toHaveBeenCalledOnce();
  expectReadOnly();
});

it('keeps tap-to-locate active when storage writes are blocked', async () => {
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('Storage is restricted', 'QuotaExceededError');
  });

  setup().open('#/locate');
  await screen.findByRole('link', { name: 'CARD-01' });
  expect(setItem).toHaveBeenCalledWith(LOCATE_MODE_KEY, expect.any(String));
  expect(isLocateModeActive()).toBe(true);
  expect(screen.getByRole('button', { name: '关闭碰卡直达' })).toHaveAttribute('aria-pressed', 'true');
});

it('keeps tap-to-locate off for the session when returning to the list', async () => {
  const { open } = setup();
  const list = open('#/locate');
  expect(await screen.findByRole('link', { name: 'CARD-01' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '关闭碰卡直达' })).toHaveAttribute('aria-pressed', 'true');
  list.unmount();

  const detail = open(detailHash);
  await screen.findByRole('heading', { name: 'CARD-01' });
  fireEvent.click(screen.getByRole('button', { name: '关闭碰卡直达' }));
  expect(screen.getByRole('button', { name: '开启碰卡直达' })).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(screen.getByRole('link', { name: '展签列表' }));
  await waitFor(() => expect(window.location.hash).toBe('#/locate'));
  detail.unmount();

  open(window.location.hash);
  await screen.findByRole('link', { name: 'CARD-01' });
  const enable = screen.getByRole('button', { name: '开启碰卡直达' });
  expect(enable).toHaveAttribute('aria-pressed', 'false');
  fireEvent.click(enable);
  expect(screen.getByRole('button', { name: '关闭碰卡直达' })).toHaveAttribute('aria-pressed', 'true');
  expectReadOnly();
});
