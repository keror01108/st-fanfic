// Basics shared by every module: SillyTavern context, escaping, settings, chat id, languages
import { defaultSettings, MODES, MODULE, SITES } from './config.js';

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------
export function ctx() {
    return SillyTavern.getContext();
}

export function esc(str) {
    return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function truncate(text, n) {
    text = String(text ?? '');
    if (text.length <= n) return text;
    return Array.from(text.slice(0, n + 1)).slice(0, n).join('') + '…';
}

export function randomId(len = 10) {
    const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let out = '';
    const buf = crypto.getRandomValues(new Uint8Array(len));
    for (const b of buf) out += abc[b % abc.length];
    return out;
}

export function hashStr(str) {
    let h = 2166136261;
    for (const ch of String(str ?? '')) {
        h ^= ch.codePointAt(0);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}

export const clampInt = (v, lo, hi, def) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : def;
};

let checkedSettings = null;   // the settings object already checked (checked again when SillyTavern swaps it for another)

export function getSettings() {
    const { extensionSettings } = ctx();
    if (!extensionSettings[MODULE]) extensionSettings[MODULE] = structuredClone(defaultSettings);
    const s = extensionSettings[MODULE];
    if (s === checkedSettings) return s;
    for (const key of Object.keys(defaultSettings)) {
        if (!Object.hasOwn(s, key)) s[key] = structuredClone(defaultSettings[key]);
    }
    if (!Array.isArray(s.customApis)) s.customApis = [];
    if (!Array.isArray(s.promptSaves)) s.promptSaves = [];
    for (const k of ['modelOverrides', 'extMemoryChoice', 'presetPicks', 'prompts', 'promptUse', 'workDefaults']) {
        if (!s[k] || typeof s[k] !== 'object' || Array.isArray(s[k])) s[k] = {};
    }
    delete s.slopKiller;   // 0.1.0 setting, replaced by useSlopKiller (off unless chosen)
    if (s.presetSource === 'off') s.presetSource = 'current';   // 0.1.0: whether a preset is used is now 프롬프트 방식
    if (!['ext', 'preset'].includes(s.promptMode)) s.promptMode = 'ext';
    if (s.npcMention !== undefined) {   // 0.2.0 NPC option → 언급 범위
        if (s.npcMention === 'on' && s.mentionScope === 'all') s.mentionScope = 'npc';
        delete s.npcMention;
    }
    if (!['all', 'char', 'npc', 'none'].includes(s.mentionScope)) s.mentionScope = 'all';
    s.workDefaults = { ...defaultSettings.workDefaults, ...s.workDefaults };
    if (!SITES[s.lastSite]) s.lastSite = 'ao3';
    if (!MODES[s.lastMode]) s.lastMode = 'work';
    checkedSettings = s;
    return s;
}

export function saveSettings() {
    ctx().saveSettingsDebounced();
}

export function currentChatId() {
    try { return ctx().getCurrentChatId?.() ?? null; } catch { return null; }
}

export function hasChat() {
    return !!currentChatId();
}

/**
 * Which chat is open (null when none). A chat id is only the chat file's name, and two characters can each have a
 * chat with the same name, so the character (or group) is part of it.
 */
export function chatKey() {
    try {
        const c = ctx();
        const id = c.getCurrentChatId?.();
        if (!id) return null;
        const who = c.groupId ? `g:${c.groupId}` : `c:${c.characters?.[c.characterId]?.avatar ?? ''}`;
        return `${who}|${id}`;
    } catch {
        return null;
    }
}

// ---------------------------------------------------------------------------
// Languages
// ---------------------------------------------------------------------------
export function resolvedLanguage() {
    const s = getSettings();
    if (s.language === 'native') return null;
    if (s.language === 'custom') return s.customLanguage?.trim() || null;
    return s.language || null;
}

export function resolvedTranslation() {
    const s = getSettings();
    if (!s.translateTo) return null;
    if (s.translateTo === 'custom') return s.customTranslate?.trim() || null;
    return s.translateTo;
}


export const $id = (id) => document.getElementById(id);

// ---- requests to SillyTavern's server ---------------------------------------
export function apiHost(url) {
    try { return new URL(url).host; } catch { return String(url ?? ''); }
}

function apiErrorText(json) {
    const e = json?.error;
    if (!e) return '';
    if (typeof e === 'string') return e;
    if (e === true) return typeof json?.message === 'string' ? json.message : '요청 실패 — 주소와 키를 확인해 주세요';
    return e.message || e.error?.message || JSON.stringify(e).slice(0, 200);
}

export async function postBackend(path, body, signal) {
    const res = await fetch(path, { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify(body), signal });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    const err = apiErrorText(json);
    if (!res.ok || err) throw new Error(truncate(err || (text && !json ? text : `HTTP ${res.status}`), 300));
    return json;
}
