import { readRecords } from './release-evidence.js';
import { meetingPoints } from './shuttle-meeting-store.js';
import { validScreenId } from './shuttle-meeting-screen.js';

const DISPLAY_TYPE = 'shuttle-meeting-display';
const END_TYPE = 'shuttle-meeting-display-end';
const FORMAT_VERSION = 1;
const END_FORMAT_VERSION = 2;
const LEGACY_END_FORMAT_VERSION = 1;
const RECORD_PREFIX = 'release-verify-desk:shuttle-meeting-display:';
const ID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const BUILD = /^[a-f0-9]{64}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)?$/i;
const validDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value));
const validStation = value => typeof value === 'string' && value.trim() && value.length <= 80;
const validPoint = value => typeof value === 'string' && Object.hasOwn(meetingPoints, value);

function validSteps(steps) {
  return Array.isArray(steps) && steps.length > 0 && steps.length <= 80
    && steps.every(item => typeof item === 'string' && item.trim() && item.length <= 300);
}

export async function downloadMeetingDirections(point) {
  if (!validPoint(point)) throw new Error('请选择正式会合点。');
  const response = await fetch(`${import.meta.env.BASE_URL}shuttle-guides/${point}.json`);
  if (!response.ok) throw new Error('当前会合点的步行指引暂时无法打开。');
  const data = await response.json();
  if (data.point !== point || !validSteps(data.steps)) throw new Error('步行指引与正式会合点不符。');
  return data.steps;
}

export function createMeetingDisplay(shift, meeting, steps) {
  const { site, version, buildId, publishedAt, activatedAt, markup } = shift;
  return { type: DISPLAY_TYPE, formatVersion: FORMAT_VERSION, id: crypto.randomUUID(),
    site, version, buildId, publishedAt, activatedAt, point: meeting.point, announcedAt: meeting.announcedAt, markup, steps };
}

export function readMeetingDisplay(text) {
  const data = JSON.parse(text);
  if (data?.type !== DISPLAY_TYPE || data.formatVersion !== FORMAT_VERSION
      || !ID.test(data.id ?? '') || !VERSION.test(data.version ?? '') || !BUILD.test(data.buildId ?? '')
      || !validStation(data.site) || !validDate(data.publishedAt) || !validDate(data.activatedAt)
      || !validDate(data.announcedAt) || !validPoint(data.point) || typeof data.markup !== 'string' || !validSteps(data.steps)) {
    throw new Error('请选择发车台下载的当班公示屏材料。');
  }
  const { id, site, version, buildId, publishedAt, activatedAt, point, announcedAt, markup, steps } = data;
  return { id, site, version, buildId, publishedAt, activatedAt, point, announcedAt, markup, steps };
}

// 撤下确认第 2 版：带上实际撤屏的原屏编号，发车台据此对两块屏分别登记原次撤下。
export function closeMeetingDisplay(screenId, display, removedAt = new Date().toISOString()) {
  if (!validScreenId(screenId)) throw new Error('请先在原屏完成接班登记。');
  if (!validDate(removedAt) || Date.parse(removedAt) < Date.parse(display.announcedAt)) {
    throw new Error('撤下时间与公示材料不符。');
  }
  return { type: END_TYPE, formatVersion: END_FORMAT_VERSION, id: display.id, screenId,
    site: display.site, point: display.point, announcedAt: display.announcedAt, removedAt };
}

function readLegacyEnd(data) {
  if (data.formatVersion !== LEGACY_END_FORMAT_VERSION || !ID.test(data.id ?? '')
      || !validStation(data.site) || !validPoint(data.point) || !validDate(data.announcedAt)
      || !validDate(data.removedAt) || Date.parse(data.removedAt) < Date.parse(data.announcedAt)) {
    throw new Error('请选择公示屏下载的撤下确认。');
  }
  return { id: data.id, screenId: undefined, site: data.site, point: data.point,
    announcedAt: data.announcedAt, removedAt: data.removedAt };
}

export function readMeetingDisplayEnd(text) {
  const data = JSON.parse(text);
  if (data?.type !== END_TYPE) throw new Error('请选择公示屏下载的撤下确认。');
  if (data.formatVersion === LEGACY_END_FORMAT_VERSION) return readLegacyEnd(data);
  if (data.formatVersion !== END_FORMAT_VERSION || !ID.test(data.id ?? '') || !validScreenId(data.screenId)
      || !validStation(data.site) || !validPoint(data.point) || !validDate(data.announcedAt)
      || !validDate(data.removedAt) || Date.parse(data.removedAt) < Date.parse(data.announcedAt)) {
    throw new Error('请选择公示屏下载的撤下确认。');
  }
  const { id, screenId, site, point, announcedAt, removedAt } = data;
  return { id, screenId, site, point, announcedAt, removedAt };
}

export function saveMeetingDisplay({ id, site, point, announcedAt }) {
  localStorage.setItem(RECORD_PREFIX + id, JSON.stringify({ id, site, point, announcedAt }));
}

function ledgerKey(confirmation) {
  return RECORD_PREFIX + confirmation.id + (confirmation.screenId ? `:screen:${confirmation.screenId}` : '');
}

// 发车台只登记本站曾出具的相应公示材料；每块屏各记各的原次撤下，
// 重复交回同一块屏的材料沿用第一次登记的撤下时间。
export function registerMeetingDisplayEnd(site, confirmation) {
  const issued = readRecords(RECORD_PREFIX + confirmation.id);
  if (issued.site !== site || confirmation.site !== site
      || !['id', 'point', 'announcedAt'].every(field => issued[field] === confirmation[field])) {
    throw new Error('这份撤下确认未对应本站发出的公示材料。');
  }
  const key = ledgerKey(confirmation);
  const found = readRecords(key);
  if (found.removedAt) return found;
  const closed = { id: confirmation.id, screenId: confirmation.screenId, site,
    point: confirmation.point, announcedAt: confirmation.announcedAt,
    removedAt: confirmation.removedAt, registeredAt: new Date().toISOString() };
  localStorage.setItem(key, JSON.stringify(closed));
  return closed;
}
