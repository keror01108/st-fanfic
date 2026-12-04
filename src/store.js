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
import { LOCK_SITES, MODULE, SITES } from './config.js';
import {
    capCount,
    capText,
    chatKey,
    clampInt,
    ctx,
    currentChatId,
    getSettings,
    limitOf,
    postBackend,
    randomId,
    resolvedTranslation,
} from './core.js';
import { hooks } from './state.js';

const FILE_PREFIX = 'stff-';
const LIST_FORMAT = 'st-fanfic-store';
const WORK_FORMAT = 'st-fanfic-work-data';
const CHAPTER_FORMAT = 'st-fanfic-chapter';
const COPY_PREFIX = 'st_fanfic_copy:';
const SAVE_DELAY = 800;
const SLOT_GUESS = 200;   // chapter files looked for when a deleted work's own file (which names them) is already gone

const listFileName = (storeId) => `${FILE_PREFIX}${storeId}.json`;
const workFileName = (storeId, ficId) => `${FILE_PREFIX}${storeId}-${ficId}.json`;
const chapterFileName = (head, i) => head.replace(/\.json$/, `-${i}.json`);
const ownedFile = (c, name) => !!c.storeId && String(name ?? '').startsWith(`${FILE_PREFIX}${c.storeId}-`);
const byteLength = (text) => new TextEncoder().encode(text).length;
const allFics = (st) => Object.values(st.lists).flat();

function newCache(key, chatId) {
    return {
        key,                  // which chat this is: its character (or group) and chat file name (see chatKey)
        chatId,               // the chat file's name (kept in the pointer as its owner)
        storeId: null,
        store: null,          // { lists, wi, fandom, rev }
        ready: false,         // loaded, and moved out of the chat file / copied for a branch: only then shown and saved
        loading: null,        // promise while the list file is read
        error: '',            // why loading failed (shown with a retry button)
        inline: false,        // data still inside the chat file (0.3.0 and older): moved out on the next save
        pointed: false,       // the chat file is known to hold the pointer to this data
        partial: false,       // the last save wrote the list but missed a work's files (the list's revision is incomplete)
        savedList: '',        // the list as last written (unchanged lists are not written again)
        listHash: null,       // what the list file on the server holds, as far as known (hashText; null = no file)
        listTried: null,      // the list last sent in a write that failed (it may have arrived all the same)
        listOwner: '',        // the chat its list file names as its owner (see chatKey; '' = none, written by 0.6.2 and older)
        listBytes: null,      // size of the list file (null = not worked out yet)
        savedWorks: new Map(),// 'work id' (head) / 'work id#n' (chapter n) → { hash, bytes, print, stale, tried }: see saveStore
        missing: new Map(),   // 'work id#n' → name of a chapter file that could not be found when the work was read
        workLoads: new Map(), // work id → promise while its file is read
        deletes: new Map(),   // files removed after the next save → what they held when they were let go (hashText or null)
        dropWorks: new Map(), // own file of a deleted work → chapter slots it had; its chapter files are looked up when it is removed
        conflicts: new Set(), // files another tab or device changed since this one read them: not written over (see putFile)
        force: false,         // the next save writes over such changes (the user chose to)
        copyOk: true,         // after a failed save: the copy on this device was kept
        timer: null,          // a save waiting to run
        saving: null,
        failedAt: 0,          // time of the last failed save (0 = saved)
        dead: false,          // its data was deleted: a save still waiting must not bring it back
    };
}
let cache = newCache(null, null);
let kept = null;   // data of the chat the last task was started in (opened again as is when that chat is opened again)
const inFlight = new Map();   // chat → save of it running (a new load of that chat waits for it)
// data of chats that were left with changes not saved yet (a save waiting, running or failed): kept in memory until it
// is saved, and opened again as it is when that chat is opened again (not read from the server, which lacks it)
const held = new Map();
const SESSION = randomId(10); // this page load (names its copies on this device)

/** 53-bit hash of a text and its length: tells whether a file holds a text without keeping the text itself. */
function hashText(str) {
    let h1 = 0xdeadbeef;
    let h2 = 0x41c6ce57;
    for (let i = 0; i < str.length; i++) {
        const ch = str.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
    h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
    h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}:${str.length}`;
}

// ---- which chapters changed --------------------------------------------------------
// A save writes only the chapters that changed, without turning the others into JSON to compare them. Every change
// marks its chapter (markChapter); as a second check, a cheap print of each chapter (how many parts and comments, the
// lengths of their texts) is compared with the one it had when it was last written.
const touched = new WeakMap();   // work → numbers of its chapters changed since they were last written

/** Chapter `ci` of a work was changed: its file is written with the next save. */
export function markChapter(f, ci) {
    const w = f?.work;
    if (!w || !Number.isInteger(ci)) return;
    let set = touched.get(w);
    if (!set) touched.set(w, (set = new Set()));
    set.add(ci);
}

const len = (v) => (typeof v === 'string' ? v.length : -1);
function chapterPrint(ch) {
    let s = `${ch.done ? 1 : 0}|${ch.parts.length}|${ch.comments.length}`;
    for (const p of ch.parts) s += `|${len(p.text)},${len(p.text_tr)},${len(p.recap)},${p.trLang ?? ''},${p.at ?? ''}`;
    for (const x of ch.comments) s += `|${len(x.body)},${len(x.body_tr)},${len(x.author)},${x.reply_to ?? ''},${x.trLang ?? ''},${len(x.time)}`;
    return s;
}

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
    const key = chatKey();
    return key && cache.key === key && cache.ready ? cache.store : null;
}

/** 'none' (no chat) · 'loading' · 'ready' · 'error' */
export function storeState() {
    const key = chatKey();
    if (!key) return 'none';
    if (cache.key !== key) return 'loading';
    if (cache.ready) return 'ready';
    return cache.error ? 'error' : 'loading';
}

export function storeError() {
    return cache.key === chatKey() ? cache.error : '';
}

/** Loads this chat's data (once per chat); resolves with it (null when there is no chat). */
export async function ensureStore() {
    const key = chatKey();
    if (!key) return null;
    if (cache.key === key) {
        if (cache.ready) return cache.store;
        if (cache.loading) return cache.loading;
    } else {
        const earlier = cache;
        // back in the chat of a task that was started there (it may still be running): its data, as the task left it.
        // Back in a chat left with changes not saved yet: its data as it was left
        const waiting = held.get(key);
        held.delete(key);
        cache = kept && kept.key === key && kept.ready && !kept.dead ? kept
            : waiting?.ready && !waiting.dead ? waiting : newCache(key, currentChatId());
        flushSave(earlier);   // a save still waiting for the earlier chat runs now, with its own data
        if (earlier.key && earlier !== kept && earlier.ready && !earlier.dead && (earlier.saving || earlier.timer || earlier.failedAt)) held.set(earlier.key, earlier);
        if (cache.ready) {
            // a task's results that could not be saved while another chat was open (no pointer there yet)
            if (cache.failedAt) runSave(cache);
            return cache.store;
        }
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
function toBase64(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
}

/** A file of ours as text; null when it does not exist. Throws when the server can't be reached. */
async function readTextFile(name) {
    const res = await fetch(`/user/files/${encodeURIComponent(name)}`, { cache: 'no-store' });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`팬픽 데이터 파일을 읽지 못했어요 (HTTP ${res.status}).`);
    return res.text();
}

/** A file of ours as JSON; null when it does not exist. Throws when the server can't be reached. */
async function readJsonFile(name) {
    const text = await readTextFile(name);
    if (text === null) return null;
    try { return JSON.parse(text); } catch { throw new Error(`팬픽 데이터 파일(${name})이 깨져서 읽지 못했어요.`); }
}

/** Writes a file; resolves with its size in bytes. */
async function writeFile(name, text) {
    const bytes = new TextEncoder().encode(text);
    await postBackend('/api/files/upload', { name, data: toBase64(bytes) });
    return bytes.length;
}

/**
 * Does a file of ours exist? Asked without reading it, so that a missing file does not show up as a failed request
 * (red) in the browser console. True when the server can't tell (it is read then).
 */
async function fileExists(name) {
    try {
        const v = (await postBackend('/api/files/verify', { urls: [`user/files/${name}`] }))?.[`user/files/${name}`];
        if (typeof v === 'boolean') return v;
    } catch { /* read it instead */ }
    return true;
}

/** Removes a file. True when it is gone (removed now, or not there); false when the server could not be asked. */
async function deleteFile(name) {
    try {
        const res = await fetch('/api/files/delete', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ path: `user/files/${name}` }) });
        return res.ok || res.status === 404;
    } catch {
        return false;
    }
}

// ---- loading ------------------------------------------------------------------------
async function loadStore(c) {
    // a save of this chat still running (from before another chat was opened) is waited for: read after it
    const running = inFlight.get(c.key);
    if (running) await running.catch(() => {});
    if (cache !== c) return null;
    const meta = ctx().chatMetadata?.[MODULE];
    let store;
    let owner = '';
    let ownerKey = '';
    let listFound = false;
    if (meta && typeof meta === 'object' && !meta.store && (meta.lists || meta.wi || meta.fandom)) {
        // kept inside the chat file by 0.3.0 and older: moved into files right away
        store = normalizeStore(meta);
        c.inline = true;
    } else if (meta?.store) {
        c.storeId = String(meta.store).replace(/[^\w-]/g, '');
        const name = listFileName(c.storeId);
        const text = await readTextFile(name);
        if (text === null) {
            store = emptyStore();
            toastr.warning('이 채팅의 팬픽 데이터 파일을 서버에서 찾지 못했어요. 비어 있는 목록으로 시작해요.', '깡깡 팬픽션', { timeOut: 8000 });
        } else {
            let file;
            try { file = JSON.parse(text); } catch { throw new Error(`팬픽 데이터 파일(${name})이 깨져서 읽지 못했어요.`); }
            store = normalizeStore(file);
            c.savedList = listCore(store);
            c.listHash = hashText(text);
            c.listOwner = String(file?.ownerKey ?? '');
            listFound = true;
        }
        owner = String(meta.owner ?? '');
        // which chat the files belong to: its character (or group) and chat name. The list file says so (since 0.7.0),
        // else the pointer (0.6.1 and 0.6.2). A pointer of 0.6.0 and older only names the chat: such files go to the
        // first chat that opens them (see below)
        ownerKey = c.listOwner || String(meta.ownerKey ?? '');
        c.pointed = ownerKey ? ownerKey === c.key : owner === c.chatId;
    } else {
        store = emptyStore();
    }
    if (cache !== c) return null;
    c.store = store;
    await holdEarlierCopies(c, store);
    if (cache !== c) return null;
    if (c.inline) {
        if (await runSave(c)) console.info(`[${MODULE}] moved this chat's fanfic data out of the chat file`);
    } else if (ownerKey ? ownerKey !== c.key : (owner && owner !== c.chatId)) {
        await adoptOrCopy(c, owner, ownerKey);
    } else if (listFound && c.listOwner !== c.key) {
        // the files are this chat's, but their list file does not name it yet: it does now, before a copy of this chat
        // file made for another character (with the same chat name and the same older pointer) could take them as its own
        await runSave(c);
    }
    if (cache !== c) return null;
    c.ready = true;
    return store;
}

