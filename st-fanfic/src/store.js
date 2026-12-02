// Data of the panel: where it is kept, loading and saving it, and the shape of works, chapters and comments

// ---------------------------------------------------------------------------
// Where the data lives
// ---------------------------------------------------------------------------
// SillyTavern writes the whole chat file again after every message, so the fanfic data is kept out of it. The chat's
// metadata only holds a small pointer { store, owner }. The data is in SillyTavern's user files on the server
// (data/<user>/user/files): the lists, world info picks and fandom name in stff-<store>.json; each work's setup, canon
// brief and outline in stff-<store>-<work id>.json and every chapter (its text and comments) in
// stff-<store>-<work id>-<n>.json, read only when that work is opened. Nothing is read until the panel is used in a
// chat, and a save only writes the files that changed — writing a part rewrites one chapter, not the whole work.
// A branch of a chat starts with its own copy of the data (made the first time the panel is used in it).
import { MODULE, SITES } from './config.js';
import { clampInt, ctx, currentChatId, getSettings, hasChat, postBackend, randomId, resolvedTranslation } from './core.js';
import { hooks } from './state.js';

const FILE_PREFIX = 'stff-';
const LIST_FORMAT = 'st-fanfic-store';
const WORK_FORMAT = 'st-fanfic-work-data';
const CHAPTER_FORMAT = 'st-fanfic-chapter';
const COPY_PREFIX = 'st_fanfic_copy:';
const SAVE_DELAY = 800;

const listFileName = (storeId) => `${FILE_PREFIX}${storeId}.json`;
const workFileName = (storeId, ficId) => `${FILE_PREFIX}${storeId}-${ficId}.json`;
const chapterFileName = (head, i) => head.replace(/\.json$/, `-${i}.json`);
const ownedFile = (c, name) => !!c.storeId && String(name ?? '').startsWith(`${FILE_PREFIX}${c.storeId}-`);
const byteLength = (text) => new TextEncoder().encode(text).length;

function newCache(chatId) {
    return {
        chatId,
        storeId: null,
        store: null,          // { lists, wi, fandom, rev } once loaded
        loading: null,        // promise while the list file is read
        error: '',            // why loading failed (shown with a retry button)
        inline: false,        // data still inside the chat file (0.3.0 and older): moved out on the next save
        savedList: '',        // the list as last written (unchanged lists are not written again)
        savedWorks: new Map(),// 'work id' (head) / 'work id#n' (chapter n) → file text as last written
        workLoads: new Map(), // work id → promise while its file is read
        deletes: new Set(),   // files of deleted works, removed after the next save
        saving: null,
        failedAt: 0,          // time of the last failed save (0 = saved)
    };
}
let cache = newCache(null);
let saveTimer = null;

function emptyStore() {
    return { lists: {}, wi: { mode: getSettings().includeWorldInfo === false ? 'off' : 'auto', picks: {} }, fandom: '', rev: 0 };
}

function normalizeStore(o) {
    const st = o && typeof o === 'object' ? o : {};
    const lists = {};
    for (const [k, v] of Object.entries(st.lists && typeof st.lists === 'object' ? st.lists : {})) {
        if (Array.isArray(v)) lists[k] = v.filter(f => f && typeof f === 'object' && f.id);
    }
    const wi = st.wi && typeof st.wi === 'object' ? st.wi : {};
    return {
        lists,
        wi: {
            mode: typeof wi.mode === 'string' ? wi.mode : (getSettings().includeWorldInfo === false ? 'off' : 'auto'),
            picks: wi.picks && typeof wi.picks === 'object' && !Array.isArray(wi.picks) ? wi.picks : {},
        },
        fandom: typeof st.fandom === 'string' ? st.fandom : '',
        rev: Number(st.rev) || 0,
    };
}

/** This chat's data (lists, world info picks, fandom name), or null while it is not loaded (see ensureStore). */
export function getChatStore() {
    if (!hasChat() || cache.chatId !== currentChatId() || !cache.store) return null;
    return cache.store;
}

