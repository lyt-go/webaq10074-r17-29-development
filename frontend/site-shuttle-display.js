import { renderBulletin } from './bulletin.js';
import { meetingPoints } from './shuttle-meeting-store.js';
import { readMeetingDisplay, closeMeetingDisplay } from './shuttle-meeting-display.js';
import {
  ensureScreen, readScreen, prepareMaterial, startDisplay, stopDisplay, resumeDisplay,
  screenStatus, validMeetingMaterial,
} from './shuttle-meeting-screen.js';
import { downloadJSON } from './json-download.js';

const input = document.querySelector('#display-file');
const start = document.querySelector('#display-start');
const resume = document.querySelector('#display-resume');
const stop = document.querySelector('#display-stop');
const downloadEnd = document.querySelector('#display-download-end');
const endRecords = document.querySelector('#display-end-records');
const point = document.querySelector('#display-point');
const article = document.querySelector('#display-notice');
const directions = document.querySelector('#display-directions');
const siteLine = document.querySelector('#display-site');
const status = document.querySelector('#display-status');
const operator = document.querySelector('#display-operator-status');
const screenIdLine = document.querySelector('#display-screen-id');

const screenId = ensureScreen();
screenIdLine.textContent = `本屏编号：${screenId}（换班时凭此编号在本设备接班）。`;

function renderActive(display) {
  point.textContent = meetingPoints[display.point];
  point.hidden = false;
  renderBulletin(article, display.markup);
  directions.replaceChildren(...display.steps.map(step => {
    const item = document.createElement('li');
    item.textContent = step;
    return item;
  }));
  siteLine.textContent = `${display.site} · ${display.version}`;
}

function clearActive() {
  point.hidden = true;
  point.textContent = '';
  article.replaceChildren();
  directions.replaceChildren();
  siteLine.textContent = '';
}

function renderEndOptions(record) {
  const entries = record.history ?? [];
  endRecords.replaceChildren(...entries.map(entry => {
    const label = `${meetingPoints[entry.point]} · 撤下 ${entry.removedAt}`;
    return new Option(label, entry.endId);
  }));
  endRecords.hidden = entries.length === 0;
  downloadEnd.disabled = entries.length === 0;
}

// 全部界面状态都从本屏持久记录重放：重开页面不丢已选材料和撤下确认。
function render() {
  const record = readScreen(screenId);
  status.textContent = screenStatus(record);
  renderEndOptions(record);
  if (record.state === 'displaying' && record.displayed) {
    renderActive(record.displayed);
  } else {
    clearActive();
  }
  stop.disabled = record.state !== 'displaying';
  const hasPrepared = Boolean(record.prepared);
  // 仍在公示时材料只能“已准备、待启用”。撤下后只走接班恢复；空屏准备走开启公示。
  start.disabled = record.state !== 'prepared';
  resume.hidden = !(record.state === 'removed' && hasPrepared);
  resume.disabled = false;
  if (record.prepared) {
    operator.textContent = `已准备 ${record.prepared.site} · ${meetingPoints[record.prepared.point]} 材料。`;
  } else {
    operator.textContent = '';
  }
}

input.addEventListener('change', async () => {
  const file = input.files[0];
  start.disabled = true;
  operator.textContent = '';
  if (!file) return;
  try {
    if (file.size > 512 * 1024) throw new Error('公示屏材料最多 512 KiB。');
    const display = readMeetingDisplay(await file.text());
    if (input.files[0] !== file) return;
    if (!validMeetingMaterial(display)) throw new Error('请选择发车台下载的当班公示屏材料。');
    const record = await prepareMaterial(screenId, display);
    if (input.files[0] !== file) return;
    render();
    operator.textContent = record.state === 'prepared'
      ? `请核对 ${display.site} · ${meetingPoints[display.point]}：材料已准备，撤下当前公示后才可启用。`
      : `请核对 ${display.site} · ${meetingPoints[display.point]}。`;
  } catch (error) {
    if (input.files[0] === file) {
      operator.textContent = error.message;
      render();
    }
  }
});

start.addEventListener('click', async () => {
  try {
    await startDisplay(screenId);
    render();
  } catch (error) {
    operator.textContent = error.message;
  }
});

resume.addEventListener('click', async () => {
  try {
    await resumeDisplay(screenId);
    render();
  } catch (error) {
    operator.textContent = error.message;
  }
});

stop.addEventListener('click', async () => {
  try {
    const { entry } = await stopDisplay(screenId);
    input.value = '';
    render();
    operator.textContent = '此屏公示已撤下，撤下确认已留底，可随时下载或换班后继续办理。';
    endRecords.value = entry.endId;
  } catch (error) {
    operator.textContent = error.message;
  }
});

// 撤下确认由本屏持久保存：关页前没来得及下载，重开后仍可取得真实原次确认。
downloadEnd.addEventListener('click', () => {
  const record = readScreen(screenId);
  const entry = record.history.find(item => item.endId === endRecords.value) ?? record.history.at(-1);
  if (!entry) return;
  const confirmation = closeMeetingDisplay(screenId, entry, entry.removedAt);
  downloadJSON(confirmation, `meeting-display-end-${entry.endId}.json`);
});

window.addEventListener('storage', event => {
  if (event.key === 'release-verify-desk:shuttle-meeting-screens') render();
});
render();