/**
 * Does the chat the files belong to still exist? `ownerKey` names its character (or group) and chat (see chatKey);
 * older pointers only name the chat, which is then looked for with the open character (or group).
 */
async function chatExists(chatId, ownerKey = '') {
    const x = ctx();
    let group = x.groupId ?? null;
    let avatar = group ? null : x.characters?.[x.characterId]?.avatar;
    if (ownerKey) {
        const bar = ownerKey.indexOf('|');
        const who = ownerKey.slice(0, bar);
        chatId = ownerKey.slice(bar + 1);
        group = who.startsWith('g:') ? who.slice(2) : null;
        avatar = who.startsWith('c:') ? who.slice(2) : null;
    }
    if (group) return !!x.groups?.find(g => g.id === group)?.chats?.includes(chatId);
    if (!avatar) return true;
    const list = await postBackend('/api/characters/chats', { avatar_url: avatar, simple: true });
    // that character has no chats folder any more (deleted or renamed): its chat is gone
    if (list?.error) return false;
    if (!Array.isArray(list)) return true;
    return list.some(v => String(v?.file_name ?? '').replace(/\.jsonl$/, '') === chatId);
}

/**
 * The pointer names another chat: a branch, a chat copied to another character (same name or not), or a renamed chat.
 * When that chat still exists this one gets its own copy of the files, so the two never share (and mix) data; when it
 * is gone, this chat takes its files over.
 */
async function adoptOrCopy(c, owner, ownerKey = '') {
    let branch = true;
    try { branch = await chatExists(owner, ownerKey); } catch { /* unsure: a copy loses nothing */ }
    if (cache !== c) return;
    if (branch) {
        c.storeId = randomId(12);
        c.pointed = false;
        c.savedList = '';
        c.listHash = null;
        c.listTried = null;
        c.listOwner = '';
        c.listBytes = null;
        c.savedWorks.clear();
        c.missing.clear();
        const made = [];
        for (const f of allFics(c.store)) {
            if (!f.workFile) continue;
            // a work that can't be copied now keeps naming the other chat's files; it is copied when it is opened and saved
            try { await copyWork(c, f, made); } catch (e) { console.warn(`[${MODULE}] copying "${f.title}" for the branch failed`, e); }
            if (cache !== c) {   // another chat was opened meanwhile: this copy will never get its pointer
                await inBatches(made, 6, deleteFile);
                return;
            }
        }
    }
    await runSave(c, true);
}

/**
 * Copies a work's files, as they are, to this chat's own names (nothing of it is kept in memory). When it fails
 * part-way, the copies already made are let go (removed with the next save, unless the work is written there first).
 */
async function copyWork(c, f, made) {
    const head = await readJsonFile(f.workFile);
    if (!head?.work || typeof head.work !== 'object') return;   // not there now: it keeps naming the other chat's file (copied when opened and saved)
    const to = workFileName(c.storeId, f.id);
    const work = { ...head.work };
    const mine = new Map();   // copies made → hashText of what they hold
    try {
        if (Array.isArray(work.chapterFiles)) {
            const from = work.chapterFiles.map(x => String(x ?? ''));
            work.chapterFiles = from.map(() => '');
            await inBatches(from.map((name, i) => [name, i]).filter(([name]) => name), 4, async ([name, i]) => {
                const text = await readTextFile(name);
                if (text === null) {
                    // not there for now: the copy keeps naming the original's file (read when the work is opened, and
                    // written under this chat's own name with the next save once it is found)
                    work.chapterFiles[i] = name;
                    return;
                }
                const copy = chapterFileName(to, i);
                made.push(copy);
                await writeFile(copy, text);
                mine.set(copy, hashText(text));
                work.chapterFiles[i] = copy;
            });
        }
        made.push(to);
        await writeFile(to, JSON.stringify({ ...head, work }));
    } catch (e) {
        for (const [name, hash] of mine) c.deletes.set(name, hash);
        throw e;
    }
    f.workFile = to;
}

/** Runs `fn` over `items`, a few at a time. */
async function inBatches(items, size, fn) {
    for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(x => fn(x)));
}

const notFound = new WeakSet();   // works whose own file could not be found (or read as one) the last time they were opened

/** Was the own file of this work not found when it was opened last? */
export function workFileMissing(f) {
    return notFound.has(f);
}

/**
 * The user chose to start a work whose file could not be found again from nothing. Its file name stays: if the file
 * turns up again, the next save does not write over it but asks (a conflict).
 */
export function startWorkAnew(f) {
    if (!f || f.work) return;
    notFound.delete(f);
    f.work = { setup: defaultSetup(f), brief: '', outline: [], chapters: [] };
}

/** A file of ours as text and as JSON (null when it does not exist). Throws when it can't be read or is broken. */
async function readFileBoth(name) {
    const text = await readTextFile(name);
    if (text === null) return { text: null, json: null };
    try { return { text, json: JSON.parse(text) }; } catch { throw new Error(`팬픽 데이터 파일(${name})이 깨져서 읽지 못했어요.`); }
}

/**
 * Reads a work's setup, chapters and comments when it is opened. When it was read before with chapter files missing,
 * those are looked for again.
 */
export async function loadWork(f, c = cache) {
    if (!f) return null;
    if (f.work) {
        if ([...c.missing.keys()].some(k => k.startsWith(`${f.id}#`))) await findMissingChapters(c, f);
        return f.work;
    }
    if (!f.workFile) return null;
    if (c.workLoads.has(f.id)) return c.workLoads.get(f.id);
    const p = (async () => {
        const { text: headText, json: head } = await readFileBoth(f.workFile);
        if (f.work) return f.work;
        if (head === null || !head.work || typeof head.work !== 'object') {
            // kept as it is: the file may only be out of reach for now (see startWorkAnew)
            notFound.add(f);
            return null;
        }
        notFound.delete(f);
        // version 1 kept the chapters inside the work's own file
        const inline = !Array.isArray(head.work.chapterFiles) && Array.isArray(head.work.chapters);
        const names = inline ? [] : (Array.isArray(head.work.chapterFiles) ? head.work.chapterFiles.map(x => String(x ?? '')) : []);
        const chapters = names.map(() => null);
        const found = names.map(() => null);   // { hash, bytes } of each chapter file read
        const missing = [];
        await inBatches(names.map((name, i) => [name, i]).filter(([name]) => name), 6, async ([name, i]) => {
            const { text, json } = await readFileBoth(name);
            if (json?.chapter && typeof json.chapter === 'object') {
                chapters[i] = json.chapter;
                found[i] = { hash: hashText(text), bytes: byteLength(text) };
            } else {
                missing.push(i);
            }
        });
        if (f.work) return f.work;
        const w = cleanWork(inline ? head.work : { ...head.work, chapters: chapters.map(ch => ch ?? { parts: [], done: false, comments: [] }) });
        if (!w) { notFound.add(f); return null; }
        f.work = w;
        // what the files hold now (as hashes): an unchanged work is not written again. A version 1 file is written
        // again, in today's layout, with the next save
        c.savedWorks.set(f.id, { hash: hashText(headText), bytes: byteLength(headText), stale: inline });
        // a chapter read from a file under another name (another chat's, kept by a branch's copy) is written under its
        // own name with the next save
        found.forEach((x, i) => {
            if (!x) return;
            const elsewhere = names[i] !== chapterFileName(f.workFile, i);   // nothing is known of its own name yet
            c.savedWorks.set(`${f.id}#${i}`, { ...x, hash: elsewhere ? null : x.hash, print: chapterPrint(w.chapters[i]), stale: elsewhere });
        });
        // a chapter file that could not be found keeps its place in the work's own file: it may only be out of reach
        // for now. It is looked for again when the work is opened again; until then the chapter shows empty
        for (const i of missing) c.missing.set(`${f.id}#${i}`, names[i]);
        if (missing.length) toastr.warning(`"${f.title}"의 화 ${missing.length}개 파일을 서버에서 찾지 못해서 그 화는 비어 있어요. 작품을 다시 열면 다시 찾아봐요.`);
        return w;
    })().finally(() => c.workLoads.delete(f.id));
    c.workLoads.set(f.id, p);
    return p;
}

/** Looks again for chapter files of a work that were missing when it was read; a chapter found is put back if it is still empty. */
async function findMissingChapters(c, f) {
    let back = 0;
    for (const [key, name] of [...c.missing]) {
        if (!key.startsWith(`${f.id}#`)) continue;
        const i = Number(key.slice(f.id.length + 1));
        let got;
        try { got = await readFileBoth(name); } catch { continue; }
        if (!got.json?.chapter || typeof got.json.chapter !== 'object' || c.missing.get(key) !== name || !f.work) continue;
        if (chapterHasData(f.work.chapters[i])) continue;   // written anew meanwhile: the next save asks what to keep
        const ch = cleanWork({ chapters: [got.json.chapter] })?.chapters?.[0];
        if (!ch) continue;
        f.work.chapters[i] = ch;
        const elsewhere = name !== chapterFileName(f.workFile, i);
        c.savedWorks.set(key, { hash: elsewhere ? null : hashText(got.text), bytes: byteLength(got.text), print: chapterPrint(ch), stale: elsewhere });
        c.missing.delete(key);
        back++;
    }
    if (back) toastr.success(`"${f.title}"의 화 ${back}개를 다시 찾았어요.`);
}