/** 'none' (no chat) · 'loading' · 'ready' · 'error' */
export function storeState() {
    if (!hasChat()) return 'none';
    if (cache.chatId !== currentChatId()) return 'loading';
    if (cache.store) return 'ready';
    return cache.error ? 'error' : 'loading';
}

export function storeError() {
    return cache.chatId === currentChatId() ? cache.error : '';
}

/** Loads this chat's data (once per chat); resolves with it (null when there is no chat). */
export async function ensureStore() {
    const chatId = currentChatId();
    if (!chatId) return null;
    if (cache.chatId === chatId) {
        if (cache.store) return cache.store;
        if (cache.loading) return cache.loading;
    } else {
        cache = newCache(chatId);   // a save still waiting for the earlier chat keeps its own reference and runs anyway
    }
    const c = cache;
    c.error = '';
    c.loading = loadStore(c).catch((e) => {
        c.error = String(e?.message ?? e);
        throw e;
    }).finally(() => { c.loading = null; });
    return c.loading;
}

// ---- files on the server --------------------------------------------------------
function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

/** A file of ours as JSON; null when it does not exist. Throws when the server can't be reached. */
async function readJsonFile(name) {
    const res = await fetch(`/user/files/${encodeURIComponent(name)}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`팬픽 데이터 파일을 읽지 못했어요 (HTTP ${res.status}).`);
    const text = await res.text();
    try { return JSON.parse(text); } catch { throw new Error(`팬픽 데이터 파일(${name})이 깨져서 읽지 못했어요.`); }
}

async function writeFile(name, text) {
    await postBackend('/api/files/upload', { name, data: toBase64(text) });
}

async function deleteFile(name) {
    try { await postBackend('/api/files/delete', { path: `user/files/${name}` }); } catch { /* already gone */ }
}

// ---- loading ------------------------------------------------------------------------
async function loadStore(c) {
    const meta = ctx().chatMetadata?.[MODULE];
    let store;
    let owner = '';
    if (meta && typeof meta === 'object' && !meta.store && (meta.lists || meta.wi || meta.fandom)) {
        // kept inside the chat file by 0.3.0 and older: moved into files right away
        store = normalizeStore(meta);
        c.inline = true;
    } else if (meta?.store) {
        c.storeId = String(meta.store).replace(/[^\w-]/g, '');
        const file = await readJsonFile(listFileName(c.storeId));
        if (file === null) {
            store = emptyStore();
            toastr.warning('이 채팅의 팬픽 데이터 파일을 서버에서 찾지 못했어요. 비어 있는 목록으로 시작해요.', '팬픽 피드', { timeOut: 8000 });
        } else {
            store = normalizeStore(file);
            c.savedList = listCore(store);
        }
        owner = String(meta.owner ?? '');
    } else {
        store = emptyStore();
    }
    if (cache !== c) return null;
    c.store = store;
    if (c.inline) {
        if (await runSave(c)) console.info(`[${MODULE}] moved this chat's fanfic data out of the chat file`);
    } else if (owner && owner !== c.chatId) {
        await adoptOrCopy(c, owner);
    }
    return store;
}

/** Is there still a chat with this id (of the open character or group)? */
async function chatExists(chatId) {
    const x = ctx();
    if (x.groupId) return !!x.groups?.find(g => g.id === x.groupId)?.chats?.includes(chatId);
    const ch = x.characters?.[x.characterId];
    if (!ch?.avatar) return true;
    const list = await postBackend('/api/characters/chats', { avatar_url: ch.avatar, simple: true });
    if (!Array.isArray(list)) return true;
    return list.some(v => String(v?.file_name ?? '').replace(/\.jsonl$/, '') === chatId);
}

/**
 * The pointer names another chat. When that chat still exists this one is a branch of it and gets its own copy
 * (so changes here don't show up there); when it is gone the chat was renamed and simply takes the files over.
 */
