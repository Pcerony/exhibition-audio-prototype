export const locateMessages = {
  'ja-JP': {
    title: 'タグの位置',
    back: 'タグ一覧', visitor: '来場者ページ',
    numberInput: 'タグ番号', matches: '候補のタグ', keypad: '数字キーパッド',
    clear: 'クリア', backspace: '1文字消す', noResults: '該当するタグはありません',
    loading: '読み込み中', missing: 'タグが見つかりません', error: '読み込めませんでした', retry: '再試行',
    bound: '録音済み', unbound: '未録音', disabled: '無効', listen: '試聴', audioError: '再生できませんでした',
    registered: '登録済み', recommended: '推奨位置', needs_review: '境界付近・要確認', outside_map: '地図範囲外',
    unplaced: '位置未登録', zoom: 'パーツ拡大', overview: '全体図（73パーツ）', memory: '思い出の場所',
  },
  'zh-CN': {
    title: '展签位置',
    back: '展签列表', visitor: '访客页查看',
    numberInput: '展签尾号', matches: '匹配展签', keypad: '数字键盘',
    clear: '清空', backspace: '退格', noResults: '没有匹配的展签',
    loading: '加载中', missing: '未找到展签', error: '加载失败', retry: '重试',
    bound: '已录音', unbound: '未录音', disabled: '已停用', listen: '试听', audioError: '无法播放',
    registered: '已登记', recommended: '推荐位置', needs_review: '边界附近·需核对', outside_map: '地图范围外',
    unplaced: '未登记位置', zoom: '单板放大', overview: '73 块总览', memory: '回忆地点',
  },
  'en-US': {
    title: 'Tag locations',
    back: 'Tag list', visitor: 'Visitor page',
    numberInput: 'Tag number', matches: 'Matching tags', keypad: 'Numeric keypad',
    clear: 'Clear', backspace: 'Backspace', noResults: 'No matching tags',
    loading: 'Loading', missing: 'Tag not found', error: 'Unable to load', retry: 'Retry',
    bound: 'Recorded', unbound: 'Unrecorded', disabled: 'Disabled', listen: 'Listen', audioError: 'Unable to play audio',
    registered: 'Registered', recommended: 'Recommended', needs_review: 'Near boundary · Check position', outside_map: 'Outside map',
    unplaced: 'No registered position', zoom: 'Board close-up', overview: '73-board overview', memory: 'Memory location',
  },
};
export type LocateMessages = typeof locateMessages['ja-JP'];