// ---- saving -------------------------------------------------------------------------
const chapterHasData = (ch) => !!(ch && (ch.parts?.length || ch.comments?.length || ch.done));

const writtenCount = (w) => (w?.chapters ?? []).filter(ch => ch?.parts?.length).length;

/** The list as written: works without their chapters (those are in their own files). */
function listData(st, sizes = false) {
    const lists = {};
    for (const [k, list] of Object.entries(st.lists)) {
        lists[k] = list.map((f) => {
            const rest = { ...f };
            delete rest.work;
            if (!sizes) delete rest.workSize;
            return rest;
        });
    }
    return { wi: st.wi, fandom: st.fandom, lists };
}

/**
 * For telling whether the list changed: the works' file sizes are left out (they are refreshed whenever the list is
 * written for another reason).
 */
const listCore = (st) => JSON.stringify(listData(st));

/** What a file of ours holds now, as hashText (null: no such file; undefined: the server could not be asked). */
async function serverHash(name) {
    try {
        const text = await readTextFile(name);
        return text === null ? null : hashText(text);
    } catch {
        return undefined;
    }
}

/**
 * Writes one of our files, unless another tab or device changed it since this one last read or wrote it: then it is
 * left as it is, and the save stops with a conflict (see conflicts). `known` is what this one knows of the file:
 * { hash } it holds as far as known (null: no file), { tried } a write that failed but may have arrived.
 */
async function putFile(c, name, text, hash, known) {
    try {
        if (!c.force) {
            const queued = c.deletes.has(name);
            // a file that should not be there yet (a new chapter, a new work) is only read when it is
            const expectNone = (known?.hash ?? null) === null && !queued;
            const cur = expectNone && !(await fileExists(name)) ? null : await readTextFile(name);
            const now = cur === null ? null : hashText(cur);
            const base = known?.hash ?? (queued ? c.deletes.get(name) : null);
            const fine = now === hash || now === base || (known?.tried != null && now === known.tried) || (now === null && (base === null || queued));
            if (!fine) {
                c.conflicts.add(name);
                return { ok: false, conflict: true };
            }
        }
        const bytes = await writeFile(name, text);
        c.deletes.delete(name);   // written anew: no longer to be removed (a removal that failed earlier must not take it)
        // read back: another device that wrote the same file at the same moment would show here (its version then
        // stays on the server, and this one in this window and on this device, as in any conflict)
        if (!c.force) {
            const now = await serverHash(name);
            if (now !== undefined && now !== hash) {
                c.conflicts.add(name);
                return { ok: false, conflict: true, bytes };
            }
        }
        return { ok: true, bytes };
    } catch (e) {
        console.warn(`[${MODULE}] writing ${name} failed`, e);
        return { ok: false };
    }
}

/**
 * Writes the files of a work that changed: its chapters (only those changed since they were last written, see
 * markChapter), then its own file (setup, canon brief, outline, names of the chapter files). False when one failed.
 */
async function saveWork(c, f) {
    const w = f.work;
    const head = workFileName(c.storeId, f.id);
    const moved = f.workFile !== head;   // first save under this chat's names (a branch's copy, a restored copy)
    const marks = touched.get(w);
    // an empty chapter has no file; one whose file could not be found when the work was read keeps its name
    const chapterFiles = w.chapters.map((ch, i) => (chapterHasData(ch) ? chapterFileName(head, i) : c.missing.get(`${f.id}#${i}`) || ''));
    f.written = writtenCount(w);
    let wrote = moved;
    const have = new Set();
    for (let i = 0; i < w.chapters.length; i++) {
        const ch = w.chapters[i];
        if (!chapterHasData(ch)) continue;
        const key = `${f.id}#${i}`;
        have.add(key);
        const rec = c.savedWorks.get(key);
        const print = chapterPrint(ch);
        if (!moved && rec && !rec.stale && !marks?.has(i) && rec.print === print) continue;
        marks?.delete(i);   // before writing: a change made while it is written marks it again
        const text = JSON.stringify({ format: CHAPTER_FORMAT, ficId: f.id, index: i, chapter: ch });
        const hash = hashText(text);
        if (!moved && rec && !rec.stale && rec.hash === hash) { rec.print = print; continue; }
        const r = await putFile(c, chapterFileName(head, i), text, hash, moved ? { hash: null, tried: rec?.tried } : rec);
        if (!r.ok) {
            // written again with the next save; what the file held stays known (the write may have arrived: tried)
            c.savedWorks.set(key, { hash: rec?.hash ?? null, bytes: rec?.bytes ?? null, stale: true, tried: r.conflict ? rec?.tried : hash });
            return false;
        }
        c.savedWorks.set(key, { hash, bytes: r.bytes, print });
        c.missing.delete(key);
        wrote = true;
    }
    // chapters that became empty (text and comments deleted): their files go once the work's own file no longer names
    // them. One that another tab or device wrote into meanwhile is not let go: the save stops with a conflict first
    const gone = [...c.savedWorks.keys()].filter(key => key.startsWith(`${f.id}#`) && !have.has(key));
    if (!moved && !c.force) {
        for (const key of gone) {
            const name = chapterFileName(head, Number(key.slice(f.id.length + 1)));
            const now = await serverHash(name);
            if (now === undefined) return false;   // the server could not be asked: tried again with the next save
            const rec = c.savedWorks.get(key);
            if (now !== null && now !== rec?.hash && now !== rec?.tried) {
                c.conflicts.add(name);
                return false;
            }
        }
    }
    const rest = { ...w };
    delete rest.chapters;
    delete rest.rev;
    const headText = JSON.stringify({ format: WORK_FORMAT, version: 2, ficId: f.id, work: { ...rest, chapterFiles } });
    const hash = hashText(headText);
    const rec = c.savedWorks.get(f.id);
    if (moved || !rec || rec.stale || rec.hash !== hash) {
        const r = await putFile(c, head, headText, hash, moved ? { hash: null, tried: rec?.tried } : rec);
        if (!r.ok) {
            c.savedWorks.set(f.id, { hash: rec?.hash ?? null, bytes: rec?.bytes ?? null, stale: true, tried: r.conflict ? rec?.tried : hash });
            return false;
        }
        c.savedWorks.set(f.id, { hash, bytes: r.bytes });
        wrote = true;
    }
    for (const key of gone) {
        const rec = c.savedWorks.get(key);
        c.savedWorks.delete(key);
        if (!moved) c.deletes.set(chapterFileName(head, Number(key.slice(f.id.length + 1))), rec?.hash ?? null);
        wrote = true;
    }
    f.workFile = head;
    f.chapterSlots = w.chapters.length;
    // a mark in the list that changes whenever a file of the work is written: the list file changes with it, so another
    // tab or device that deletes the work (or changes the list) without having seen this change stops with a conflict
    if (wrote) f.workRev = randomId(8);
    // size on the server: worked out again only when a file of the work changed
    if (wrote || f.workSize == null) {
        f.workSize = [f.id, ...have].reduce((a, key) => a + (Number(c.savedWorks.get(key)?.bytes) || 0), 0);
    }
    return true;
}

/** Writes what changed: the works opened and changed, then the list. Returns false when something failed. */
async function saveStore(c, pointerToo = false) {
    const st = c.store;
    if (!st || c.dead) return true;
    // the chat file gets the pointer on the first save, for a branch's copy and for data moved out of the chat file.
    // A save that runs after another chat was opened can't write it: it only goes on when the pointer is already there
    // (without its pointer the data could never be found again, so nothing is written then)
    const live = () => chatKey() === c.key && !!ctx().chatMetadata;
    const meta = live() ? ctx().chatMetadata[MODULE] : null;
    const needPointer = pointerToo || c.inline || !c.storeId || !c.pointed
        || (live() && (meta?.store !== c.storeId || meta?.owner !== c.chatId || meta?.ownerKey !== c.key));
    if (needPointer && !live()) return false;
    c.partial = false;
    c.conflicts.clear();
    if (!c.storeId) c.storeId = randomId(12);
    // other tabs of this browser saving the same data wait until this save is done (the check before each write and
    // the write itself can't be split up by them)
    return withSaveLock(c.storeId, () => saveStoreLocked(c, needPointer, live));
}

async function withSaveLock(id, fn) {
    const locks = globalThis.navigator?.locks;
    if (typeof locks?.request !== 'function') return fn();
    return locks.request(`${MODULE}_save:${id}`, fn);
}

async function saveStoreLocked(c, needPointer, live) {
    const st = c.store;
    let ok = true;
    for (const f of allFics(st)) {
        if (f.work && !(await saveWork(c, f))) ok = false;
    }
    const core = listCore(st);
    let listSaved = core === c.savedList && c.listOwner === c.key;
    if (!listSaved) {
        const file = JSON.stringify({ format: LIST_FORMAT, version: 1, storeId: c.storeId, chatId: c.chatId, ownerKey: c.key, rev: st.rev, savedAt: Date.now(), ...listData(st, true) });
        const hash = hashText(file);
        const r = await putFile(c, listFileName(c.storeId), file, hash, { hash: c.listHash, tried: c.listTried });
        if (r.ok) {
            c.listBytes = r.bytes;
            c.savedList = core;
            c.listHash = hash;
            c.listTried = null;
            c.listOwner = c.key;
            listSaved = true;
        } else {
            if (!r.conflict) c.listTried = hash;
            ok = false;
        }
    }
    // the list on the server has this revision but misses something: a copy on this device is offered even at the
    // same revision (see newerLocalCopy)
    if (listSaved && !ok) c.partial = true;
    // the pointer goes into the chat file only once every file is on the server: data kept inside the chat file by an
    // older version stays there until then
    if (ok && needPointer) {
        if (live()) {
            ctx().chatMetadata[MODULE] = { store: c.storeId, owner: c.chatId, ownerKey: c.key };
            if (await saveMetadataWatched(c)) {
                c.inline = false;
                c.pointed = true;
            } else {
                ok = false;   // tried again with the next save (c.pointed stays off)
            }
        } else {
            ok = false;
        }
    }
    if (ok) await removeQueued(c);
    return ok;
}