async function adoptOrCopy(c, owner) {
    let branch = true;
    try { branch = await chatExists(owner); } catch { /* unsure: a copy loses nothing */ }
    if (cache !== c) return;
    if (branch) {
        for (const f of Object.values(c.store.lists).flat()) {
            if (!f.workFile) continue;
            try { await loadWork(f, c); } catch (e) { console.warn(`[${MODULE}] copying "${f.title}" for the branch failed`, e); }
            f.workFile = '';
        }
        c.storeId = null;
        c.savedList = '';
        c.savedWorks.clear();
    }
    await runSave(c, true);
}

/** Runs `fn` over `items`, a few at a time. */
async function inBatches(items, size, fn) {
    for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(fn));
}

/** Reads a work's setup, chapters and comments when it is opened. */
export async function loadWork(f, c = cache) {
    if (!f || f.work || !f.workFile) return f?.work ?? null;
    if (c.workLoads.has(f.id)) return c.workLoads.get(f.id);
    const p = (async () => {
        const head = await readJsonFile(f.workFile);
        if (f.work) return f.work;
        if (head === null || !head.work || typeof head.work !== 'object') {
            toastr.warning(`"${f.title}"의 본문 파일을 서버에서 찾지 못했어요. 빈 상태로 시작해요.`);
            f.workFile = '';
            return null;
        }
        const names = Array.isArray(head.work.chapterFiles) ? head.work.chapterFiles.map(x => String(x ?? '')) : [];
        const chapters = names.map(() => null);
        let missing = 0;
        await inBatches(names.map((name, i) => [name, i]).filter(([name]) => name), 6, async ([name, i]) => {
            const file = await readJsonFile(name);
            if (file?.chapter && typeof file.chapter === 'object') chapters[i] = file.chapter;
            else missing++;
        });
        if (f.work) return f.work;
        const w = cleanWork({ ...head.work, chapters: chapters.map(ch => ch ?? { parts: [], done: false, comments: [] }) });
        if (!w) { f.workFile = ''; return null; }
        if (missing) toastr.warning(`"${f.title}"의 화 ${missing}개 파일을 서버에서 찾지 못해서 그 화는 비어 있어요.`);
        f.work = w;
        rememberSaved(c, f);
        return w;
    })().finally(() => c.workLoads.delete(f.id));
    c.workLoads.set(f.id, p);
    return p;
}

// ---- saving -------------------------------------------------------------------------
const chapterHasData = (ch) => !!(ch && (ch.parts?.length || ch.comments?.length || ch.done));

/** Files of a work: its head (setup, canon brief, outline, names of the chapter files) and one per chapter. */
function workFiles(f, head) {
    const w = f.work;
    const out = [];
    const chapterFiles = w.chapters.map((ch, i) => (chapterHasData(ch) ? chapterFileName(head, i) : ''));
    w.chapters.forEach((ch, i) => {
        if (!chapterFiles[i]) return;
        out.push({ key: `${f.id}#${i}`, name: chapterFiles[i], text: JSON.stringify({ format: CHAPTER_FORMAT, ficId: f.id, index: i, chapter: ch }) });
    });
    const rest = { ...w };
    delete rest.chapters;
    delete rest.rev;
    out.push({ key: f.id, name: head, text: JSON.stringify({ format: WORK_FORMAT, version: 2, ficId: f.id, work: { ...rest, chapterFiles } }) });
    return out;
}

/** After reading a work: what its files hold now, so an unchanged work is not written again. */
function rememberSaved(c, f) {
    for (const x of workFiles(f, f.workFile)) c.savedWorks.set(x.key, x.text);
}

/** Bytes of a work as saved (all its files). */
function workBytes(f) {
    return workFiles(f, f.workFile || 'x.json').reduce((a, x) => a + byteLength(x.text), 0);
}

const writtenCount = (w) => (w?.chapters ?? []).filter(ch => ch?.parts?.length).length;

/**
 * The list as written: works without their chapters (those are in their own files). For telling whether the list
 * changed, the works' file sizes are left out (they are refreshed whenever the list is written for another reason).
 */
function listCore(st, { sizes = false } = {}) {
    const lists = {};
    for (const [k, list] of Object.entries(st.lists)) {
        lists[k] = list.map((f) => {
            const rest = { ...f };
            delete rest.work;
            if (!sizes) delete rest.workSize;
            return rest;
        });
    }
    return JSON.stringify({ wi: st.wi, fandom: st.fandom, lists });
}

