// Material sent to the model: prompt items, chat text, macros, memory of other extensions, world info, presets, Slop-killer
import { DEFAULT_PROMPTS, MODULE } from './config.js';
import { chatKey, ctx, getSettings, limitOf, truncate } from './core.js';
import { taskState } from './state.js';
import { getChatStore } from './store.js';

function fillTpl(template, vars = {}) {
    const filled = String(template ?? '').replace(/\{\{(\w+)\}\}/g, (m, k) => (Object.hasOwn(vars, k) ? String(vars[k]) : m));
    return filled.includes('{{') ? substitute(filled) : filled;
}

/** A prompt item: a saved prompt applied in its place, the user's edit, or the default. */
function getPrompt(key) {
    const s = getSettings();
    const id = s.promptUse?.[key];
    const saved = id ? s.promptSaves.find(x => x && x.id === id && x.key === key && typeof x.text === 'string') : null;
    if (saved && saved.text.trim()) return saved.text;
    const custom = s.prompts?.[key];
    return (typeof custom === 'string' && custom.trim()) ? custom : (DEFAULT_PROMPTS[key] ?? '');
}

/** getPrompt with its placeholders (and SillyTavern macros) filled in. */
export function P(key, vars = {}) {
    return fillTpl(getPrompt(key), vars);
}