/**
 * SillyTavern's saveMetadata() never reports a failed save (it shows its own error and returns normally), so the
 * outcome of the chat-save request it makes is watched: window.fetch is wrapped only while this call runs and put
 * back right after; the request itself is not touched. True only when the chat file of `c`, holding its pointer, was
 * saved: SillyTavern may first wait for a save already running, and when another chat was opened meanwhile, the
 * save it then makes is that chat's (not counted).
 */
async function saveMetadataWatched(c) {
    let result = null;
    const before = window.fetch;
    const group = c.key?.startsWith('g:');
    /** Is this save request the chat file of `c` with the pointer in it? */
    const ours = (init) => {
        const body = init?.body;
        if (typeof body === 'string') {
            const file = group ? `"id":${JSON.stringify(c.chatId)}` : `"file_name":${JSON.stringify(c.chatId)}`;
            return body.includes(file) && body.includes(`"store":${JSON.stringify(c.storeId)}`);
        }
        // a compressed body can't be read: the chat open as it is sent (the body was made from it just before)
        return chatKey() === c.key && ctx().chatMetadata?.[MODULE]?.store === c.storeId;
    };
    const watcher = function (input, init) {
        const promise = before.apply(this, arguments);
        try {
            const url = typeof input === 'string' ? input : String(input?.url ?? input ?? '');
            if (/\/api\/chats\/(?:group\/)?save(?:$|\?)/.test(url.replace(/^https?:\/\/[^/]+/, '')) && ours(init)) {
                result = promise.then(res => !!res?.ok, () => false);
            }
        } catch { /* only watching */ }
        return promise;
    };
    window.fetch = watcher;
    try {
        await ctx().saveMetadata();
    } catch (e) {
        console.warn(`[${MODULE}] saving the chat file failed`, e);
        return false;
    } finally {
        if (window.fetch === watcher) window.fetch = before;
    }
    // no request at all (a chat without a file): nothing was saved
    return result === null ? false : await result;
}

/** Queues the files of a work for removal (with the next save) and forgets what was saved of it. */
function queueWorkDelete(c, f) {
    const head = f.workFile;
    const mine = ownedFile(c, head);   // never the files of the chat a branch was copied from
    if (mine) c.dropWorks.set(head, Number(f.chapterSlots) || 0);
    for (const [key, rec] of [...c.savedWorks]) {
        if (key !== f.id && !key.startsWith(`${f.id}#`)) continue;
        if (mine && key !== f.id) c.deletes.set(chapterFileName(head, Number(key.slice(f.id.length + 1))), rec?.hash ?? null);
        c.savedWorks.delete(key);
    }
    for (const key of [...c.missing.keys()]) if (key.startsWith(`${f.id}#`)) c.missing.delete(key);
}

/**
 * Files the data still uses: the list, the own file of every work, the chapter files of the works read (as last
 * written) and every chapter file of the works not read. Such a file is never removed, whatever was queued earlier.
 */
function inUse(c) {
    const exact = new Set(c.storeId ? [listFileName(c.storeId)] : []);
    const prefixes = [];
    for (const f of allFics(c.store)) {
        const head = f.workFile;
        if (!head) continue;
        exact.add(head);
        if (!f.work) { prefixes.push(head.replace(/\.json$/, '-')); continue; }
        for (const key of c.savedWorks.keys()) if (key.startsWith(`${f.id}#`)) exact.add(chapterFileName(head, Number(key.slice(f.id.length + 1))));
        for (const [key, name] of c.missing) if (key.startsWith(`${f.id}#`)) exact.add(name);
    }
    return (name) => exact.has(name) || prefixes.some(p => name.startsWith(p));
}

/**
 * Removes the files of deleted works and of emptied chapters. A deleted work's own file names its chapter files, so
 * only files that exist are asked for. What can't be removed now stays queued for the next save. `everything`: all
 * of the data is being deleted (nothing is in use any more).
 */
async function removeQueued(c, everything = false) {
    const used = everything ? () => false : inUse(c);
    for (const [head, slots] of [...c.dropWorks]) {
        if (used(head)) { c.dropWorks.delete(head); continue; }
        let text;
        try { text = await readTextFile(head); } catch { continue; }
        let listed = null;
        try { listed = JSON.parse(text ?? 'null')?.work?.chapterFiles; } catch { /* broken file: only itself is removed */ }
        const names = Array.isArray(listed) ? listed.map(x => String(x ?? ''))
            : text === null ? Array.from({ length: Math.min(slots, SLOT_GUESS) }, (_, i) => chapterFileName(head, i)) : [];
        c.dropWorks.delete(head);
        c.deletes.set(head, text === null ? null : hashText(text));
        for (const name of names) if (name && ownedFile(c, name) && !c.deletes.has(name)) c.deletes.set(name, null);
    }
    for (const name of [...c.deletes.keys()]) if (used(name)) c.deletes.delete(name);
    await inBatches([...c.deletes.keys()], 6, async (name) => {
        // a file whose contents are known is only removed while it still holds them: one written meanwhile by another
        // tab or device is left in place
        const known = c.deletes.get(name);
        if (known != null && !everything) {
            const now = await serverHash(name);
            if (now === undefined) return;   // stays queued
            if (now !== known) {
                c.deletes.delete(name);
                if (now !== null) console.warn(`[${MODULE}] ${name} was changed elsewhere after it was let go: left in place`);
                return;
            }
        }
        if (await deleteFile(name)) c.deletes.delete(name);
    });
}

async function runSave(c, pointerToo = false) {
    while (c.saving) await c.saving;
    if (c.dead) return true;
    const job = (async () => {
        let ok;
        try { ok = await saveStore(c, pointerToo); } catch (e) { console.warn(`[${MODULE}] saving failed`, e); ok = false; }
        if (c.dead) return true;
        if (ok) {
            const was = c.failedAt;
            c.failedAt = 0;
            c.copyOk = true;
            if (held.get(c.key) === c && !c.timer) held.delete(c.key);   // saved: nothing to keep in memory for it any more
            await dropLocalCopy(sessionCopyName(c.key));
            if (was) hooks.renderBar();
        } else {
            c.failedAt = Date.now();
            c.copyOk = await keepLocalCopy(c);
            hooks.renderBar();
        }
        return ok;
    })();
    c.saving = job;
    inFlight.set(c.key, job);
    try {
        return await job;
    } finally {
        c.saving = null;
        if (inFlight.get(c.key) === job) inFlight.delete(c.key);
    }
}

/** Runs a save that is waiting right away. */
function flushSave(c) {
    if (!c.timer) return;
    clearTimeout(c.timer);
    c.timer = null;
    runSave(c);
}

/** Saves what is waiting now, of every chat (the page is being hidden or closed). */
export function flushChatStore() {
    for (const c of new Set([cache, kept, ...held.values()])) if (c) flushSave(c);
}

/** Did the last save of this chat's data fail (and nothing has been saved since)? */
export function saveFailed() {
    return cache.key === chatKey() && !!cache.failedAt;
}

/** Did the last save of this chat's data stop because another tab or device had changed its files? */
export function saveConflict() {
    return cache.key === chatKey() && cache.conflicts.size > 0;
}

/**
 * Are there changes that are neither on the server nor kept on this device, so that closing the page could lose them?
 * A save waiting or still running counts too (until it is done, nothing of them is anywhere else).
 */
export function unsavedChanges() {
    return [cache, kept, ...held.values()].some(c => c && c.ready && !c.dead && (c.timer || c.saving || (c.failedAt && !c.copyOk)));
}

/**
 * After a conflict: this chat's data is read again from the server. What this window had stays on this device as a
 * copy, offered back (see newerLocalCopy). False when that copy could not be kept and `evenWithoutCopy` is off.
 */
export async function reloadFromServer(evenWithoutCopy = false) {
    const c = cache;
    if (c.key !== chatKey() || !c.ready) return false;
    clearTimeout(c.timer);
    c.timer = null;
    while (c.saving) await c.saving;
    if (c.failedAt && !c.copyOk) c.copyOk = await keepLocalCopy(c);
    if (c.failedAt && !c.copyOk && !evenWithoutCopy) return false;
    c.dead = true;   // nothing of what this window had is saved any more
    if (kept === c) kept = null;
    if (cache === c) cache = newCache(c.key, c.chatId);
    await ensureStore();
    return true;
}

/** After a conflict: this window's data is written over what another tab or device changed. */
export async function forceSave() {
    const c = cache;
    if (!c.ready || c.key !== chatKey()) return false;
    c.force = true;
    try { return await saveChatStoreNow(c); } finally { c.force = false; }
}

/** The data of the open chat (null while it is not loaded), for an action that asks first and then acts on it. */
export function openHandle() {
    return cache.ready && cache.key === chatKey() ? cache : null;
}

/**
 * The data of the open chat, as a handle a task keeps: when another chat is opened while it runs, its results still
 * go into (and are saved with) the chat it was started in.
 */
export function dataHandle() {
    const c = cache;
    if (!c.ready || c.key !== chatKey()) return null;
    kept = c;
    return c;
}

/** Is this work still in that chat's data (not deleted meanwhile)? */
export function ficAlive(c, f) {
    return !!c && !c.dead && allFics(c.store).includes(f);
}

/** The lists of a handle's chat. */
export function handleStore(c) {
    return c?.ready && !c.dead ? c.store : null;
}

/** Is a handle's chat the one open now? */
export function handleIsOpen(c) {
    return !!c && c.key === chatKey() && cache === c;
}

export function saveChatStoreSoon(c = cache) {
    if (!c.ready) return;
    c.store.rev++;
    clearTimeout(c.timer);
    c.timer = setTimeout(() => { c.timer = null; runSave(c); }, SAVE_DELAY);
}

/** Saves now. Returns false when the save failed. */
export async function saveChatStoreNow(c = cache) {
    if (!c.ready) return true;
    c.store.rev++;
    clearTimeout(c.timer);
    c.timer = null;
    return runSave(c);
}