/** Writes what changed: the works opened and changed, then the list. Returns false when something failed. */
async function saveStore(c, pointerToo = false) {
    const st = c.store;
    if (!st) return true;
    if (!c.storeId) c.storeId = randomId(12);
    let ok = true;
    for (const f of Object.values(st.lists).flat()) {
        if (!f.work) continue;
        const head = workFileName(c.storeId, f.id);
        const moved = f.workFile !== head;
        const files = workFiles(f, head);
        f.written = writtenCount(f.work);
        let workOk = true;
        // chapters first, the head (which names them) last
        for (const x of files) {
            if (!moved && c.savedWorks.get(x.key) === x.text) continue;
            try {
                await writeFile(x.name, x.text);
                c.savedWorks.set(x.key, x.text);
            } catch (e) {
                console.warn(`[${MODULE}] saving "${f.title}" failed`, e);
                ok = false;
                workOk = false;
                c.savedWorks.delete(x.key);
                break;
            }
        }
        if (!workOk) continue;
        // chapters that became empty (text and comments deleted): their files go
        for (const key of [...c.savedWorks.keys()]) {
            const m = key.startsWith(`${f.id}#`) ? Number(key.slice(f.id.length + 1)) : -1;
            if (m >= 0 && !files.some(x => x.key === key)) {
                c.savedWorks.delete(key);
                c.deletes.add(chapterFileName(head, m));
            }
        }
        f.workFile = head;
        f.chapterSlots = f.work.chapters.length;
        f.workSize = workBytes(f);
    }
    const core = listCore(st);
    let listSaved = core === c.savedList;
    if (!listSaved) {
        const file = JSON.stringify({ format: LIST_FORMAT, version: 1, storeId: c.storeId, chatId: c.chatId, rev: st.rev, savedAt: Date.now(), ...JSON.parse(listCore(st, { sizes: true })) });
        try {
            await writeFile(listFileName(c.storeId), file);
            c.savedList = core;
            listSaved = true;
        } catch (e) {
            console.warn(`[${MODULE}] saving the list failed`, e);
            ok = false;
        }
    }
    // the chat file gets the pointer (first save, a branch's copy, data moved out of the chat file)
    const meta = ctx().chatMetadata?.[MODULE];
    if (listSaved && (pointerToo || c.inline || meta?.store !== c.storeId || meta?.owner !== c.chatId)) {
        if (currentChatId() === c.chatId && ctx().chatMetadata) {
            ctx().chatMetadata[MODULE] = { store: c.storeId, owner: c.chatId };
            await ctx().saveMetadata();
            c.inline = false;
        } else {
            ok = false;
        }
    }
    if (ok && c.deletes.size) {
        for (const name of [...c.deletes]) { await deleteFile(name); c.deletes.delete(name); }
    }
    return ok;
}

async function runSave(c, pointerToo = false) {
    while (c.saving) await c.saving;
    c.saving = (async () => {
        let ok;
        try { ok = await saveStore(c, pointerToo); } catch (e) { console.warn(`[${MODULE}] saving failed`, e); ok = false; }
        if (ok) {
            const was = c.failedAt;
            c.failedAt = 0;
            dropLocalCopy(c.chatId);
            if (was) hooks.renderBar();
        } else {
            c.failedAt = Date.now();
            keepLocalCopy(c);
            hooks.renderBar();
        }
        return ok;
    })();
    try { return await c.saving; } finally { c.saving = null; }
}

/** Did the last save of this chat's data fail (and nothing has been saved since)? */
export function saveFailed() {
    return cache.chatId === currentChatId() && !!cache.failedAt;
}

/** Saves a moment later (changes made meanwhile go into the same save). */
export function saveChatStoreSoon() {
    const c = cache;
    if (!c.store) return;
    c.store.rev++;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; runSave(c); }, SAVE_DELAY);
}