// ---------------------------------------------------------------------------
// Story text
// ---------------------------------------------------------------------------
function escapeRegex(str) {
    return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

let excludeCache = { key: null, value: null };
function excludeRegexes() {
    const raw = String(getSettings().excludeTags ?? '');
    if (excludeCache.key === raw) return excludeCache.value;
    const tags = raw.split(/[,\n]/).map(t => t.trim()).filter(Boolean).map(escapeRegex);
    const value = tags.length
        ? {
            re: new RegExp(`<(${tags.join('|')})(\\s[^>]*)?>[\\s\\S]*?</\\1\\s*>`, 'gi'),
            selfRe: new RegExp(`<(${tags.join('|')})(\\s[^>]*)?/>`, 'gi'),
            openRe: new RegExp(`<(${tags.join('|')})(\\s[^>]*)?>[\\s\\S]*$`, 'gi'),
        }
        : {};
    excludeCache = { key: raw, value };
    return value;
}

export function stripMarkup(text) {
    return String(text ?? '')
        .replace(/```[\s\S]*?```/g, ' ')
        .replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function cleanStoryText(text) {
    let t = String(text ?? '');
    t = t.replace(/<!--[\s\S]*?-->/g, ' ');
    t = t.replace(/```[\s\S]*?```/g, ' ');
    const { re, selfRe, openRe } = excludeRegexes();
    if (re) {
        for (let i = 0; i < 8; i++) {
            const before = t;
            t = t.replace(re, ' ');
            if (t === before) break;
        }
        t = t.replace(selfRe, ' ');
        t = t.replace(openRe, ' ');
    }
    return stripMarkup(t);
}

function isReadableMessage(m) {
    if (!m || !m.mes) return false;
    if (m.is_system) return false;
    if (m.extra?.isSmallSys) return false;
    if (getSettings().excludeSkipNarrator && m.extra?.type === 'narrator') return false;
    return true;
}

// ---------------------------------------------------------------------------
// Macros: SillyTavern macros, ST-Prompt-Template (EJS) and Tavern Helper's variable macros
// ---------------------------------------------------------------------------
// macros whose value doesn't depend on the open chat (time, dice, formatting, comments)
const CHAT_FREE_MACRO = /^\s*(?:newline|trim|noop|time|date|weekday|isotime|isodate|time_utc[^{}]*|random\b[^{}]*|roll\b[^{}]*|\/\/[^{}]*)\s*$/i;

/** SillyTavern macros. `forScreen`: for showing in the open chat's window, never with a running task's names. */
function substitute(text, forScreen = false) {
    try {
        const c = ctx();
        if (typeof c.substituteParams !== 'function') return text;
        // a task keeps the names of the chat it was started in, also when another chat is opened meanwhile
        const n = forScreen ? null : taskState.names;
        if (!n) return c.substituteParams(text);
        if (taskState.chat && chatKey() !== taskState.chat) {
            // another chat is open: only the names can be filled in for the task's chat. Any other macro (a variable,
            // the card…) would take that other chat's value, so the request stops instead
            const named = text.replace(/\{\{\s*(char|user)\s*\}\}/gi, (m, k) => (k.toLowerCase() === 'char' ? n.char : n.user));
            if (!named.includes('{{')) return named;
            if (named.replace(/\{\{([^{}]*)\}\}/g, (m, k) => (CHAT_FREE_MACRO.test(k) ? '' : m)).includes('{{')) {
                throw Object.assign(new Error('context-away'), { code: 'context-away' });
            }
            return c.substituteParams(named, n.user, n.char);
        }
        return c.substituteParams(text, n.user, n.char);
    } catch (e) {
        if (e?.code === 'context-away') throw e;
        console.warn(`[${MODULE}] macro substitution failed`, e);
        return text;
    }
}

const TH_VAR_TYPES = 'message|chat|character|preset|global';
const TH_GET_RE = new RegExp(`\\{\\{get_(${TH_VAR_TYPES})_variable::(.*?)\\}\\}`, 'gi');
const TH_FORMAT_RE = new RegExp(`^(.*?)\\{\\{format_(${TH_VAR_TYPES})_variable(_quoted)?::(.*?)\\}\\}`, 'gim');

/** Variables Tavern Helper keeps, the way its {{get_…_variable}} macros read them. */
function thVariables(type) {
    const th = globalThis.TavernHelper;
    if (typeof th?.getVariables !== 'function') return null;
    try {
        if (type !== 'message') return th.getVariables({ type });
        const chat = ctx().chat ?? [];
        for (let i = chat.length - 1; i >= 0; i--) {
            const m = chat[i];
            const v = m?.variables?.[m.swipe_id ?? 0];
            if (v && typeof v === 'object') return th.getVariables({ type: 'message', message_id: i });
        }
        return {};
    } catch (e) {
        console.warn(`[${MODULE}] reading Tavern Helper variables failed`, e);
        return null;
    }
}

function unescapeHtml(s) {
    return String(s).replace(/&(amp|lt|gt|quot|#39);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
}

function readPath(obj, path) {
    const parts = unescapeHtml(path).replace(/\[(\w+)\]/g, '.$1').split('.').map(p => p.trim()).filter(Boolean);
    let cur = obj;
    for (const p of parts) {
        if (cur == null || typeof cur !== 'object') return null;
        cur = cur[p];
    }
    return cur === undefined ? null : cur;
}

function withoutDollarKeys(v) {
    if (Array.isArray(v)) return v.map(withoutDollarKeys);
    if (v && typeof v === 'object') {
        const out = {};
        for (const [k, val] of Object.entries(v)) if (!k.startsWith('$')) out[k] = withoutDollarKeys(val);
        return out;
    }
    return v;
}

function toYaml(value, quoted) {
    const yaml = globalThis.SillyTavern?.libs?.yaml;
    try {
        if (yaml?.stringify) {
            return yaml.stringify(value, quoted
                ? { blockQuote: 'literal', defaultKeyType: 'PLAIN', defaultStringType: 'QUOTE_DOUBLE' }
                : { blockQuote: 'literal' }).trimEnd();
        }
    } catch { /* fall back to JSON */ }
    return JSON.stringify(value, null, 2);
}

function applyTavernHelperMacros(text) {
    if (!globalThis.TavernHelper) return text;
    const cache = {};
    const vars = (type) => (cache[type] ??= thVariables(type.toLowerCase()));
    let out = text.replace(TH_FORMAT_RE, (match, prefix, type, quoted, path) => {
        const v = vars(type);
        if (v == null) return match;
        const value = withoutDollarKeys(readPath(v, path));
        const body = typeof value === 'string' ? value : toYaml(value, !!quoted);
        return prefix + body.replaceAll('\n', '\n' + ' '.repeat(prefix.length));
    });
    out = out.replace(TH_GET_RE, (match, type, path) => {
        const v = vars(type);
        if (v == null) return match;
        const value = withoutDollarKeys(readPath(v, path));
        return typeof value === 'string' ? value : JSON.stringify(value);
    });
    return out;
}

/**
 * Runs a preset prompt (or a world info entry) through the same macro layers SillyTavern's own generation uses:
 * SillyTavern macros ({{user}}, {{char}}, {{getvar::…}} …), then ST-Prompt-Template's EJS (<% … %>) when that
 * extension is on, then Tavern Helper's {{get_message_variable::…}} family, then SillyTavern macros once more for
 * whatever the templates printed.
 */
async function runMacros(text) {
    let t = String(text ?? '');
    if (!t.trim()) return '';
    t = substitute(t);
    const ejs = globalThis.EjsTemplate;
    if (t.includes('<%') && typeof ejs?.evalTemplate === 'function') {
        try {
            const env = typeof ejs.prepareContext === 'function' ? await ejs.prepareContext({}) : {};
            t = String(await ejs.evalTemplate(t, env) ?? '');
        } catch (e) {
            console.warn(`[${MODULE}] EJS template failed`, e);
        }
    }
    if (/\{\{(get|format)_/i.test(t)) t = applyTavernHelperMacros(t);
    if (t.includes('{{')) t = substitute(t);
    return t;
}

// ---------------------------------------------------------------------------
// Memory from other extensions (Memoria, Horae, 코끼리를 생각하지마, VectFox, Summarize, Vector Storage…)
// They hand their text to SillyTavern with setExtensionPrompt; this reads the same slots.
// ---------------------------------------------------------------------------
const EXT_MEMORY_LABELS = {
    memoria_ledger: 'Memoria — 장기기억',
    long_memory_main: '코끼리를 생각하지마 — 기억',
    long_memory_anchor: '코끼리를 생각하지마 — 앵커',
    long_memory_recall: '코끼리를 생각하지마 — 회상',
    '3_vectfox': 'VectFox — 채팅 검색',
    '3_vectfox_lorebook': 'VectFox — 로어북',
    '3_vectfox_eventbase': 'VectFox — 이벤트',
    '3_vectfox_summarizer': 'VectFox — 요약',
    '1_memory': '요약 (Summarize)',
    '3_vectors': '벡터 저장소 — 채팅',
    '4_vectors_data_bank': '벡터 저장소 — 데이터 뱅크',
    '2_floating_prompt': "작가 노트 (Author's Note)",
    DEPTH_PROMPT: '캐릭터 노트',
};
const EXT_MEMORY_PATTERN = /memor|summar|vector|vectfox|long_memory|ledger|recall|horae|chroma|rag\b|lore/i;

function extMemoryLabel(key) {
    if (EXT_MEMORY_LABELS[key]) return EXT_MEMORY_LABELS[key];
    for (const [k, v] of Object.entries(EXT_MEMORY_LABELS)) if (key.startsWith(`${k}_`)) return `${v} (${key})`;
    return key;
}

function extMemoryChosen(key) {
    const v = getSettings().extMemoryChoice[key];
    if (typeof v === 'boolean') return v;
    return EXT_MEMORY_PATTERN.test(key) && !/^2_floating_prompt|^DEPTH_PROMPT/.test(key);
}

/** Non-empty injection slots of other extensions right now: [{ key, label, text, on }]. `forScreen`: for the settings list. */
export async function extMemorySlots(forScreen = false) {
    const slots = ctx().extensionPrompts ?? {};
    const out = [];
    for (const [key, p] of Object.entries(slots)) {
        if (key.startsWith(MODULE)) continue;
        if (SLOP_KILLER_NAME.test(key)) continue;   // Slop-killer only reaches the request through its own option
        const raw = typeof p?.value === 'string' ? p.value.trim() : '';
        if (!raw) continue;
        if (typeof p.filter === 'function') {
            try { if (!(await p.filter())) continue; } catch { /* keep it */ }
        }
        const text = cleanStoryText(substitute(raw, forScreen)).trim();
        if (text) out.push({ key, label: extMemoryLabel(key), text, on: extMemoryChosen(key) });
    }
    return out;
}

/** A length setting: a whole number of characters (or messages), 0 = no limit; `def` when it is not a number. */
function sizeSetting(v, def) {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : def;
}

async function buildExtMemoryBlock() {
    const s = getSettings();
    if (!s.extMemory) return '';
    const picked = (await extMemorySlots()).filter(x => x.on);
    if (!picked.length) return '';
    const max = sizeSetting(s.extMemoryMax, 8000);
    if (!max) return picked.map(x => `(${x.label})\n${x.text}`).join('\n\n');
    const per = Math.max(1, Math.floor(max / picked.length));
    return truncate(picked.map(x => `(${x.label})\n${truncate(x.text, per)}`).join('\n\n'), max);
}

// ---------------------------------------------------------------------------
// World info
// ---------------------------------------------------------------------------
export const WI_MODES = {
    off: '사용 안 함',
    auto: '자동 (채팅에서 지금 켜지는 항목)',
    manual: '직접 고른 항목만',
    both: '자동 + 직접 고른 항목',
};

export function getWorldNames() {
    try {
        const names = ctx().getWorldInfoNames?.();
        if (Array.isArray(names)) return names;
    } catch { /* fall through */ }
    const opts = [...document.querySelectorAll('#world_editor_select option, #world_info option')]
        .map(o => o.textContent.trim())
        .filter(t => t && t !== '--- None ---' && t !== '--- Pick to Edit ---');
    return [...new Set(opts)];
}

/** Books linked to the current chat / character / global selection, for labels. */
export function linkedBooks() {
    const c = ctx();
    const out = {};
    const add = (name, tag) => { if (name) (out[name] ??= []).push(tag); };
    add(c.chatMetadata?.world_info, '채팅');
    if (c.characterId !== undefined && c.characterId !== null) {
        add(c.characters?.[c.characterId]?.data?.extensions?.world, '캐릭터');
    } else if (c.groupId) {
        const group = c.groups?.find(g => g.id === c.groupId);
        for (const av of group?.members ?? []) add(c.characters.find(ch => ch.avatar === av)?.data?.extensions?.world, '캐릭터');
    }
    document.querySelectorAll('#world_info option:checked').forEach(o => add(o.textContent.trim(), '전역'));
    for (const k of Object.keys(out)) out[k] = [...new Set(out[k])];
    return out;
}

export function entryLabel(e) {
    const keys = Array.isArray(e.key) ? e.key.filter(Boolean).join(', ') : '';
    return e.comment?.trim() || keys || `#${e.uid}`;
}

export async function loadBookEntries(name) {
    const data = await ctx().loadWorldInfo(name);
    const entries = Object.values(data?.entries ?? {});
    entries.sort((a, b) => (a.displayIndex ?? a.order ?? 0) - (b.displayIndex ?? b.order ?? 0));
    return entries;
}

async function collectPickedWorldInfo() {
    const picks = getChatStore()?.wi?.picks ?? {};
    const out = [];
    for (const [book, uids] of Object.entries(picks)) {
        if (!uids?.length) continue;
        try {
            const entries = await loadBookEntries(book);
            const set = new Set(uids.map(String));
            for (const e of entries) {
                if (!set.has(String(e.uid)) || !e.content?.trim()) continue;
                const text = stripMarkup(await runMacros(e.content));
                if (text) out.push(text);
            }
        } catch (err) {
            console.warn(`[${MODULE}] failed to load world info "${book}"`, err);
        }
    }
    return out;
}

export function wiPickCount() {
    const picks = getChatStore()?.wi?.picks ?? {};
    return Object.values(picks).reduce((a, u) => a + (u?.length ?? 0), 0);
}

// ---------------------------------------------------------------------------
// Story context sent with every request
// ---------------------------------------------------------------------------
export async function buildContextBlock() {
    const c = ctx();
    const s = getSettings();
    const parts = [];
    const charName = c.name2 || 'Character';
    const userName = c.name1 || 'User';

    if (s.includeCard) {
        try {
            const f = c.getCharacterCardFields?.() ?? {};
            if (c.groupId) {
                const group = c.groups?.find(g => g.id === c.groupId);
                const names = (group?.members ?? []).map(av => c.characters.find(ch => ch.avatar === av)?.name).filter(Boolean);
                if (names.length) parts.push(`[Group members]\n${names.join(', ')}`);
            }
            // each field up to its length limit (⚙ 설정 → 길이 제한; 0 = whole)
            const cut = (t, kind) => (limitOf(kind) ? truncate(t, limitOf(kind)) : String(t));
            if (f.description) parts.push(`[Character: ${charName}]\n${cut(f.description, 'cardDesc')}`);
            if (f.personality) parts.push(`[${charName}'s personality]\n${cut(f.personality, 'cardPersonality')}`);
            if (f.scenario) parts.push(`[Scenario]\n${cut(f.scenario, 'cardScenario')}`);
            if (f.persona) parts.push(`[Protagonist / user persona: ${userName}]\n${cut(f.persona, 'cardPersona')}`);
        } catch (e) {
            console.warn(`[${MODULE}] card fields failed`, e);
        }
    }

    const want = sizeSetting(s.contextMessages, 20) || Infinity;   // 0 = every message
    const limit = sizeSetting(s.storyMsgChars, 1500);
    const recent = [];
    const all = c.chat ?? [];
    for (let i = all.length - 1; i >= 0 && recent.length < want; i--) {
        const m = all[i];
        if (!isReadableMessage(m)) continue;
        const text = cleanStoryText(m.mes);
        if (text) recent.push({ name: m.name, text });
    }
    recent.reverse();

    const wiParts = [];
    const wiMode = getChatStore()?.wi?.mode ?? (s.includeWorldInfo ? 'auto' : 'off');
    if ((wiMode === 'auto' || wiMode === 'both') && typeof c.getWorldInfoPrompt === 'function') {
        try {
            const f = c.getCharacterCardFields?.() ?? {};
            const chatForWI = recent.map(m => `${m.name}: ${m.text}`).reverse();
            const wi = await c.getWorldInfoPrompt(chatForWI, c.maxContext || 8192, true, {
                personaDescription: f.persona ?? '',
                characterDescription: f.description ?? '',
                characterPersonality: f.personality ?? '',
                characterDepthPrompt: f.charDepthPrompt ?? '',
                scenario: f.scenario ?? '',
                creatorNotes: f.creatorNotes ?? '',
                trigger: 'quiet',
            });
            // every activated entry, wherever SillyTavern would place it: before/after the card, at a depth,
            // in example dialogue, around the author's note, and in outlets
            const pieces = [
                wi?.worldInfoString ?? '',
                ...(Array.isArray(wi?.worldInfoDepth) ? wi.worldInfoDepth.flatMap(d => (Array.isArray(d?.entries) ? d.entries : [])) : []),
                ...(Array.isArray(wi?.worldInfoExamples) ? wi.worldInfoExamples.map(x => x?.content ?? '') : []),
                ...(Array.isArray(wi?.anBefore) ? wi.anBefore : []),
                ...(Array.isArray(wi?.anAfter) ? wi.anAfter : []),
                ...Object.values(wi?.outletEntries ?? {}).flatMap(v => (Array.isArray(v) ? v : [])),
            ];
            for (const piece of pieces) {
                const text = stripMarkup(await runMacros(String(piece ?? '')));
                if (text && !wiParts.some(x => x.includes(text))) wiParts.push(text);
            }
        } catch (e) {
            console.warn(`[${MODULE}] world info scan failed`, e);
        }
    }
    if (wiMode === 'manual' || wiMode === 'both') {
        for (const t of await collectPickedWorldInfo()) {
            if (!wiParts.some(x => x.includes(t))) wiParts.push(t);
        }
    }
    const wiMax = sizeSetting(s.wiMaxChars, 12000);
    if (wiParts.length) parts.push(`[World information]\n${wiMax ? truncate(wiParts.join('\n\n'), wiMax) : wiParts.join('\n\n')}`);

    try {
        const mem = await buildExtMemoryBlock();
        if (mem) parts.push(`[Long-term memory — summaries and recalled past events of the story (from memory extensions)]\n${mem}`);
    } catch (e) {
        console.warn(`[${MODULE}] memory slots failed`, e);
    }

    const log = recent.map(m => `${m.name}: ${limit ? truncate(m.text, limit) : m.text}`).join('\n\n');
    parts.push(`[Story so far — most recent messages, oldest first]\n${log || '(no messages yet)'}`);
    return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// Preset prompts: the user picks which toggles of a Chat Completion preset go into the request
// ---------------------------------------------------------------------------
const GLOBAL_ORDER_ID = '100001';   // prompt_order entry SillyTavern uses for the global prompt order

export function presetManager() {
    try { return ctx().getPresetManager?.('openai') ?? null; } catch { return null; }
}

export function presetNames() {
    try { return (presetManager()?.getAllPresets?.() ?? []).filter(Boolean); } catch { return []; }
}

export function currentPresetName() {
    try { return presetManager()?.getSelectedPresetName?.() || ''; } catch { return ''; }
}

/** { key, name, current } of the chosen preset, or null when preset prompts are off. */
export function presetChoice() {
    const v = String(getSettings().presetSource ?? 'current');
    if (v.startsWith('name:')) {
        const name = v.slice(5);
        return { key: name, name, current: false };
    }
    const name = currentPresetName();
    return { key: name || '(current)', name, current: true };
}

/** The preset's prompt toggles in the preset's own order: [{ id, name, role, content, enabled, absolute, afterHistory } | { history: true }]. */
export function readPresetBlocks(choice) {
    if (!choice) return null;
    let data;
    try {
        data = choice.current ? ctx().chatCompletionSettings : presetManager()?.getCompletionPresetByName?.(choice.name);
    } catch { data = null; }
    if (!data) return null;
    const prompts = Array.isArray(data.prompts) ? data.prompts.filter(p => p?.identifier) : [];
    const orders = Array.isArray(data.prompt_order) ? data.prompt_order : [];
    const ord = orders.find(o => String(o?.character_id) === GLOBAL_ORDER_ID && Array.isArray(o.order))
        ?? orders.find(o => Array.isArray(o?.order) && o.order.length);
    const order = Array.isArray(ord?.order) ? ord.order : prompts.map(p => ({ identifier: p.identifier, enabled: true }));
    const byId = new Map(prompts.map(p => [p.identifier, p]));
    const list = [];
    let afterHistory = false;
    for (const o of order) {
        if (o?.identifier === 'chatHistory') {
            afterHistory = true;
            list.push({ history: true });
            continue;
        }
        const p = byId.get(o?.identifier);
        if (!p || p.marker) continue;   // markers (character card, world info, …) are filled by this extension itself
        list.push({
            id: p.identifier,
            name: p.name || p.identifier,
            role: ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'system',
            content: String(p.content ?? ''),
            enabled: o.enabled !== false,
            absolute: Number(p.injection_position) === 1,
            depth: Number(p.injection_depth) || 0,
            afterHistory,
        });
    }
    return list;
}

export function presetPicks(key) {
    const arr = getSettings().presetPicks[key];
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
}

/** Picked toggles as messages: before the story request (where the preset has them before the chat history) and after it. */
export async function buildPresetMessages() {
    const out = { before: [], after: [] };
    if (getSettings().promptMode !== 'preset') return out;
    const choice = presetChoice();
    const blocks = readPresetBlocks(choice);
    if (!blocks) return out;
    const picks = presetPicks(choice.key);
    if (!picks.size) return out;
    for (const b of blocks) {
        if (b.history || !picks.has(b.id)) continue;
        const text = (await runMacros(b.content)).trim();
        if (!text) continue;
        (b.afterHistory || b.absolute ? out.after : out.before).push({ role: b.role, content: text });
    }
    return out;
}

// ---------------------------------------------------------------------------
// Slop-killer (AI 반복 킬러). Only when it is installed and the user chose to use it, the banned phrases saved
// there (global + current character) go into the request; the instruction around them is this extension's own.
// Nothing else of Slop-killer is used.
const SLOP_KILLER_NAME = /slop[-_ ]?killer/i;
let slopKillerFound = null;   // null = not checked yet · true / false

/** Is a Slop-killer extension folder installed in SillyTavern? (asked once per page; again when the settings open) */
export async function slopKillerInstalled(refresh = false) {
    if (slopKillerFound !== null && !refresh) return slopKillerFound;
    try {
        const res = await fetch('/api/extensions/discover', { headers: ctx().getRequestHeaders() });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const list = await res.json();
        slopKillerFound = Array.isArray(list) && list.some(x => SLOP_KILLER_NAME.test(String(x?.name ?? '')));
    } catch (e) {
        console.warn(`[${MODULE}] could not list installed extensions`, e);
        slopKillerFound = false;
    }
    return slopKillerFound;
}

/** The banned phrases saved in Slop-killer for the current chat: global list + the current character's list. */
export function slopKillerPhrases() {
    const c = ctx();
    const sk = c.extensionSettings?.slop_killer;
    const charName = c.name2 || '';
    const g = Array.isArray(sk?.global?.banned) ? sk.global.banned : [];
    const ch = charName && Array.isArray(sk?.characters?.[charName]?.banned) ? sk.characters[charName].banned : [];
    const seen = new Set();
    const banned = [];
    for (const p of [...g, ...ch]) {
        const t = String(p ?? '').trim();
        const k = t.toLowerCase();
        if (t && !seen.has(k)) { seen.add(k); banned.push(t); }
    }
    return { banned, globalCount: g.length, charCount: ch.length, charName };
}

/** <banned_phrases> block for a generation request ('' unless Slop-killer is installed and its use is chosen). */
export async function bannedPhrasesBlock() {
    if (!getSettings().useSlopKiller) return '';
    if (!(await slopKillerInstalled())) return '';
    const { banned } = slopKillerPhrases();
    if (!banned.length) return '';
    const list = banned.map(p => JSON.stringify(p)).join(', ');
    return `<banned_phrases>\n${P('banned_phrases', { list })}\n</banned_phrases>`;
}