/** Says that a save failed, and what to do (it depends on whether a copy is kept on this device). */
export function warnNotSaved(c = cache) {
    if (c.conflicts.size) {
        toastr.warning('이 채팅의 팬픽 데이터가 다른 탭이나 기기에서 바뀌어서, 그 내용을 덮어쓰지 않고 저장을 멈췄어요. 팬픽 창 위쪽의 안내에서 어느 쪽을 남길지 골라 주세요.', '저장하지 않았어요', { timeOut: 15000 });
    } else if (c.copyOk) {
        toastr.error('만든 내용이 화면에는 있지만 서버에 저장되지 않았어요. 이 기기에 임시로 남겨 뒀으니, 서버 연결을 확인한 뒤 위의 "저장 안 됨 · 다시 저장"을 눌러 주세요.', '저장하지 못했어요', { timeOut: 12000 });
    } else {
        toastr.error('만든 내용이 화면에만 있고, 서버에도 이 기기에도 저장하지 못했어요. 이 탭을 닫거나 새로 고치지 말고, 서버 연결을 확인한 뒤 위의 "저장 안 됨 · 다시 저장"을 눌러 주세요. 중요한 작품은 작품 화면의 "JSON으로 내보내기"로 따로 받아 두세요.', '저장하지 못했어요', { timeOut: 20000 });
    }
}

/** Takes works out of a list (of the open chat, or of `c`); their files are removed with the next save. Returns the removed works. */
export function removeFics(site, pred, c = openHandle()) {
    const st = c?.ready && !c.dead ? c.store : null;
    if (!st) return [];
    const list = st.lists[site] ?? [];
    const gone = list.filter(pred);
    st.lists[site] = list.filter(f => !pred(f));
    for (const f of gone) queueWorkDelete(c, f);
    return gone;
}

/**
 * Removes every file of the data of the open chat (or of `c`, the chat that was asked about) and the pointer in its
 * chat file. Resolves with the number of files that could not be removed (0 = all gone), or null when there was
 * nothing loaded to delete.
 */
export async function deleteAllData(c = openHandle()) {
    if (!c?.ready || c.dead) return null;
    c.dead = true;   // from here on no save of this data runs (one waiting, or one asked for meanwhile)
    clearTimeout(c.timer);
    c.timer = null;
    while (c.saving) await c.saving;
    if (c.storeId) {
        for (const f of allFics(c.store)) queueWorkDelete(c, f);
        c.deletes.set(listFileName(c.storeId), null);
        await removeQueued(c, true);
    }
    if (chatKey() === c.key && ctx().chatMetadata) {
        delete ctx().chatMetadata[MODULE];
        await ctx().saveMetadata();
    }
    for (const name of [sessionCopyName(c.key), holdName(c.key), copyName(c.key), copyName(c.chatId)]) await dropLocalCopy(name);
    if (kept === c) kept = null;
    if (cache === c) {
        cache = newCache(c.key, c.chatId);
        cache.store = emptyStore();
        cache.ready = true;
    }
    return c.deletes.size + c.dropWorks.size;
}

/** Bytes of this chat's data on the server (as last saved): the list file and the works' files. */
export function storeSizes() {
    const st = getChatStore();
    if (!st) return null;
    const fics = allFics(st);
    cache.listBytes ??= byteLength(JSON.stringify(listData(st, true)));
    return {
        count: fics.length,
        list: cache.listBytes,
        works: fics.reduce((a, f) => a + workSize(f), 0),
        chatFile: byteLength(JSON.stringify(ctx().chatMetadata?.[MODULE] ?? {})),
    };
}

/** Bytes of a work's files on the server, as last saved (also known for works whose file is not read yet). */
export function workSize(f) {
    return Number(f.workSize) || 0;
}

/** Number of chapters with text (also known for works whose file is not read yet). */
export function writtenChapters(f) {
    return f.work ? writtenCount(f.work) : (Number(f.written) || 0);
}

// ---- copy on this device (after a failed save) ---------------------------------------------
// While a save fails, this window keeps a copy of the data on this device under a name of its own (this page load).
// The next load of that chat (after a reload, or after another chat was opened) takes such copies that are newer than
// the server — or were kept because another tab or device had changed the files — and holds the newest of them under
// one more name, offered back (되돌리기 / 지우기) until the user picks one: saves made meanwhile don't remove it.
const copyName = (key) => COPY_PREFIX + key;   // the name 0.6.2 and older used (also with the chat name alone)
const sessionCopyName = (key) => `${COPY_PREFIX}${key}#${SESSION}`;
const holdName = (key) => `${COPY_PREFIX}hold:${key}`;

function forage() {
    return SillyTavern?.libs?.localforage ?? null;
}

/** Keeps a copy of `c`'s data on this device. True when it was kept. */
async function keepLocalCopy(c) {
    const lf = forage();
    if (!lf || !c?.store || !c.key) return false;
    try {
        await lf.setItem(sessionCopyName(c.key), {
            at: Date.now(), rev: Number(c.store.rev) || 0, partial: !!c.partial || !!c.inline, conflict: c.conflicts.size > 0,
            storeId: c.storeId ?? '', session: SESSION, data: structuredClone(c.store),
        });
        return true;
    } catch (e) {
        console.warn(`[${MODULE}] keeping a copy on this device failed`, e);
        return false;
    }
}

async function dropLocalCopy(name) {
    try { await forage()?.removeItem(name); } catch { /* nothing to drop */ }
}

/** On loading a chat's data: copies kept earlier (other page loads, earlier visits of this chat) are held to be offered. */
async function holdEarlierCopies(c, st) {
    const lf = forage();
    if (!lf || !c.key) return;
    let names = [copyName(c.key), copyName(c.chatId)];
    try {
        const all = typeof lf.keys === 'function' ? await lf.keys() : [];
        names = names.concat(all.filter(k => typeof k === 'string' && k.startsWith(`${COPY_PREFIX}${c.key}#`)));
    } catch { /* only the fixed names */ }
    for (const name of new Set(names)) {
        let copy = null;
        try { copy = await lf.getItem(name); } catch { continue; }
        if (!copy) continue;
        if (copy.data && typeof copy.data === 'object') {
            const rev = Number(copy.rev) || 0;
            const have = Number(st.rev) || 0;
            if (copy.conflict || rev > have || (rev === have && copy.partial)) {
                try {
                    const held = await lf.getItem(holdName(c.key));
                    if (!held?.data || (Number(held.at) || 0) <= (Number(copy.at) || 0)) await lf.setItem(holdName(c.key), copy);
                } catch (e) {
                    console.warn(`[${MODULE}] holding a copy on this device failed`, e);
                    continue;   // left where it is
                }
            }
        }
        await dropLocalCopy(name);
    }
}

/** A copy kept on this device, to be offered back (see holdEarlierCopies), or null. */
export async function newerLocalCopy() {
    const lf = forage();
    const key = chatKey();
    if (!lf || !key || !getChatStore()) return null;
    let copy = null;
    try { copy = await lf.getItem(holdName(key)); } catch { return null; }
    if (!copy?.data || typeof copy.data !== 'object') return null;
    return { name: holdName(key), key, at: Number(copy.at) || 0, rev: Number(copy.rev) || 0, conflict: !!copy.conflict, storeId: String(copy.storeId ?? ''), data: copy.data };
}

/** Puts a copy from this device back and saves it (over whatever the server has: the user chose it). */
export async function restoreLocalCopy(copy) {
    const c = cache;
    if (!copy || copy.key !== chatKey() || c.key !== copy.key || !c.ready) return false;
    const st = normalizeStore(copy.data);
    for (const f of allFics(st)) {
        if (f.work) f.work = cleanWork(f.work) ?? undefined;
    }
    st.rev = Math.max(Number(copy.rev) || 0, Number(c.store.rev) || 0);
    // files written by the save that failed are used again instead of being left behind under another name
    if (!c.storeId && copy.storeId) c.storeId = copy.storeId.replace(/[^\w-]/g, '');
    // works the copy does not have: their files go
    const keep = new Set(allFics(st).map(f => f.id));
    for (const f of allFics(c.store)) if (!keep.has(f.id)) queueWorkDelete(c, f);
    c.store = st;
    c.savedList = '';
    for (const rec of c.savedWorks.values()) rec.stale = true;   // every file of the copy's works is written again
    c.force = true;
    let ok;
    try { ok = await saveChatStoreNow(c); } finally { c.force = false; }
    if (ok) await dropLocalCopy(copy.name);
    return ok;
}

export async function discardLocalCopy(copy) {
    if (copy?.name) await dropLocalCopy(copy.name);
}

// ---- data of chats that are gone (설정 → 저장·백업 → 지운 채팅의 팬픽 데이터) -------------------------
// A chat deleted without deleting its fanfic data first leaves the files on the server. Whether a chat still uses some
// data is told by the pointers inside the chat files, not by the chat name the files keep: a renamed chat, a chat of a
// renamed character and a branch or a copy that was never opened all still point to their data. SillyTavern lists the
// user files only in its Data Maid report (the "unused files" it shows), which holds every file of ours.
const OUR_FILE = /^stff-([a-z0-9_]+)(?:-([a-z0-9_]+)(?:-\d+)?)?\.json$/i;
const RECENT_MS = 10 * 60 * 1000;   // changed this recently: may be data being made right now in another tab or device
const storeOfFile = (name) => OUR_FILE.exec(String(name ?? ''))?.[1] ?? null;
const workOfFile = (name) => OUR_FILE.exec(String(name ?? ''))?.[2] ?? null;

/** Every file of ours on the server, by data (store id), with the server's clock. */
async function serverFiles() {
    const res = await fetch('/api/data-maid/report', { method: 'POST', headers: ctx().getRequestHeaders(), body: '{}' });
    if (!res.ok) throw new Error(`서버의 파일 목록을 받지 못했어요 (HTTP ${res.status}).`);
    const json = await res.json();
    // the report waits on the server for Data Maid's own clean-up until it is let go
    if (json?.token) postBackend('/api/data-maid/finalize', { token: json.token }).catch(() => {});
    if (!Array.isArray(json?.report?.files)) throw new Error('서버의 파일 목록을 읽지 못했어요.');
    const stores = new Map();
    for (const x of json.report.files) {
        const id = storeOfFile(x?.name);
        if (!id) continue;   // not a name we give: never touched
        if (!stores.has(id)) stores.set(id, []);
        stores.get(id).push({ name: x.name, size: Number(x.size) || 0, mtime: Number(x.mtime) || 0 });
    }
    const loose = {
        chats: Array.isArray(json.report.chats) ? json.report.chats : [],
        groupChats: Array.isArray(json.report.groupChats) ? json.report.groupChats : [],
    };
    return { stores, loose, now: Date.parse(res.headers?.get?.('Date') ?? '') || Date.now() };
}