/** Saves now. Returns false when the save failed. */
export async function saveChatStoreNow() {
    const c = cache;
    if (!c.store) return true;
    c.store.rev++;
    clearTimeout(saveTimer);
    saveTimer = null;
    return runSave(c);
}

export function warnNotSaved() {
    toastr.error('만든 내용이 화면에는 있지만 서버에 저장되지 않았어요. 이 기기에 임시로 남겨 뒀으니, 서버 연결을 확인한 뒤 위의 "저장 안 됨 · 다시 저장"을 눌러 주세요.', '저장하지 못했어요', { timeOut: 12000 });
}

/** Every file a work may have on the server (its head and the chapter slots it had when last saved). */
function workFileNames(f) {
    if (!f.workFile) return [];
    const n = Math.max(Number(f.chapterSlots) || 0, f.work?.chapters?.length ?? 0);
    return [f.workFile, ...Array.from({ length: n }, (_, i) => chapterFileName(f.workFile, i))];
}

/** Takes works out of a list; their files are removed with the next save. Returns the removed works. */
export function removeFics(site, pred) {
    const st = getChatStore();
    if (!st) return [];
    const list = st.lists[site] ?? [];
    const gone = list.filter(pred);
    st.lists[site] = list.filter(f => !pred(f));
    for (const f of gone) {
        for (const name of workFileNames(f)) if (ownedFile(cache, name)) cache.deletes.add(name);
        for (const key of [...cache.savedWorks.keys()]) if (key === f.id || key.startsWith(`${f.id}#`)) cache.savedWorks.delete(key);
    }
    return gone;
}

/** Removes every file of this chat's data and the pointer in the chat file. */
export async function deleteAllData() {
    const c = cache;
    const st = getChatStore();
    if (!st) return false;
    if (c.storeId) {
        for (const f of Object.values(st.lists).flat()) {
            for (const name of workFileNames(f)) if (ownedFile(c, name)) await deleteFile(name);
        }
        for (const name of c.deletes) await deleteFile(name);
        await deleteFile(listFileName(c.storeId));
    }
    if (currentChatId() === c.chatId && ctx().chatMetadata) {
        delete ctx().chatMetadata[MODULE];
        await ctx().saveMetadata();
    }
    dropLocalCopy(c.chatId);
    cache = newCache(c.chatId);
    cache.store = emptyStore();
    return true;
}

/** Bytes of this chat's data on the server: the list file and the works' files. */
export function storeSizes() {
    const st = getChatStore();
    if (!st) return null;
    let works = 0;
    let count = 0;
    for (const f of Object.values(st.lists).flat()) {
        count++;
        works += f.work ? workBytes(f) : (Number(f.workSize) || 0);
    }
    return { count, list: byteLength(listCore(st, { sizes: true })), works, chatFile: byteLength(JSON.stringify(ctx().chatMetadata?.[MODULE] ?? {})) };
}

export function workSize(f) {
    return f.work ? workBytes(f) : (Number(f.workSize) || 0);
}

/** Number of chapters with text (also known for works whose file is not read yet). */
export function writtenChapters(f) {
    return f.work ? writtenCount(f.work) : (Number(f.written) || 0);
}

// ---- copy on this device (after a failed save) ---------------------------------------------
function forage() {
    return SillyTavern?.libs?.localforage ?? null;
}

async function keepLocalCopy(c) {
    const lf = forage();
    if (!lf || !c?.store || !c.chatId) return;
    try {
        await lf.setItem(COPY_PREFIX + c.chatId, { at: Date.now(), rev: Number(c.store.rev) || 0, data: structuredClone(c.store) });
    } catch (e) {
        console.warn(`[${MODULE}] keeping a copy on this device failed`, e);
    }
}

async function dropLocalCopy(chatId) {
    try { await forage()?.removeItem(COPY_PREFIX + chatId); } catch { /* nothing to drop */ }
}

