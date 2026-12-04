// Panel state shared by the screens (kept while the page is open, never saved)
import { PROMPT_LABELS } from './config.js';

export const ui = {
    selSite: 'ao3',
    selMode: 'work',
    view: 'list',          // list | work | settings | wi | editfic
    backView: 'list',      // where the settings' 돌아가기 goes
    openFicId: null,
    openChapter: 0,
    topicText: '',
    apiEdit: null,         // null | { id } ('' = new)
    apiTesting: false,
    wiOpenBooks: new Set(),
    wiFilter: '',
    prKey: Object.keys(PROMPT_LABELS)[0],
    workRedrawTimer: null,
    workRedrawSkipped: false,
    inputTimer: null,
    showOriginal: false,   // 원문 button: show the originals instead of the translations
    renderSeq: 0,          // bumped by every settings / world info render (an older async render stops)
    slopCheck: true,       // look again whether Slop-killer is installed (set when the settings are opened)
    returnFocus: null,     // element that had the focus before the panel opened
    inerted: [],           // page elements made inert while the panel is open
    localCopy: null,       // newer copy of this chat's data kept on this device (after a failed save)
    editing: null,         // part / comment being edited on the work page: { kind, ficId, ci, ref, draft, orig }
    editFic: null,         // listing being edited (작품 정보 고치기 view): { id, back, draft, orig }
    drafts: new Map(),     // chat → { editing, editFic } with changes, kept when another chat was opened
    orphan: null,          // 지운 채팅의 팬픽 데이터: { state: scanning|deleting|done|error, step, items, picked, recent, error }
};
export const listPages = new Map();     // 'site:mode' → page
export const workSecOpen = new Set();
export const workSecClosed = new Set();
export const apiModelCache = new Map();
export const secOpen = new Set(['conn']);

// What a running task keeps of the chat it was started in (macros keep using its names after a chat change)
export const taskState = {
    names: null,           // { char, user }
    chat: null,            // the chat it was started in (see chatKey)
    switches: 0,           // goes up whenever another chat is opened (a task reading its chat's material notices)
};

// Screens register their redraw functions here, so the generation code does not import the screens
export const hooks = {
    renderBar: () => {},
    rerenderView: () => {},
    renderAll: () => {},
};
