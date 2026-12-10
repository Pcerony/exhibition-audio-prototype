import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAP_PIECE_VERSION } from '../../domain/mapPieceVersion';
import { I18nProvider } from '../../i18n/I18nProvider';
import type { PublicPlacementRepository, PublicTagLookup } from '../../storage/publicPlacementRepository';
import type { SoundMapEntry } from '../../storage/soundMapRepository';
import { LocatePage } from './LocatePage';

const token = 'a'.repeat(48);
const guideKey = 'locate-guide-seen-v1';
const languageKey = 'locate-language-v1';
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
      ...['D004', 'A014', 'C004', 'A040', 'B004', 'A004'].map(code => ({
        ...firstCard, id: code, token: code === 'A004' ? token : code[0].toLowerCase().repeat(48),
        label: `261017-${code}`,
      })),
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
  localStorage.clear();
  sessionStorage.clear();
  localStorage.setItem('exhibition-audio-language-v2', 'zh-CN');
  localStorage.setItem(languageKey, 'zh-CN');
  localStorage.setItem(guideKey, '1');
});

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function press(key: string) {
  fireEvent.click(screen.getByRole('button', { name: key }));
}

it.each(['zh-CN', 'en-US'])('defaults to Japanese on both routes with browser language %s', async browserLanguage => {
  vi.spyOn(navigator, 'language', 'get').mockReturnValue(browserLanguage);
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue([browserLanguage]);
  localStorage.removeItem(languageKey);
  localStorage.removeItem(guideKey);
  const { open } = setup(null);
  const list = open('#/locate');
  expect(screen.getByRole('dialog', { name: '使い方' })).toBeInTheDocument();
  press('はじめる');
  const keypad = await screen.findByRole('group', { name: '数字キーパッド' });
  expect(within(keypad).getAllByRole('button')).toHaveLength(12);
  list.unmount();

  open(detailHash);
  expect(await screen.findByRole('heading', { name: 'タグが見つかりません' })).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: '数字キーパッド' })).not.toBeInTheDocument();
  expect(localStorage.getItem(languageKey)).toBeNull();
});

it('remembers a language explicitly selected on Locate without changing the global preference', async () => {
  localStorage.removeItem(languageKey);
  const { open } = setup(null);
  const list = open('#/locate');
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'en-US' } });
  expect(screen.getByRole('heading', { name: 'Tag locations' })).toBeInTheDocument();
  list.unmount();

  open(detailHash);
  expect(await screen.findByRole('heading', { name: 'Tag not found' })).toBeInTheDocument();
  press('How to use');
  expect(screen.getByRole('dialog', { name: 'How to use' })).toBeInTheDocument();
  expect(localStorage.getItem('exhibition-audio-language-v2')).toBe('zh-CN');
});

it('opens the guide on the first list visit and remembers dismissal', async () => {
  localStorage.removeItem(guideKey);
  const { open } = setup();
  const first = open('#/locate');
  const dialog = screen.getByRole('dialog', { name: '使用指南' });
  expect(dialog).toHaveAttribute('aria-modal', 'true');
  expect(within(dialog).getAllByRole('listitem')).toHaveLength(4);
  expect(within(dialog).getByRole('button', { name: '开始使用' })).toHaveFocus();
  press('开始使用');
  expect(screen.getByRole('button', { name: '使用指南' })).toHaveFocus();
  expect(localStorage.getItem(guideKey)).toBe('1');
  first.unmount();
  open('#/locate');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await screen.findByRole('group', { name: '数字键盘' });
});

it.each(['#/locate', detailHash])('reopens from %s and closes on Escape', async hash => {
  const { open } = setup(null);
  open(hash);
  const trigger = screen.getByRole('button', { name: '使用指南' });
  fireEvent.click(trigger);
  expect(screen.getByRole('dialog')).toBeInTheDocument();
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(trigger).toHaveFocus();
  if (hash === detailHash) await screen.findByRole('heading', { name: '未找到展签' });
});