/**
 * Data the chat files on the server point to: every chat, and chat files left without their character or group (a
 * character deleted with its chats kept: they come back with it).
 */
async function pointedStores(loose = { chats: [], groupChats: [] }) {
    const pointed = new Set();
    const add = (list) => {
        if (!Array.isArray(list)) throw new Error('채팅 목록을 읽지 못했어요.');
        for (const x of list) {
            const p = x?.chat_metadata?.[MODULE];
            if (p && typeof p === 'object' && p.store) pointed.add(String(p.store).replace(/[^\w-]/g, ''));
        }
    };
    add(await postBackend('/api/chats/recent', { metadata: true }));
    for (const folder of new Set(loose.chats.map(x => String(x?.parent ?? '')).filter(Boolean))) {
        add(await postBackend('/api/characters/chats', { avatar_url: `${folder}.png`, metadata: true }));
    }
    // group chats SillyTavern's list leaves out: files no group lists, and a group's open chat missing from its list
    const groupChats = new Set(loose.groupChats.map(x => String(x?.name ?? '').replace(/\.jsonl$/, '')).filter(Boolean));
    for (const g of ctx().groups ?? []) if (g?.chat_id && !(g.chats ?? []).includes(g.chat_id)) groupChats.add(String(g.chat_id));
    for (const id of groupChats) add((await postBackend('/api/chats/group/get', { id })).slice(0, 1));
    return pointed;
}

/**
 * Data this page holds that no chat file may point to yet: the open chat's, that of the chat a task is running for
 * (`busyKey`), and data with changes not saved or whose pointer is not in its chat file yet. Data a finished task left
 * in memory, saved with its pointer, is not counted (when its chat is deleted, it is gone like any other).
 */
const dataInMemory = (busyKey = null) => [...new Set([cache, kept, ...held.values()])].filter(c => c?.ready && !c.dead && c.storeId
    && ((c === cache && c.key === chatKey()) || c.key === busyKey || c.timer || c.saving || c.failedAt || !c.pointed));

/** The character (or group) a chat key names: { name, gone } (null when it names none). */
function ownerOf(ownerKey) {
    const who = ownerKey.slice(0, Math.max(0, ownerKey.indexOf('|')));
    const x = ctx();
    if (who.startsWith('g:')) {
        const g = x.groups?.find(v => v.id === who.slice(2));
        return { name: g?.name ?? '그룹', gone: !g };
    }
    if (who.length > 2 && who.startsWith('c:')) {
        const ch = x.characters?.find(v => v.avatar === who.slice(2));
        return { name: ch?.name ?? who.slice(2).replace(/\.png$/i, ''), gone: !ch };
    }
    return null;
}

/**
 * Is the chat a chat key names still on the server? True when that can't be told. `asked`: the chat lists of the
 * characters already asked for in this scan (one request per character).
 */
async function ownerChatThere(ownerKey, asked = new Map()) {
    const bar = ownerKey.indexOf('|');
    const who = ownerKey.slice(0, bar);
    const id = ownerKey.slice(bar + 1);
    if (who.startsWith('g:')) return !!ctx().groups?.find(g => g.id === who.slice(2))?.chats?.includes(id);
    if (!who.startsWith('c:') || who.length <= 2) return true;
    const avatar = who.slice(2);
    if (!asked.has(avatar)) {
        asked.set(avatar, (async () => {
            try {
                const res = await fetch('/api/characters/chats', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: avatar, simple: true }) });
                return res.ok ? JSON.parse(await res.text()) : null;
            } catch {
                return null;
            }
        })());
    }
    const list = await asked.get(avatar);
    if (list?.error === true) return false;   // that character has no chats folder any more
    return !Array.isArray(list) || list.some(v => String(v?.file_name ?? '').replace(/\.jsonl$/, '') === id);
}

const BROKEN = Symbol('broken file');
const unreadable = (name) => new Error(`팬픽 데이터 파일(${name})을 지금 읽지 못해서 확인을 끝내지 못했어요. 아무것도 지우지 않았어요. 잠시 뒤 다시 해 주세요.`);

/**
 * One look at the server: which data stays and which no chat uses any more (see findOrphanData). `deleting`: when
 * set, the data the user is about to delete (id → as it was shown); everything else, and anything of it that changed
 * since it was shown, stays — and so does what it names. Resolves with { offered, deletable, recent }: offered = the
 * data a list would show now, deletable = ids of the data in `deleting` that may go.
 */
async function scanData(step, busyKey, deleting = null) {
    step('서버의 팬픽 파일을 찾는 중');
    const { stores, loose, now } = await serverFiles();
    if (!stores.size) return { offered: [], deletable: [], recent: 0 };
    const listed = new Set([...stores.values()].flat().map(x => x.name));   // every file of ours there is
    step('채팅이 쓰는 팬픽 데이터를 확인하는 중');
    const pointed = await pointedStores(loose);
    const mem = new Map(dataInMemory(busyKey).map(c => [c.storeId, c]));

    // a file that is there but can't be read now (gone a moment, the server busy…): what it says can't be told, and
    // nothing is deleted on a guess
    const lists = new Map();   // store id → its list file (null: it has none)
    const readList = async (id) => {
        if (!lists.has(id)) {
            const name = listFileName(id);
            let file = null;
            if (listed.has(name)) {
                const text = await readTextFile(name);
                if (text === null) throw unreadable(name);
                try { file = JSON.parse(text); } catch { file = BROKEN; }
            }
            lists.set(id, file);
        }
        return lists.get(id);
    };
    const heads = new Map();   // a work's own file → the chapter files it names
    const readHead = async (name) => {
        if (!heads.has(name)) {
            let names = [];
            if (listed.has(name)) {   // a work whose own file is not there at all names no chapters
                const text = await readTextFile(name);
                if (text === null) throw unreadable(name);
                let head;
                try { head = JSON.parse(text); } catch { throw new Error(`팬픽 데이터 파일(${name})이 깨져서, 그 작품이 쓰는 파일을 확인하지 못했어요.`); }
                names = Array.isArray(head?.work?.chapterFiles) ? head.work.chapterFiles.map(x => String(x ?? '')) : [];
            }
            heads.set(name, names);
        }
        return heads.get(name);
    };

    // 1. data that stays for its own sake: a chat file points to it or this page holds it, it changed a moment ago,
    //    or the chat it was made for is still there (its pointer was lost somehow)
    const keep = new Set([...pointed, ...mem.keys()]);
    const info = new Map();   // the rest: store id → { files, newest, file, ownerKey }
    let recent = 0;
    const asked = new Map();
    await inBatches([...stores.keys()].filter(id => !keep.has(id)), 4, async (id) => {
        const files = stores.get(id);
        const newest = Math.max(0, ...files.map(x => x.mtime));
        if (now - newest < RECENT_MS) { recent++; keep.add(id); return; }
        const file = await readList(id);
        const ownerKey = file && file !== BROKEN ? String(file.ownerKey ?? '') : '';
        if (ownerKey && await ownerChatThere(ownerKey, asked)) { keep.add(id); return; }
        info.set(id, { files, newest, file: file === BROKEN ? null : file, ownerKey });
    });

    // 2. what the data that stays names stays too (and what that names, and so on)
    step('다른 채팅의 팬픽 목록을 확인하는 중');
    const candWorks = new Set([...info.values()].flatMap(x => x.files.map(f => workOfFile(f.name))).filter(Boolean));
    const protect = async (start) => {
        const kept = new Set(start);
        const queue = [...kept];
        const done = new Set();
        const named = (name) => {
            const id = storeOfFile(name);
            if (id && !kept.has(id)) { kept.add(id); queue.push(id); }
        };
        while (queue.length) {
            const batch = queue.splice(0, 6).filter(id => !done.has(id));
            batch.forEach(id => done.add(id));
            await Promise.all(batch.map(async (id) => {
                let fics = [];
                const c = mem.get(id);
                if (c) {
                    for (const name of c.missing.values()) named(name);
                    fics = allFics(c.store);
                } else {
                    const file = await readList(id);
                    if (file === BROKEN) throw new Error(`팬픽 데이터 파일(${listFileName(id)})이 깨져서, 그 데이터가 쓰는 파일을 확인하지 못했어요.`);
                    if (file) fics = allFics(normalizeStore(file));
                }
                const own = [];
                for (const f of fics) {
                    if (!f?.workFile) continue;
                    named(f.workFile);
                    if (candWorks.has(f.id)) own.push(f.workFile);   // a copy of a work some candidate has: its chapters may be that one's
                }
                await inBatches(own, 6, async (name) => { for (const ch of await readHead(name)) named(ch); });
            }));
        }
        return kept;
    };
    const kept = await protect(keep);
    const offered = [];
    for (const [id, x] of info) {
        if (kept.has(id)) continue;
        const fics = x.file ? allFics(normalizeStore(x.file)) : [];
        offered.push({
            id,
            files: x.files.map(f => f.name),
            parts: x.files.map(f => ({ name: f.name, size: f.size, mtime: f.mtime })),   // each file (for what is left after a partial delete)
            bytes: x.files.reduce((a, f) => a + f.size, 0),
            mtime: x.newest,
            chat: x.ownerKey ? x.ownerKey.slice(x.ownerKey.indexOf('|') + 1) : String(x.file?.chatId ?? ''),
            owner: x.ownerKey ? ownerOf(x.ownerKey) : null,
            titles: fics.map(f => String(f.title ?? '').trim()).filter(Boolean),
            count: x.file ? fics.length : new Set(x.files.map(f => workOfFile(f.name)).filter(Boolean)).size,
        });
    }
    offered.sort((a, b) => b.mtime - a.mtime);
    if (!deleting) return { offered, deletable: [], recent };

    // 3. deleting: what the user leaves (unchecked, or not shown at all) stays, as does whatever changed since it was
    //    shown (other files, or a file written since) — and what they name stays with them
    const unchanged = (x) => {
        const was = deleting.get(x.id);
        return !!was && was.mtime === x.mtime && was.files.length === x.files.length && x.files.every(n => was.files.includes(n));
    };
    const going = new Set(offered.filter(unchanged).map(x => x.id));
    const stays = await protect([...kept, ...offered.filter(x => !going.has(x.id)).map(x => x.id)]);
    return { offered, deletable: [...going].filter(id => !stays.has(id)), recent };
}