/** A copy kept on this device that is newer than what the server has (after a failed save), or null. */
export async function newerLocalCopy() {
    const lf = forage();
    const chatId = currentChatId();
    const st = getChatStore();
    if (!lf || !chatId || !st) return null;
    let copy = null;
    try { copy = await lf.getItem(COPY_PREFIX + chatId); } catch { return null; }
    if (!copy?.data || typeof copy.data !== 'object') return null;
    if ((Number(copy.rev) || 0) <= (Number(st.rev) || 0)) {
        if (!saveFailed()) dropLocalCopy(chatId);
        return null;
    }
    return { chatId, at: Number(copy.at) || 0, rev: Number(copy.rev) || 0, data: copy.data };
}

/** Puts a copy from this device back and saves it. */
export async function restoreLocalCopy(copy) {
    const c = cache;
    if (!copy || copy.chatId !== currentChatId() || c.chatId !== copy.chatId || !c.store) return false;
    const st = normalizeStore(copy.data);
    for (const f of Object.values(st.lists).flat()) {
        if (f.work) f.work = cleanWork(f.work) ?? undefined;
    }
    st.rev = copy.rev;
    c.store = st;
    c.savedList = '';
    c.savedWorks.clear();
    const ok = await saveChatStoreNow();
    if (ok) dropLocalCopy(copy.chatId);
    return ok;
}

export async function discardLocalCopy(copy) {
    if (copy?.chatId) await dropLocalCopy(copy.chatId);
}

export function fmtBytes(n) {
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
    return `${(n / 1024 / 1024).toFixed(2)}MB`;
}

// ---------------------------------------------------------------------------
// Fic records
// ---------------------------------------------------------------------------
const RATINGS = ['G', 'T', 'M', 'E', 'NR'];
const WARNINGS = ['none', 'unwarned', 'violence', 'death'];
const CATEGORIES = ['F/F', 'F/M', 'Gen', 'M/M', 'Multi', 'Other'];
export const STATUSES = ['complete', 'ongoing', 'abandoned'];

const strList = (v, max = 30, len = 200) => (Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? v.split(/[,，、]/) : []))
    .map(x => String(x ?? '').replace(/^#+/, '').trim().slice(0, len))
    .filter(Boolean)
    .slice(0, max);

const nonNeg = (v) => {
    const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, '')));
    return Number.isFinite(n) && n >= 0 ? Math.min(n, 1e9) : 0;
};

const rnd = (a, b) => a + Math.random() * (b - a);

/** Numbers the model doesn't need to spend tokens on: views, likes, dates… from popularity, length and status. */
function makeStats(f) {
    const pop = f.popularity;
    const day = 86400000;
    const now = Date.now();
    const views = Math.round([60, 300, 1200, 5000, 20000][pop - 1] * rnd(0.6, 1.6) * (1 + Math.min(f.chapters, 60) * 0.06));
    let updated;
    if (f.status === 'abandoned') updated = now - rnd(300, 1400) * day;
    else if (f.status === 'ongoing') updated = now - rnd(0, 45) * day;
    else updated = now - rnd(1, 500) * day;
    const published = f.chapters > 1 ? updated - rnd(f.chapters * 3, f.chapters * 18) * day : updated;
    const likes = Math.round(views * rnd(0.04, 0.12));
    return {
        views,
        likes,
        bookmarks: Math.round(likes * rnd(0.08, 0.3)),
        recommends: Math.round(likes * rnd(0.05, 0.2)),
        comments: Math.round(Math.max(0, f.chapters * rnd(0.3, 2.5) * pop + rnd(-1, 3))),
        published: Math.round(published),
        updated: Math.round(updated),
        price: f.paid ? Math.round(rnd(1, 6)) * 100 : 0,
    };
}