it('dismisses safely when guide storage is blocked and does not auto-open again on remount', async () => {
  localStorage.removeItem(guideKey);
  const getItem = Storage.prototype.getItem;
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
    if (key === guideKey) throw new Error('Storage blocked');
    return getItem.call(this, key);
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (key === guideKey) throw new Error('Storage blocked');
    setItem.call(this, key, value);
  });
  const { open } = setup();
  const first = open('#/locate');
  press('开始使用');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  first.unmount();
  open('#/locate');
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  await screen.findByRole('group', { name: '数字键盘' });
});

it('shows only exact trailing-number matches in category order', async () => {
  setup().open('#/locate');
  const candidates = screen.getByRole('region', { name: '匹配展签' });
  expect(within(candidates).queryAllByRole('link')).toHaveLength(0);
  press('4');
  await within(candidates).findByRole('link', { name: 'A004 261017' });
  const links = within(candidates).getAllByRole('link');
  expect(links.map(link => link.querySelector('strong')?.textContent)).toEqual(['A004', 'B004', 'C004', 'D004']);
  expect(links.map(link => link.getAttribute('href'))).toEqual(
    ['a', 'b', 'c', 'd'].map(letter => `#/locate/${letter.repeat(48)}`),
  );
  expect(screen.queryByRole('button', { name: /NFC|QR|碰卡/i })).not.toBeInTheDocument();
  expectReadOnly();
});

const numericLabels = ['001', '004', '014', '040', '1000'];
it.each(numericLabels)('shows a single card without a date prefix for serial %s', async label => {
  const { open, repository } = setup();
  repository.listPublicTags.mockResolvedValue(numericLabels.map(serial => ({
    ...firstCard, id: serial, label: serial,
  })));
  open('#/locate');
  for (const digit of String(Number(label))) press(digit);
  const candidates = within(screen.getByRole('region', { name: '匹配展签' }));
  expect(await candidates.findByRole('link', { name: label })).toBeVisible();
  expect(candidates.getAllByRole('link')).toHaveLength(1);
});

it('accepts leading zeroes, limits input to four digits, and supports pointer and keyboard editing', async () => {
  setup().open('#/locate');
  const display = screen.getByRole('status', { name: '展签尾号' });
  expect(screen.getByRole('button', { name: '清空' })).toBeDisabled();
  press('0');
  fireEvent.keyDown(window, { key: '0' });
  press('4');
  expect(display).toHaveTextContent('004');
  await screen.findByRole('link', { name: 'A004 261017' });
  fireEvent.keyDown(window, { key: '1' });
  press('9');
  expect(display).toHaveTextContent('0041');
  expect(screen.getByRole('button', { name: '9' })).toBeEnabled();
  press('退格');
  expect(display).toHaveTextContent('004');
  fireEvent.keyDown(window, { key: 'Backspace' });
  expect(display).toHaveTextContent('00');
  press('清空');
  expect(display).toHaveTextContent('—');
  fireEvent.keyDown(screen.getByRole('combobox'), { key: '3' });
  fireEvent.keyDown(window, { key: '3', ctrlKey: true });
  expect(display).toHaveTextContent('—');
  fireEvent.keyDown(window, { key: '9' });
  press('9');
  expect(await screen.findByText('没有匹配的展签')).toBeInTheDocument();
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(display).toHaveTextContent('—');
  expect(screen.queryByText('没有匹配的展签')).not.toBeInTheDocument();
});

it('retries loading public tags after an error', async () => {
  const { open, repository } = setup();
  repository.listPublicTags.mockRejectedValueOnce(new Error('Offline'));
  open('#/locate');
  expect(await screen.findByRole('alert')).toHaveTextContent('加载失败');
  press('重试');
  press('4');
  expect(await screen.findByRole('link', { name: 'A004 261017' })).toBeInTheDocument();
  expect(repository.listPublicTags).toHaveBeenCalledTimes(2);
});

it('prefers the registered position and renders the zoomed board and all 73 boards', async () => {
  const { open, repository } = setup({ ...lookup, placement, recommendation });
  open(detailHash);
  expect(await screen.findByRole('heading', { name: '已登记 · B4' })).toBeInTheDocument();
  expect(screen.queryByText(/推荐位置/)).not.toBeInTheDocument();
  expect(repository.locateByToken).toHaveBeenCalledExactlyOnceWith(token);
  expect(screen.getByRole('link', { name: '访客页查看' })).toHaveAttribute('href', `#/t/${token}`);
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