/**
 * Data no chat uses any more, offered for deleting. First every piece of data that stays is settled: data a chat file
 * points to or this page holds, data changed in the last minutes, and data whose own chat is still on the server (it
 * lost its pointer). Then whatever the data that stays still names stays too, as far as it goes: works' own files and
 * the chapter files their own files name (a branch whose copy was not finished keeps naming the files of the chat it
 * was made from, see adoptOrCopy). The rest is offered. A file that is there but can't be read stops the whole look.
 * `step` is told what it does; `busyKey`: the chat a task is running for. Resolves with { items: [{ id, files, bytes,
 * mtime, chat, owner, titles, count }], recent } (recent: data left out for now because it changed a moment ago).
 */
export async function findOrphanData(step = () => {}, busyKey = null) {
    const r = await scanData(step, busyKey);
    return { items: r.offered, recent: r.recent };
}

/** Runs `fn` while holding the save locks of all these data (a save of any of them in another tab of this browser waits). */
function withSaveLocks(ids, fn) {
    if (!ids.length) return fn();
    return withSaveLock(ids[0], () => withSaveLocks(ids.slice(1), fn));
}

/**
 * Deletes the files of data found by findOrphanData (`items`: the ones the user picked, as they were shown). Right
 * before, while holding the save locks of that data, the whole look runs again: what is no longer offered, what changed
 * since it was shown, and what anything left in place (also the data the user did not pick) still names is left alone.
 * Resolves with { removed, failed, done, partial, stayed, left, recent } (done: ids of the picked data deleted whole;
 * partial: deleted in part (some files could not be); stayed: not deleted whole; left and recent: the list as it is
 * now, without what was deleted).
 */