export function normFic(o, site, mode, lang, trLang) {
    o = o && typeof o === 'object' ? o : {};
    const rating = RATINGS.includes(String(o.rating ?? '').toUpperCase()) ? String(o.rating).toUpperCase() : 'NR';
    let warnings = strList(o.warnings, 4).map(w => w.toLowerCase()).filter(w => WARNINGS.includes(w));
    if (warnings.length > 1) warnings = warnings.filter(w => w !== 'none');
    if (!warnings.length) warnings = ['none'];
    const status = STATUSES.includes(o.status) ? o.status : 'complete';
    const kind = o.kind === 'series' ? 'series' : 'oneshot';
    let chapters = Math.max(1, nonNeg(o.chapters) || 1);
    let total = nonNeg(o.total);
    if (kind === 'oneshot') { chapters = 1; total = 1; }
    if (status === 'complete' && kind === 'series') total = Math.max(total, chapters);
    if (total && total < chapters) total = chapters;
    const tags = strList(o.tags, 16, 120);
    const tagsTr = strList(o.tags_tr, 16, 120);
    const f = {
        id: randomId(),
        site,
        mode,
        lang: lang || '',
        trLang: trLang || '',
        at: Date.now(),
        title: String(o.title ?? '').trim().slice(0, 300),
        title_tr: String(o.title_tr ?? '').trim().slice(0, 300),
        author: String(o.author ?? '').trim().slice(0, 100) || 'anonymous',
        summary: String(o.summary ?? '').trim().slice(0, 3000),
        summary_tr: String(o.summary_tr ?? '').trim().slice(0, 3000),
        fandom: String(o.fandom ?? '').trim().slice(0, 200),
        rating,
        warnings,
        category: strList(o.category, 6).filter(x => CATEGORIES.includes(x)),
        relationships: strList(o.relationships, 12, 120),
        characters: strList(o.characters, 16, 80),
        tags,
        tags_tr: tagsTr.length === tags.length ? tagsTr : [],
        series: String(o.series ?? '').trim().slice(0, 200),
        genre: String(o.genre ?? '').trim().slice(0, 40),
        kind,
        chapters,
        total,
        status,
        length: nonNeg(o.length),
        paid: o.paid === true || o.paid === 'true',
        popularity: clampInt(o.popularity, 1, 5, 3),
    };
    if (!f.length) f.length = Math.round(chapters * (site === 'ao3' ? rnd(1500, 4000) : rnd(3000, 8000)));
    f.stats = makeStats(f);
    return f;
}

export function findFic(id) {
    const st = hasChat() ? getChatStore() : null;
    if (!st || !id) return null;
    for (const list of Object.values(st.lists)) {
        const f = list.find(x => x.id === id);
        if (f) return f;
    }
    return null;
}

/** The language a work (and its comments) is written in. */
export function ficLanguage(f) {
    return f.lang || SITES[f.site]?.lang || 'Korean';
}

/** Language of working notes (canon brief, chapter plans): the reading language, else Korean (the panel's language). */
export function notesLanguage() {
    return resolvedTranslation() || 'Korean';
}


export const STATUS_LABEL = { complete: '완결', ongoing: '연재 중', abandoned: '미완 (연재 중단)' };
export const RATING_TEXT = { G: 'General Audiences', T: 'Teen And Up Audiences', M: 'Mature', E: 'Explicit', NR: 'Not Rated' };
export const WARNING_TEXT = { none: 'No Archive Warnings Apply', unwarned: 'Creator Chose Not To Use Archive Warnings', violence: 'Graphic Depictions Of Violence', death: 'Major Character Death' };

function defaultSetup(f) {
    const d = getSettings().workDefaults;
    const total = f.kind === 'oneshot' ? 1 : Math.max(1, f.status === 'complete' ? (f.total || f.chapters) : f.chapters);
    return {
        kind: f.kind,
        total: clampInt(total, 1, Number.MAX_SAFE_INTEGER, 1),
        status: f.status,
        chapterChars: clampInt(d.chapterChars, 500, 50000, 5000),
        partChars: clampInt(d.partChars, 300, 10000, 2000),
        commentCount: clampInt(d.commentCount, 1, 30, 6),
        plot: '',
    };
}

/** The work data of a listing (made on first open; not saved until something changes). */
export function workOf(f) {
    if (!f.work && f.workFile) throw new Error('이 작품의 본문을 아직 불러오지 않았어요. 목록에서 작품을 다시 열어 주세요.');
    if (!f.work || typeof f.work !== 'object') f.work = { setup: defaultSetup(f), brief: '', outline: [], chapters: [] };
    const w = f.work;
    w.setup = { ...defaultSetup(f), ...(w.setup ?? {}) };
    if (w.setup.kind === 'oneshot') w.setup.total = 1;
    if (!Array.isArray(w.outline)) w.outline = [];
    if (!Array.isArray(w.chapters)) w.chapters = [];
    if (typeof w.brief !== 'string') w.brief = '';
    return w;
}

