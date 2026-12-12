import { readRecords } from './release-evidence.js';
import { meetingPoints } from './shuttle-meeting-store.js';

const SCREEN_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MATERIAL_ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const BUILD = /^[a-f0-9]{64}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)?$/i;
const ISO_DATE = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const SCREEN_RECORDS = 'release-verify-desk:shuttle-meeting-screens';

export function validScreenId(value) {
  return typeof value === 'string' && SCREEN_ID.test(value);
}

function validSteps(steps) {
  return Array.isArray(steps) && steps.length > 0 && steps.length <= 80
    && steps.every(item => typeof item === 'string' && item.trim() && item.length <= 300);
}

// 一份完整公示屏材料：正文与步行步骤都在材料里，本屏后续办理不再联网取正文。
export function validMeetingMaterial(data) {
  return Boolean(data) && typeof data === 'object'
    && MATERIAL_ID.test(data.id ?? '') && VERSION.test(data.version ?? '')
    && BUILD.test(data.buildId ?? '')
    && typeof data.site === 'string' && data.site.trim() && data.site.length <= 80
    && ISO_DATE(data.publishedAt) && ISO_DATE(data.activatedAt) && ISO_DATE(data.announcedAt)
    && Object.hasOwn(meetingPoints, data.point)
    && typeof data.markup === 'string' && data.markup.length > 0
    && validSteps(data.steps);
}

function readScreens() {
  return readRecords(SCREEN_RECORDS);
}

function writeScreens(records) {
  localStorage.setItem(SCREEN_RECORDS, JSON.stringify(records));
}

// 屏幕编号在本设备首次开屏时生成并持久保存；接班终端只凭这个编号找回原屏进度。
export function ensureScreen() {
  const records = readScreens();
  let screenId = localStorage.getItem('release-verify-desk:shuttle-meeting-screen-id');
  if (!validScreenId(screenId)) {
    screenId = crypto.randomUUID();
    localStorage.setItem('release-verify-desk:shuttle-meeting-screen-id', screenId);
  }
  if (!records[screenId]) {
    records[screenId] = { screenId, createdAt: new Date().toISOString(), state: 'empty',
      displayed: null, prepared: null, history: [] };
    writeScreens(records);
  }
  return screenId;
}

export function readScreen(screenId) {
  if (!validScreenId(screenId)) throw new Error('请提供本屏编号。');
  const record = readScreens()[screenId];
  if (!record) throw new Error('这台设备上找不到该原屏的办理记录。');
  return record;
}

function updateScreen(screenId, mutate) {
  const update = () => {
    const records = readScreens();
    const record = records[screenId];
    if (!record) throw new Error('这台设备上找不到该原屏的办理记录。');
    mutate(record);
    writeScreens(records);
    return record;
  };
  return navigator.locks ? navigator.locks.request(SCREEN_RECORDS, update) : update();
}

// 选入材料：仅完成核对与准备，不会替掉正在公示的内容。
export function prepareMaterial(screenId, material) {
  if (!validMeetingMaterial(material)) throw new Error('请选择发车台下载的当班公示屏材料。');
  return updateScreen(screenId, record => {
    if (record.displayed?.id === material.id && record.state === 'displaying') {
      record.prepared = null;
      return;
    }
    record.prepared = { ...material, preparedAt: new Date().toISOString() };
    if (record.state === 'empty' || record.state === 'removed') record.state = 'prepared';
  });
}

// 实际开屏：只有尚未公示（待准备空屏或已撤下后重新选入）的屏幕可开启已选入的材料。
export function startDisplay(screenId) {
  return updateScreen(screenId, record => {
    if (record.state === 'displaying') throw new Error('此屏正在公示，请先撤下当前内容。');
    const material = record.prepared;
    if (!material) throw new Error('本屏尚未选入可用的公示屏材料。');
    record.displayed = { ...material, startedAt: new Date().toISOString() };
    record.prepared = null;
    record.state = 'displaying';
  });
}

// 撤下：生成真实撤下确认并留底，已选入的接班材料保留，撤下后可继续办理。
export async function stopDisplay(screenId, confirmId = crypto.randomUUID()) {
  let removed;
  const record = await updateScreen(screenId, current => {
    if (current.state !== 'displaying' || !current.displayed) throw new Error('此屏当前没有正在公示的内容。');
    const removedAt = new Date().toISOString();
    const entry = { ...current.displayed, removedAt, endId: confirmId };
    current.history.push(entry);
    current.displayed = null;
    current.state = current.prepared ? 'removed' : 'empty';
    removed = entry;
  });
  return { record, entry: removed };
}

// 接班恢复：北门确已撤下且西侧完整材料已选入时，在原屏实际开屏。
export function resumeDisplay(screenId) {
  return updateScreen(screenId, record => {
    if (!record.prepared) throw new Error('接班材料尚未准备，本屏暂不能启用。');
    if (record.state === 'displaying') throw new Error('此屏正在公示，不能重复开启。');
    if (record.state !== 'removed' && record.state !== 'prepared') {
      throw new Error('本屏尚未撤下当前公示，接班材料暂不能启用。');
    }
    record.displayed = { ...record.prepared, startedAt: new Date().toISOString() };
    record.prepared = null;
    record.state = 'displaying';
  });
}

export function screenStatus(record) {
  switch (record.state) {
    case 'displaying':
      return '本站接驳会合点正在公示。';
    case 'removed':
      return '此屏公示已撤下，已选入接班材料，可继续办理开屏。';
    case 'prepared':
      return '接班材料已准备，本屏尚不能启用：请先撤下当前公示。';
    default:
      return '待准备：请选入本站当班公示屏材料。';
  }
}