export async function deleteOrphanData(items, busyKey = null, step = () => {}) {
    const ids = [...new Set(items.map(x => x.id))].sort();
    return withSaveLocks(ids, async () => {
        const fresh = await scanData(step, busyKey, new Map(items.map(x => [x.id, x])));
        const go = new Set(fresh.deletable);
        const out = { removed: 0, failed: 0, done: [], partial: [], stayed: [], left: [], recent: fresh.recent };
        step('지우는 중');
        const gone = new Map();   // id → files removed
        for (const it of fresh.offered) {
            if (!go.has(it.id)) continue;
            const list = listFileName(it.id);
            const names = it.files.filter(n => storeOfFile(n) === it.id);
            const removed = new Set();
            gone.set(it.id, removed);
            let ok = true;
            const remove = async (name) => {
                if (await deleteFile(name)) { out.removed++; removed.add(name); } else { out.failed++; ok = false; }
            };
            // works and chapters first, the list last: what is left after a stop half-way is found again the next time
            await inBatches(names.filter(n => n !== list), 6, remove);
            if (ok && names.includes(list)) await remove(list);
            if (ok) out.done.push(it.id); else out.partial.push(it.id);
        }
        out.stayed = ids.filter(id => !out.done.includes(id));
        // the list as it is now: data deleted only in part shows the files it still has (so that it can be picked again
        // as it is, once the server lets them go)
        out.left = fresh.offered.filter(x => !out.done.includes(x.id)).map((x) => {
            const removed = gone.get(x.id);
            if (!removed?.size) return x;
            const parts = x.parts.filter(f => !removed.has(f.name));
            return { ...x, parts, files: parts.map(f => f.name), bytes: parts.reduce((a, f) => a + f.size, 0), mtime: Math.max(0, ...parts.map(f => f.mtime)) };
        });
        return out;
    });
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

const rawList = (v) => (Array.isArray(v) ? v : (typeof v === 'string' && v.trim() ? v.split(/[,，、]/) : []));
/** A tag (or a name in a list) without "#"; `kind`: cut to that length limit (see capText), '' for none. */
const cleanTag = (x, kind = '') => {
    const t = String(x ?? '').replace(/^#+/, '').trim();
    return kind ? capText(t, kind).trim() : t;
};

/**
 * Tags and their translations, kept index by index: an empty translation stays (the tag is already in the reading
 * language). Translations that don't line up with the tags (another number of them) are dropped.
 */
function tagPairs(tagsIn, trIn, limited = true) {
    const raw = rawList(tagsIn);
    const rawTr = rawList(trIn);
    const aligned = rawTr.length === raw.length;
    const kind = limited ? 'tag' : '';
    let pairs = raw.map((t, i) => ({ tag: cleanTag(t, kind), tr: aligned ? cleanTag(rawTr[i], kind) : '' })).filter(x => x.tag);
    if (limited) pairs = capCount(pairs, 'tags');
    const tags = pairs.map(x => x.tag);
    const tagsTr = aligned && pairs.some(x => x.tr) ? pairs.map(x => x.tr) : [];
    return { tags, tagsTr };
}

/**
 * A list of names or labels (an array, or a string separated by commas). `limits`: [length kind of one, count kind]
 * to cut to (see capText), or none.
 */
const strList = (v, limits = null) => {
    const list = rawList(v).map(x => cleanTag(x, limits?.[0] ?? '')).filter(Boolean);
    return limits ? capCount(list, limits[1]) : list;
};
const REL_LIMITS = ['tag', 'relationships'];
const CHAR_LIMITS = ['character', 'characters'];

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

/**
 * A listing from a reply of the model (or a file). `limited`: the user's length limits apply (a new listing); off
 * for a work put back from an exported file, which keeps everything it had.
 */
export function normFic(o, site, mode, lang, trLang, { limited = true } = {}) {
    o = o && typeof o === 'object' ? o : {};
    const field = (v, kind) => (limited ? capText(String(v ?? '').trim(), kind) : String(v ?? '')).trim();
    const summary = (v) => field(v, 'summary');
    const rating = RATINGS.includes(String(o.rating ?? '').toUpperCase()) ? String(o.rating).toUpperCase() : 'NR';
    let warnings = [...new Set(strList(o.warnings).map(w => w.toLowerCase()).filter(w => WARNINGS.includes(w)))];
    if (warnings.length > 1) warnings = warnings.filter(w => w !== 'none');
    if (!warnings.length) warnings = ['none'];
    const status = STATUSES.includes(o.status) ? o.status : 'complete';
    const kind = o.kind === 'series' ? 'series' : 'oneshot';
    let chapters = Math.max(1, nonNeg(o.chapters) || 1);
    let total = nonNeg(o.total);
    if (kind === 'oneshot') { chapters = 1; total = 1; }
    if (status === 'complete' && kind === 'series') total = Math.max(total, chapters);
    if (total && total < chapters) total = chapters;
    const { tags, tagsTr } = tagPairs(o.tags, o.tags_tr, limited);
    const f = {
        id: randomId(),
        site,
        mode,
        lang: lang || '',
        trLang: trLang || '',
        at: Date.now(),
        title: field(o.title, 'title'),
        title_tr: field(o.title_tr, 'title'),
        author: field(o.author, 'author') || 'anonymous',
        summary: summary(o.summary),
        summary_tr: summary(o.summary_tr),
        fandom: field(o.fandom, 'fandom'),
        rating,
        warnings,
        category: [...new Set(strList(o.category).filter(x => CATEGORIES.includes(x)))],
        relationships: strList(o.relationships, limited ? REL_LIMITS : null),
        characters: strList(o.characters, limited ? CHAR_LIMITS : null),
        tags,
        tags_tr: tagsTr,
        series: field(o.series, 'fandom'),
        genre: field(o.genre, 'genre'),
        kind,
        chapters,
        total,
        status,
        length: nonNeg(o.length),
        paid: o.paid === true || o.paid === 'true',
        popularity: clampInt(o.popularity, 1, 5, 3),
    };
    if (LOCK_SITES.has(site)) {
        // pictBLand: the password the work is locked with, the author's hint, and what the reader did
        Object.assign(f, {
            password: field(o.password, 'tag'),
            // the same answer in other languages (the chat's, the listing's): any of them opens the work too
            password_alts: strList(o.password_alts, limited ? ['tag', 'tags'] : null),
            pass_hint: field(o.pass_hint, 'title'),
            pass_hint_tr: field(o.pass_hint_tr, 'title'),
            lock: o.lock === true,
            unlocked: o.unlocked === true,
            followers: o.followers === true,
        });
        if (!f.password) f.lock = false;   // nothing to open it with
        f.password_alts = f.password_alts.filter(a => a !== f.password);
    }
    if (!f.length) f.length = Math.round(chapters * (site === 'ao3' ? rnd(1500, 4000) : rnd(3000, 8000)));
    f.stats = makeStats(f);
    return f;
}

export function findFic(id) {
    const st = getChatStore();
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
        chapterChars: clampInt(d.chapterChars, 1, Number.MAX_SAFE_INTEGER, 5000),
        partChars: clampInt(d.partChars, 1, Number.MAX_SAFE_INTEGER, 2000),
        commentCount: clampInt(d.commentCount, 1, Number.MAX_SAFE_INTEGER, 6),
        plot: '',
        aiChars: false,      // the outline also decides each chapter's length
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

/** A chapter length as typed or as the model gave it: a whole number of characters, 0 = not set. */
export function chapterCharsValue(v) {
    const n = Math.round(Number(String(v ?? '').replace(/[^\d.]/g, '')));
    return Number.isFinite(n) && n > 0 ? Math.min(n, Number.MAX_SAFE_INTEGER) : 0;
}

/** Length of chapter `ci`: the one its outline row gives (decided by the model or typed), else the setup's. */
export function chapterSize(w, ci) {
    return chapterCharsValue(w?.outline?.[ci]?.chars) || w.setup.chapterChars;
}

/** Does any outline row give its own length? */
export function outlineHasChars(w) {
    return !!w?.outline?.some(x => chapterCharsValue(x?.chars));
}

/**
 * How much the next part of a chapter asks for (`written` = characters it has so far, `size` = the chapter's length),
 * and whether it ends the chapter.
 */
export function nextPart(setup, written, size = setup.chapterChars, limit = limitOf('part')) {
    // one part is never asked to be longer than the user's limit for a part (⚙ 설정 → 길이 제한; 0 = none), so the
    // chapter is split into parts of that size and ends with the part that brings it within reach of its length
    const per = limit > 0 ? Math.min(setup.partChars, limit) : setup.partChars;
    const remaining = size - written;
    const last = remaining <= per * 1.25;
    const target = Math.max(1, last ? Math.max(remaining, Math.round(per * 0.5)) : per);
    return { last, target: limit > 0 ? Math.min(target, limit) : target };
}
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

export const str = (v) => String(v ?? '');

/** A work's setup, notes, chapters and comments with every field checked (from a file of any version). Nothing in it is
 * shortened: the user's length limits only apply where text is typed or made (see capText). */
export function cleanWork(w) {
    if (!w || typeof w !== 'object') return null;
    const st = w.setup && typeof w.setup === 'object' ? w.setup : {};
    const setup = {
        kind: st.kind === 'oneshot' ? 'oneshot' : 'series',
        total: clampInt(st.total, 1, Number.MAX_SAFE_INTEGER, 1),
        status: STATUSES.includes(st.status) ? st.status : 'complete',
        chapterChars: clampInt(st.chapterChars, 1, Number.MAX_SAFE_INTEGER, 5000),
        partChars: clampInt(st.partChars, 1, Number.MAX_SAFE_INTEGER, 2000),
        commentCount: clampInt(st.commentCount, 1, Number.MAX_SAFE_INTEGER, 6),
        plot: str(st.plot),
        aiChars: st.aiChars === true,
    };
    if (setup.kind === 'oneshot') setup.total = 1;
    const outline = (Array.isArray(w.outline) ? w.outline : []).filter(x => x && typeof x === 'object')
        .map((x) => {
            const row = { title: str(x.title), title_tr: str(x.title_tr), plan: str(x.plan) };
            const chars = chapterCharsValue(x.chars);
            if (chars) row.chars = chars;
            return row;
        });
    const chapters = (Array.isArray(w.chapters) ? w.chapters : []).map((ch) => {
        if (!ch || typeof ch !== 'object') return { parts: [], done: false, comments: [] };
        const parts = (Array.isArray(ch.parts) ? ch.parts : []).filter(p => p && typeof p.text === 'string' && p.text.trim()).map(p => ({
            text: str(p.text),
            recap: str(p.recap),
            at: Number(p.at) || Date.now(),
            ...(typeof p.text_tr === 'string' && p.text_tr ? { text_tr: str(p.text_tr), trLang: str(p.trLang) } : {}),
        }));
        const comments = (Array.isArray(ch.comments) ? ch.comments : []).filter(x => x && typeof x.body === 'string' && x.body.trim());
        return {
            parts,
            done: ch.done === true && parts.length > 0,
            comments: comments.map((x, k) => {
                const r = Number(x.reply_to);
                return {
                    author: str(x.author) || 'Guest',
                    body: str(x.body),
                    body_tr: str(x.body_tr),
                    reply_to: Number.isInteger(r) && r >= 0 && r < k ? r : -1,
                    time: str(x.time),
                    trLang: x.body_tr ? str(x.trLang) : '',
                };
            }),
        };
    });
    return { setup, brief: str(w.brief), outline, chapters, rev: 0 };
}

// ---------------------------------------------------------------------------
// Edits by hand
// ---------------------------------------------------------------------------
/** A listing's fields as the listing editor shows them (tags one per line, "tag = translation"). */
// ---- passwords (pictBLand) ---------------------------------------------------------------------
/**
 * Does what the reader typed open the work? The password or the same answer in another language (password_alts);
 * full-/half-width forms, case and spaces are not told apart.
 */
export function passwordMatches(f, typed) {
    const norm = (v) => String(v ?? '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const t = norm(typed);
    if (!norm(f?.password) || !t) return false;
    return [f.password, ...(Array.isArray(f.password_alts) ? f.password_alts : [])].some(a => norm(a) === t);
}

/** Is the work shut until its password is given? */
export const isLocked = (f) => !!(f?.lock && f.password && !f.unlocked);

export function listingDraft(f) {
    const hasTr = !!(f.title_tr || f.summary_tr || f.pass_hint_tr || f.tags_tr?.some(Boolean));
    const d = {
        title: f.title ?? '',
        author: f.author ?? '',
        fandom: f.fandom ?? '',
        summary: f.summary ?? '',
        tags: (f.tags ?? []).map((t, i) => (hasTr && f.tags_tr?.[i] ? `${t} = ${f.tags_tr[i]}` : t)).join('\n'),
        relationships: (f.relationships ?? []).join(', '),
        characters: (f.characters ?? []).join(', '),
        series: f.series ?? '',
        genre: f.genre ?? '',
        rating: f.rating ?? 'NR',
    };
    if (hasTr) Object.assign(d, { title_tr: f.title_tr ?? '', summary_tr: f.summary_tr ?? '' });
    if (LOCK_SITES.has(f.site)) {
        Object.assign(d, { password: f.password ?? '', password_alts: (f.password_alts ?? []).join(', '), pass_hint: f.pass_hint ?? '' });
        if (hasTr) d.pass_hint_tr = f.pass_hint_tr ?? '';
    }
    return d;
}

/** Tag lines → [{ tag, tr }]: one tag per line ("tag = translation"); a line without "=" may list tags with commas. */
function parseTagLines(text) {
    const out = [];
    for (const line of String(text ?? '').split('\n')) {
        const l = line.trim();
        if (!l) continue;
        const eq = l.indexOf('=');
        if (eq > 0) out.push({ tag: l.slice(0, eq), tr: l.slice(eq + 1) });
        else for (const t of l.split(/[,，、]/)) out.push({ tag: t, tr: '' });
    }
    return capCount(out.map(x => ({ tag: cleanTag(x.tag, 'tag'), tr: cleanTag(x.tr, 'tag') })).filter(x => x.tag), 'tags');
}

/** Puts the listing editor's fields in. Returns a problem, or ''. */
export function editListing(f, d) {
    // a field left as it was keeps what it had, even when it is longer than a limit set since (see capText)
    const was = listingDraft(f);
    const same = (key) => d[key] === was[key];
    const field = (v, kind) => capText(String(v ?? '').trim(), kind).trim();
    const title = same('title') ? f.title : field(d.title, 'title');
    if (!String(title ?? '').trim()) return '제목을 비울 수는 없어요.';
    f.title = title;
    if (!same('author')) f.author = field(d.author, 'author') || f.author;
    if (!same('fandom')) f.fandom = field(d.fandom, 'fandom');
    if (!same('summary')) f.summary = capText(String(d.summary ?? '').trim(), 'summary').trim();
    if (!same('series')) f.series = field(d.series, 'fandom');
    if (!same('genre')) f.genre = field(d.genre, 'genre');
    if (RATINGS.includes(d.rating)) f.rating = d.rating;
    if (!same('relationships')) f.relationships = strList(d.relationships, REL_LIMITS);
    if (!same('characters')) f.characters = strList(d.characters, CHAR_LIMITS);
    const hasTr = 'title_tr' in d;
    if (!same('tags') || hasTr !== ('title_tr' in was)) {
        const tags = parseTagLines(d.tags);
        f.tags = tags.map(x => x.tag);
        f.tags_tr = hasTr && tags.some(x => x.tr) ? tags.map(x => x.tr) : [];
    }
    if (hasTr) {
        if (!same('title_tr')) f.title_tr = field(d.title_tr, 'title');
        if (!same('summary_tr')) f.summary_tr = capText(String(d.summary_tr ?? '').trim(), 'summary').trim();
    }
    if ('password' in d) {
        if (!same('password')) f.password = field(d.password, 'tag');
        if (!same('password_alts')) f.password_alts = strList(d.password_alts, ['tag', 'tags']).filter(a => a !== f.password);
        if (!same('pass_hint')) f.pass_hint = field(d.pass_hint, 'title');
        if ('pass_hint_tr' in d && !same('pass_hint_tr')) f.pass_hint_tr = field(d.pass_hint_tr, 'title');
        if (!f.password) f.lock = false;   // nothing to open it with any more
    }
    return '';
}

/** Puts an edited part of the text in (fields left as they were keep what they had). Returns a problem, or ''. */
export function editPart(p, d) {
    const text = String(d.text ?? '').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) return '본문을 비울 수는 없어요. 이 부분을 없애려면 "이 부분 지우기"를 눌러 주세요.';
    if (d.text !== p.text) p.text = capText(text, 'part');
    if (d.recap !== (p.recap ?? '')) p.recap = capText(String(d.recap ?? '').trim(), 'recap').trim();
    if ('text_tr' in d && d.text_tr !== (p.text_tr ?? '')) {
        const tr = String(d.text_tr ?? '').trim();
        if (tr) p.text_tr = capText(tr, 'partTr');
        else { delete p.text_tr; p.trLang = ''; }
    }
    return '';
}

/** Puts an edited comment in (fields left as they were keep what they had). Returns a problem, or ''. */
export function editComment(x, d) {
    const body = String(d.body ?? '').trim();
    if (!body) return '댓글을 비울 수는 없어요. 없애려면 댓글의 ✕를 눌러 주세요.';
    if (d.body !== x.body) x.body = capText(body, 'comment');
    if (d.author !== x.author) x.author = capText(String(d.author ?? '').trim(), 'author').trim() || x.author;
    if ('body_tr' in d && d.body_tr !== (x.body_tr ?? '')) {
        const tr = String(d.body_tr ?? '').trim();
        x.body_tr = capText(tr, 'comment');
        if (!tr) x.trLang = '';
    }
    return '';
}

/** Takes comment k out of a chapter: replies to it become comments of their own, later numbers move up. */
export function removeComment(ch, k) {
    if (!ch?.comments?.[k]) return;
    ch.comments.splice(k, 1);
    for (const x of ch.comments) {
        if (x.reply_to === k) x.reply_to = -1;
        else if (x.reply_to > k) x.reply_to--;
    }
}

/** Takes part i out of a chapter (a chapter left without text is no longer finished). */
export function removePart(ch, i) {
    if (!ch?.parts?.[i]) return;
    ch.parts.splice(i, 1);
    if (!ch.parts.length) ch.done = false;
}