export function chapterOf(w, ci) {
    const ch = (w.chapters[ci] ??= { parts: [], done: false, comments: [] });
    if (!Array.isArray(ch.parts)) ch.parts = [];
    if (!Array.isArray(ch.comments)) ch.comments = [];
    return ch;
}

export const charCount = (t) => Array.from(String(t ?? '')).length;
export const chapterChars = (ch) => (ch?.parts ?? []).reduce((a, p) => a + charCount(p.text), 0);
export const hasText = (w) => w.chapters.some(ch => ch?.parts?.length);

/** Keeps the listing (chapter count, status) in step with the work's setup. */
export function syncListing(f) {
    const st = f.work.setup;
    f.kind = st.kind;
    f.status = st.status;
    f.chapters = st.kind === 'oneshot' ? 1 : st.total;
    if (st.kind === 'oneshot') f.total = 1;
    else if (st.status === 'complete') f.total = st.total;
    else if (st.status === 'ongoing') f.total = 0;
    else if (f.total && f.total < st.total) f.total = 0;
}

/** The user changed a work's setup, canon brief or outline (a result made before the change is not applied). */
export function touchWork(f) {
    if (f?.work) f.work.rev = (Number(f.work.rev) || 0) + 1;
}

export const str = (v, max) => String(v ?? '').slice(0, max);

/** A work's setup, notes, chapters and comments with every field checked (from a file of any version). */
export function cleanWork(w) {
    if (!w || typeof w !== 'object') return null;
    const st = w.setup && typeof w.setup === 'object' ? w.setup : {};
    const setup = {
        kind: st.kind === 'oneshot' ? 'oneshot' : 'series',
        total: clampInt(st.total, 1, Number.MAX_SAFE_INTEGER, 1),
        status: STATUSES.includes(st.status) ? st.status : 'complete',
        chapterChars: clampInt(st.chapterChars, 500, 50000, 5000),
        partChars: clampInt(st.partChars, 300, 10000, 2000),
        commentCount: clampInt(st.commentCount, 1, 30, 6),
        plot: str(st.plot, 20000),
    };
    if (setup.kind === 'oneshot') setup.total = 1;
    const outline = (Array.isArray(w.outline) ? w.outline : []).filter(x => x && typeof x === 'object')
        .map(x => ({ title: str(x.title, 200), title_tr: str(x.title_tr, 200), plan: str(x.plan, 2000) }));
    const chapters = (Array.isArray(w.chapters) ? w.chapters : []).map((ch) => {
        if (!ch || typeof ch !== 'object') return { parts: [], done: false, comments: [] };
        const parts = (Array.isArray(ch.parts) ? ch.parts : []).filter(p => p && typeof p.text === 'string' && p.text.trim()).map(p => ({
            text: str(p.text, 200000),
            recap: str(p.recap, 600),
            at: Number(p.at) || Date.now(),
            ...(typeof p.text_tr === 'string' && p.text_tr ? { text_tr: str(p.text_tr, 400000), trLang: str(p.trLang, 60) } : {}),
        }));
        const comments = (Array.isArray(ch.comments) ? ch.comments : []).filter(x => x && typeof x.body === 'string' && x.body.trim());
        return {
            parts,
            done: ch.done === true && parts.length > 0,
            comments: comments.map((x, k) => {
                const r = Number(x.reply_to);
                return {
                    author: str(x.author, 100) || 'Guest',
                    body: str(x.body, 4000),
                    body_tr: str(x.body_tr, 4000),
                    reply_to: Number.isInteger(r) && r >= 0 && r < k ? r : -1,
                    time: str(x.time, 60),
                    trLang: x.body_tr ? str(x.trLang, 60) : '',
                };
            }),
        };
    });
    return { setup, brief: str(w.brief, 12000), outline, chapters, rev: 0 };
}
