// Generation: request pieces, tasks (one at a time, can be stopped), listings, works, comments, translation
import {
    FOLLOWERS_SHARE,
    LANG_LABEL,
    langCode,
    LOCK_SHARE,
    LOCK_SITES,
    MODULE,
    SAFETY_RULE,
    sameLanguage,
    SITES,
} from './config.js';
import {
    capText,
    chatKey,
    clampInt,
    ctx,
    esc,
    getSettings,
    limitOf,
    resolvedLanguage,
    resolvedTranslation,
    truncate,
} from './core.js';
import { hooks, listPages, taskState, ui } from './state.js';
import { extractJson, salvageArray, stripThinking } from './parse.js';
import { bannedPhrasesBlock, buildContextBlock, buildPresetMessages, P } from './gather.js';
import {
    chapterCharsValue,
    chapterOf,
    chapterSize,
    charCount,
    dataHandle,
    ensureStore,
    ficAlive,
    ficLanguage,
    getChatStore,
    handleIsOpen,
    handleStore,
    markChapter,
    nextPart,
    normFic,
    notesLanguage,
    outlineHasChars,
    RATING_TEXT,
    saveChatStoreNow,
    saveChatStoreSoon,
    syncListing,
    WARNING_TEXT,
    warnNotSaved,
} from './store.js';
import { callModel } from './connect.js';

function languageBlock(site, fixed, translation, sameCall) {
    const vars = { site: SITES[site].name };
    const parts = [];
    if (!fixed) {
        parts.push(P('language_native', { ...vars, language: SITES[site].lang }));
    } else {
        parts.push(P('language_fixed', { ...vars, language: fixed }));
        const native = SITES[site].code;
        if (langCode(fixed) !== native) parts.push(P('language_foreign', { ...vars, language: fixed, native: LANG_LABEL[native] }));
    }
    parts.push(translation && sameCall ? P('translation_same', { translation }) : 'Leave "title_tr", "summary_tr" and "tags_tr" empty.');
    return parts.join('\n');
}


// ---------------------------------------------------------------------------
// Request pieces shared by every generation
// ---------------------------------------------------------------------------
function chatNames() {
    const c = ctx();
    return { char: c.name2 || 'Character', user: c.name1 || 'User' };
}

/** Names and site of a request (a running task keeps the names of the chat it was started in). */
function baseVars(site) {
    return { ...(busy?.names ?? chatNames()), site: SITES[site]?.name ?? site };
}

/** 추가 지시 (per mode), 주변 인물 (현실 모드), 넣지 않을 것, Slop-killer 금지어, fixed content rules. */
async function ruleBlocks(mode, vars) {
    const s = getSettings();
    const out = [];
    const extra = String((mode === 'real' ? s.extraReal : s.extraWork) ?? '').trim();
    if (extra) out.push(`<extra_instructions>\n${extra}\n</extra_instructions>`);
    if (mode === 'real' && s.mentionScope !== 'all') out.push(`<mention_scope>\n${P(`mention_${s.mentionScope}`, vars)}\n</mention_scope>`);
    if (mode === 'real' && s.realKnowledge) out.push(`<what_people_know>\n${P('knowledge_real', vars)}\n</what_people_know>`);
    const items = String(s.excludeContent ?? '').trim();
    if (items) out.push(`<excluded_content>\n${P('exclude_content', { ...vars, items })}\n</excluded_content>`);
    const banned = await fromTaskChat('banned', bannedPhrasesBlock);
    if (banned) out.push(banned);
    out.push(`<content_rules>\n${SAFETY_RULE}\n</content_rules>`);
    return out;
}

/**
 * Messages of a request. Extension prompt mode: the item's own role prompt as the system message.
 * Preset prompt mode: the picked preset toggles in its place (before / after the request, as the preset orders them).
 */
async function assembleMessages(systemKey, vars, userParts) {
    const s = getSettings();
    const preset = await fromTaskChat('preset', buildPresetMessages);
    const messages = [...preset.before];
    if (s.promptMode !== 'preset') messages.push({ role: 'system', content: P(systemKey, vars) });
    messages.push({ role: 'user', content: userParts.filter(Boolean).join('\n\n') });
    messages.push(...preset.after);
    messages.push(...tailMessage(vars));
    return messages;
}

const tails = new WeakSet();   // 맨 밑 프롬프트 messages: they stay last, also when a request is retried

/**
 * 맨 밑 프롬프트: the last message of a request (user or assistant role), as a list of 0 or 1 messages. Only in
 * extension prompt mode (in preset mode the preset's own toggles close the request), and only when on and not empty.
 */
function tailMessage(vars = {}) {
    const s = getSettings();
    if (!s.tailEnabled || s.promptMode === 'preset') return [];
    const text = P('tail', vars).trim();
    if (!text) return [];
    const msg = { role: s.tailRole === 'assistant' ? 'assistant' : 'user', content: text };
    tails.add(msg);
    return [msg];
}

/**
 * Material a task reads from the chat it was started in (story, memory, world info, preset toggles with their
 * macros and variables, Slop-killer phrases): read once, while that chat is open and the same from start to end of
 * the reading, then kept for the task's later requests. When another chat is opened meanwhile, the task stops
 * instead of mixing in the other chat's material.
 */
async function fromTaskChat(key, read) {
    const b = busy;
    if (!b) return read();
    if (b.snap.has(key)) return b.snap.get(key);
    const switches = taskState.switches;
    if (chatKey() !== b.chatId) throw codedError('context-away');
    const value = await read();
    if (chatKey() !== b.chatId || taskState.switches !== switches) throw codedError('context-away');
    b.snap.set(key, value);
    return value;
}

/** Connection used for a separate translation: the translation connection, or the generation connection when that is "같이". */
function translationConnection() {
    const s = getSettings();
    if (!s.translateConn) return { conn: s.profileId, model: '' };
    if (s.translateConn === 'main') return { conn: '', model: s.translateModel };
    return { conn: s.translateConn, model: s.translateModel };
}

// ---------------------------------------------------------------------------
// Tasks: one at a time, can be stopped, results dropped when the chat changed meanwhile
// ---------------------------------------------------------------------------
export let busy = null;      // { controller, chatId (see chatKey), what, label, site, mode, ficId, data, names }
export const FAIL_TITLE = {
    list: '목록을 만들지 못했어요',
    translate: '번역하지 못했어요',
    brief: '원작 자료를 정리하지 못했어요',
    outline: '개요를 만들지 못했어요',
    part: '본문을 쓰지 못했어요',
    comments: '댓글을 만들지 못했어요',
    trtext: '본문을 번역하지 못했어요',
    trcomments: '댓글을 번역하지 못했어요',
};

function setBusyLabel(label) {
    if (!busy) return;
    busy.label = label;
    hooks.renderBar();
    hooks.rerenderView();
}

const DONE_TITLE = {
    list: '목록을 다 만들었어요',
    translate: '번역을 마쳤어요',
    brief: '원작 자료 요약을 다 만들었어요',
    outline: '개요를 다 만들었어요',
    part: '본문을 다 썼어요',
    comments: '댓글을 다 만들었어요',
    trtext: '본문 번역을 마쳤어요',
    trcomments: '댓글 번역을 마쳤어요',
};

/**
 * Runs one task at a time. It keeps going when the panel is closed or another chat is opened: its results go into
 * (and are saved with) the chat it was started in. Only 중지 stops it.
 */
async function runTask(what, label, extra, fn) {
    if (busy) return false;
    const chatId = chatKey();
    if (!chatId) { toastr.warning('먼저 채팅을 열어 주세요.'); return false; }
    const controller = new AbortController();
    busy = { controller, chatId, what, label, ...extra, data: null, names: chatNames(), snap: new Map() };
    taskState.names = busy.names;
    taskState.chat = chatId;
    hooks.renderBar();
    hooks.rerenderView();
    let ok = false;
    try {
        await ensureStore();
        if (chatKey() !== chatId) throw chatChangedError();   // another chat was opened before its data was even read
        const data = dataHandle();
        if (!data) throw chatChangedError();
        busy.data = data;
        // `same()`: results may still be put in (throws when that chat's fanfic data was deleted meanwhile)
        const same = () => {
            if (data.dead) throw codedError('data-gone');
            return true;
        };
        await fn(controller.signal, same);
        ok = await saveChatStoreNow(data);
        const away = !handleIsOpen(data);
        if (!ok) {
            if (away) toastr.warning('결과는 만들었지만 아직 저장하지 못했어요. 그 채팅을 다시 열면 다시 저장해요.', FAIL_TITLE[what] ?? '', { timeOut: 10000 });
            else warnNotSaved(data);
        } else if (away) {
            toastr.success('작업을 시작한 채팅으로 돌아가면 볼 수 있어요.', DONE_TITLE[what] ?? '다 만들었어요', { timeOut: 8000 });
        }
    } catch (e) {
        if (e?.name === 'AbortError') toastr.info('멈췄어요.');
        else if (e?.code === 'chat-changed') toastr.warning('시작하자마자 채팅이 바뀌어서 만들지 않았어요.');
        else if (e?.code === 'data-gone') toastr.warning('만드는 동안 그 채팅의 팬픽 데이터가 지워져서 결과를 버렸어요.');
        else if (e?.code === 'context-away') toastr.warning('그 채팅의 내용(채팅·기억·월드 인포·변수)을 읽어야 하는데 다른 채팅이 열려 있어서, 두 채팅의 내용이 섞이지 않게 멈췄어요. 그 채팅으로 돌아가서 다시 눌러 주세요.', '', { timeOut: 10000 });
        else if (e?.code === 'work-gone') toastr.warning('만드는 동안 작품이 지워져서 결과를 버렸어요.');
        else if (e?.code === 'work-edited') toastr.warning('만드는 동안 이 작품의 설정·요약·개요가 바뀌어서 결과를 넣지 않았어요. 다시 눌러 주세요.', '', { timeOut: 8000 });
        else {
            console.error(`[${MODULE}] ${what} failed`, e);
            toastr.error(esc(e?.message ?? e), FAIL_TITLE[what] ?? '만들지 못했어요', { timeOut: 8000 });
        }
    } finally {
        busy = null;
        taskState.names = null;
        taskState.chat = null;
        hooks.renderBar();
        hooks.rerenderView();
    }
    return ok;
}

/** Saves the data of the running task's chat a moment later. */
function saveSoon() {
    saveChatStoreSoon(busy?.data ?? undefined);
}

/** The lists of the running task's chat. */
function taskStore() {
    return handleStore(busy?.data) ?? getChatStore();
}

function chatChangedError() {
    const e = new Error('chat changed');
    e.code = 'chat-changed';
    return e;
}

function codedError(code) {
    const e = new Error(code);
    e.code = code;
    return e;
}

// ---------------------------------------------------------------------------
// Replies checked before use: one more request when a reply can't be read; the raw reply is kept for diagnosis
// ---------------------------------------------------------------------------
const RETRY_NOTE = 'Your previous reply could not be used: it was empty or not in the required format. Reply again, following the required output format exactly, with nothing before or after it.';
let lastBadReply = null;   // { what, at, error, raw, failed } — also printed to the browser console

/** The reply of the last request that failed after its retry (shown with 응답 원문 in the bar), or null. */
export function failedReply() {
    return lastBadReply?.failed && !lastBadReply.seen ? lastBadReply : null;
}

export function markFailedReplySeen() {
    if (lastBadReply) lastBadReply.seen = true;
}

class ReplyError extends Error {}

/** For read functions: the reply is not usable (worth asking once more). */
function badReply(message) {
    return new ReplyError(message);
}

/**
 * Sends `messages` and hands the reply to `read`, which returns what is needed or throws. A reply that can't be read
 * (ReplyError, broken JSON) is asked for once more; when the second one fails too, the error says what was wrong
 * and the raw reply stays in the console (F12) and in lastBadReply.
 */
async function requestChecked(what, messages, signal, conn, model, tokens, read) {
    const label = busy?.label;
    for (let attempt = 0; ; attempt++) {
        const note = { role: 'user', content: RETRY_NOTE };
        const tailLast = tails.has(messages.at(-1));
        const msgs = !attempt ? messages
            : tailLast ? [...messages.slice(0, -1), note, messages.at(-1)] : [...messages, note];
        const info = {};
        const raw = await callModel(msgs, signal, conn, model, tokens, info);
        if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
        try {
            const out = read(String(raw ?? ''), info);
            if (attempt && label) setBusyLabel(label);
            return out;
        } catch (e) {
            if (!(e instanceof ReplyError) && !(e instanceof SyntaxError) && !/JSON/.test(String(e?.message))) throw e;
            lastBadReply = { what, at: Date.now(), error: String(e?.message ?? e), raw: String(raw ?? '') };
            console.warn(`[${MODULE}] reply of "${what}" could not be used (try ${attempt + 1}): ${lastBadReply.error}\n--- raw reply ---\n${lastBadReply.raw}`);
            if (attempt >= 1) {
                lastBadReply.failed = true;
                const snippet = truncate(stripThinking(raw).replace(/\s+/g, ' ').trim(), 120) || '(빈 응답)';
                throw new Error(`${lastBadReply.error} 두 번 요청했지만 쓸 수 있는 응답이 오지 않았어요. 응답 원문은 위의 "응답 원문" 버튼(또는 브라우저 콘솔)에서 볼 수 있어요. 응답 앞부분: ${snippet}`);
            }
            if (label) setBusyLabel(`${label} · 응답을 읽지 못해 한 번 더 요청하는 중`);
        }
    }
}

/** JSON of a reply; when it is cut off, the complete items of the array under `key` (null when there are none). */
function readJsonOrSalvage(raw, key) {
    try {
        return { json: extractJson(raw), salvaged: false };
    } catch (e) {
        const items = salvageArray(raw, key);
        if (!items.length) throw badReply(e?.message || '응답의 JSON 형식이 깨졌어요.');
        return { json: { [key]: items }, salvaged: true };
    }
}

// ---------------------------------------------------------------------------
// Listings
// ---------------------------------------------------------------------------
async function buildListRequest(site, mode, count, topic) {
    const s = getSettings();
    const st = taskStore();
    const vars = { ...baseVars(site), count, unit: SITES[site].unit };
    const lang = resolvedLanguage();
    const translation = resolvedTranslation();
    const sameCall = !!translation && !s.translateConn;
    const story = await fromTaskChat('story', buildContextBlock);

    let modeText;
    if (mode === 'work') {
        const known = st.fandom?.trim();
        const rule = known ? P('fandom_known', { fandom: known }) : P('fandom_new');
        modeText = P('mode_work', { ...vars, fandom_rule: rule });
    } else {
        modeText = P('mode_real', vars);
    }
    const existing = (st.lists[site] ?? []).filter(f => f.mode === mode).slice(0, 40).map(f => `- "${f.title}" by ${f.author}`);

    const messages = await assembleMessages('system_list', vars, [
        `<story_context>\n${story}\n</story_context>`,
        `<task>\n${modeText}\n\n${P('task', vars)}\n</task>`,
        `<site_style>\n${P(`site_${site}`, vars)}${LOCK_SITES.has(site) ? `\n${P('password_rule', vars)}` : ''}\n</site_style>`,
        existing.length ? `<already_listed>\n${P('existing', vars)}\n${existing.join('\n')}\n</already_listed>` : '',
        topic ? `<user_request>\n${P('topic', { ...vars, topic })}\n</user_request>` : '',
        `<language>\n${languageBlock(site, lang, translation, sameCall)}\n</language>`,
        ...(await ruleBlocks(mode, vars)),
        P('format', vars),
    ]);
    return { messages, lang: lang ?? '', translation, sameCall };
}

export function generateList() {
    const s = getSettings();
    const site = ui.selSite;
    const mode = ui.selMode;
    const count = clampInt(s.listCount, 1, 15, 5);
    const topic = ui.topicText.trim();
    return runTask('list', '목록 만드는 중', { site, mode }, async (signal, same) => {
        const req = await buildListRequest(site, mode, count, topic);
        const { json, arr, salvaged } = await requestChecked('list', req.messages, signal, s.profileId, '', 0, (raw) => {
            const got = readJsonOrSalvage(raw, 'fics');
            const j = got.json;
            const list = Array.isArray(j) ? j : (Array.isArray(j?.fics) ? j.fics : (Array.isArray(j?.works) ? j.works : null));
            if (!list?.length) throw badReply('응답에서 팬픽 목록("fics")을 찾지 못했어요.');
            if (!list.some(o => o && typeof o === 'object' && String(o.title ?? '').trim())) throw badReply('응답에 제목이 있는 작품이 없었어요.');
            return { json: j, arr: list, salvaged: got.salvaged };
        });
        if (salvaged) toastr.info('응답이 중간에 끊겨서, 완성된 작품만 가져왔어요.');
        if (!same()) throw chatChangedError();
        // nothing to translate when the list is already in the reading language
        const noNeed = !!req.translation && sameLanguage(req.translation, req.lang || SITES[site].lang);
        const made = arr.map((o) => {
            const f = normFic(o, site, mode, req.lang, '');
            // the listing as stored: one translation per tag (empty where the tag already is in the reading language)
            const tagsDone = !f.tags.length || f.tags_tr.length === f.tags.length || noTagTranslation(o);
            if (req.translation && (noNeed || (req.sameCall && translatedInReply(o) && tagsDone))) f.trLang = req.translation;
            return f;
        }).filter(f => f.title);
        if (LOCK_SITES.has(site)) lockSome(made, site);
        const st = taskStore();
        const fandom = String(json?.fandom ?? '').trim();
        if (mode === 'work' && !st.fandom && fandom) st.fandom = capText(fandom, 'fandom');
        st.lists[site] = [...made, ...(st.lists[site] ?? [])];
        if (handleIsOpen(busy?.data)) listPages.set(`${site}:${mode}`, 1);
        if (!(await saveChatStoreNow(busy?.data ?? undefined)) && busy?.data && handleIsOpen(busy.data)) warnNotSaved(busy.data);
        hooks.rerenderView();
        const untranslated = made.filter(f => f.trLang !== req.translation);
        if (req.translation && !req.sameCall && untranslated.length) {
            setBusyLabel('번역 중');
            await translateFicFields(untranslated, req.translation, signal, same);
        }
    });
}

/**
 * Most works of pictBLand are locked, some are for followers only. Which ones is decided here, not by the
 * model: of the works that got a password, that share of every list made (picked at random) is locked.
 */
function lockSome(fics, site) {
    const withPass = fics.filter(f => f.password);
    for (let i = withPass.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [withPass[i], withPass[j]] = [withPass[j], withPass[i]];
    }
    const n = Math.round(withPass.length * LOCK_SHARE);
    withPass.forEach((f, i) => { f.lock = i < n; });
    for (const f of fics) f.followers = Math.random() < (FOLLOWERS_SHARE[site] ?? 0);
}

/**
 * Did a listing in the reply come with every translation field: the title's, the summary's (when it has one) and one
 * tag translation per tag? (An empty field is allowed: the prompt asks for that when the original already is in the
 * reading language.) A listing missing any of them stays untranslated and shows up in 번역 N.
 */
function translatedInReply(o) {
    if (!o || typeof o.title_tr !== 'string') return false;
    if (String(o.summary ?? '').trim() && typeof o.summary_tr !== 'string') return false;
    if (String(o.pass_hint ?? '').trim() && typeof o.pass_hint_tr !== 'string') return false;
    const tags = Array.isArray(o.tags) ? o.tags : (typeof o.tags === 'string' && o.tags.trim() ? o.tags.split(/[,，、]/) : []);
    if (tags.length && (!Array.isArray(o.tags_tr) || o.tags_tr.length !== tags.length)) return false;
    return true;
}

/** The reply gave a translation entry for every tag, and all of them empty (every tag already in the reading language). */
function noTagTranslation(o) {
    return Array.isArray(o?.tags_tr) && o.tags_tr.length > 0 && o.tags_tr.every(x => !String(x ?? '').trim());
}

/** Translates [{ text }] with the translate prompt; returns the translations in the same order ('' = keep the original). */
async function translateTexts(texts, translation, signal) {
    const out = [];
    const { conn, model } = translationConnection();
    for (let i = 0; i < texts.length; i += 60) {
        const chunk = texts.slice(i, i + 60);
        const items = chunk.map((text, id) => ({ id, text }));
        const messages = [
            { role: 'system', content: P('translate_system') },
            { role: 'user', content: `${P('translate', { translation })}\n\n${JSON.stringify({ items })}` },
            ...tailMessage({ translation }),
        ];
        const got = await requestChecked('translate', messages, signal, conn, model, 0, (raw) => {
            const { json } = readJsonOrSalvage(raw, 'items');
            const items = Array.isArray(json?.items) ? json.items : (Array.isArray(json) ? json : []);
            if (!items.some(x => x && typeof x.text === 'string')) throw badReply('번역 응답에서 결과("items")를 찾지 못했어요.');
            return items;
        });
        const byId = new Map(got.filter(x => x && typeof x.text === 'string').map(x => [Number(x.id), x.text.trim()]));
        chunk.forEach((_, k) => out.push(byId.has(k) ? byId.get(k) : null));
    }
    return out;   // null = this text was missing from the reply
}

async function translateFicFields(fics, translation, signal, same) {
    for (let i = 0; i < fics.length; i += 8) {
        const batch = fics.slice(i, i + 8);
        const texts = [];
        const where = [];
        for (const f of batch) {
            texts.push(f.title); where.push([f, 'title']);
            if (f.summary) { texts.push(f.summary); where.push([f, 'summary']); }
            if (f.pass_hint) { texts.push(f.pass_hint); where.push([f, 'pass_hint']); }
            f.tags.forEach((t, k) => { texts.push(t); where.push([f, 'tag', k]); });
        }
        const tr = await translateTexts(texts, translation, signal);
        if (!same()) throw chatChangedError();
        const missing = new Set();
        for (const f of batch) f.tags_tr = f.tags.map((_, k) => (f.trLang === translation ? f.tags_tr?.[k] ?? '' : ''));
        where.forEach(([f, field, k], n) => {
            if (tr[n] === null) { missing.add(f); return; }
            const t = tr[n];
            if (field === 'title') f.title_tr = capText(t, 'title');
            else if (field === 'summary') f.summary_tr = capText(t, 'summary');
            else if (field === 'pass_hint') f.pass_hint_tr = capText(t, 'title');
            else f.tags_tr[k] = capText(t, 'tag');
        });
        for (const f of batch) {
            if (!f.tags_tr.some(Boolean)) f.tags_tr = [];
            // only a work whose every field came back counts as translated; the rest stays in the 번역 N count
            f.trLang = missing.has(f) ? '' : translation;
        }
        if (missing.size) toastr.warning(`${missing.size}편은 번역이 일부 빠져서, 번역 버튼으로 다시 번역할 수 있게 남겨 뒀어요.`);
        saveSoon();
        hooks.rerenderView();
    }
}

/** The 번역 N button: every untranslated work of the open site and mode. */
export function translateListed() {
    const translation = resolvedTranslation();
    if (!translation) { toastr.info('번역할 언어를 먼저 골라 주세요 (⚙ 설정 → 언어·번역).'); return; }
    const site = ui.selSite;
    const mode = ui.selMode;
    const pool = (getChatStore()?.lists[site] ?? []).filter(f => f.mode === mode && f.trLang !== translation);
    if (!pool.length) return;
    return runTask('translate', '번역 중', { site, mode }, (signal, same) => translateFicFields(pool, translation, signal, same));
}

// ---------------------------------------------------------------------------
// Works: setup, canon brief, outline, chapters written part by part, comments, translation
// ---------------------------------------------------------------------------


function workBlock(f) {
    const w = f.work;
    const st = w.setup;
    const shape = st.kind === 'oneshot'
        ? 'A one-shot (a single chapter)'
        : `${st.total} chapter(s), ${st.status === 'complete' ? 'complete' : st.status === 'ongoing' ? 'still being updated' : 'abandoned: the author stopped after these chapters'}`;
    const lines = [
        `Site: ${SITES[f.site].name}`,
        `Title: ${f.title}`,
        `Author (pen name): ${f.author}`,
        f.fandom ? `Fandom: ${f.fandom}` : '',
        `Rating: ${RATING_TEXT[f.rating]}`,
        `Warnings: ${f.warnings.map(x => WARNING_TEXT[x]).join(', ')}`,
        f.category.length ? `Category: ${f.category.join(', ')}` : '',
        f.relationships.length ? `Relationships: ${f.relationships.join(', ')}` : '',
        f.characters.length ? `Characters: ${f.characters.join(', ')}` : '',
        f.tags.length ? `Tags: ${f.tags.join(', ')}` : '',
        f.series ? `Series: ${f.series}` : '',
        f.genre ? `Genre: ${f.genre}` : '',
        f.summary ? `Summary: ${f.summary}` : '',
        `Shape: ${shape}`,
        outlineHasChars(w)
            ? 'Chapter lengths differ: each chapter\'s length is given in <outline>.'
            : `Each chapter is about ${st.chapterChars} characters long.`,
    ];
    return `<work>\n${lines.filter(Boolean).join('\n')}\n</work>`;
}

function plotBlock(f) {
    const plot = String(f.work.setup.plot ?? '').trim();
    return plot ? `<plot_notes>\nThe user's notes on how the story should go (they may be written in any language; follow their intent):\n${plot}\n</plot_notes>` : '';
}

function outlineBlock(f, current = -1) {
    const o = f.work.outline;
    if (!o.length) return '';
    const len = (c) => (chapterCharsValue(c.chars) ? ` (about ${chapterCharsValue(c.chars)} characters)` : '');
    return `<outline>\n${o.map((c, i) => `Chapter ${i + 1}${c.title ? `: ${c.title}` : ''}${len(c)}${i === current ? ' (THIS CHAPTER)' : ''}\n${c.plan || '(no plan)'}`).join('\n\n')}\n</outline>`;
}

/**
 * What the model is told about the listing's length when it decides the chapter lengths: the listing's own figure
 * (words on AO3, characters elsewhere) and the average per chapter in characters.
 */
function lengthVars(f) {
    const unit = SITES[f.site]?.unit ?? 'characters';
    const chapters = Math.max(1, Number(f.chapters) || 1);
    const total = Number(f.length) || 0;
    // words → characters: about 5.5 per English word (with its space)
    const chars = unit === 'words' ? total * 5.5 : total;
    const per = chapterCharsValue(chars / chapters) || f.work.setup.chapterChars;
    return { length: `${total.toLocaleString('en-US')} ${unit}`, chapters, per };
}

function partRecap(p) {
    return p.recap || `(…${truncate(String(p.text ?? '').slice(-300), 300)})`;
}

function previousChaptersBlock(f, ci) {
    const w = f.work;
    const lines = [];
    for (let i = 0; i < ci; i++) {
        const ch = w.chapters[i];
        const recap = (ch?.parts ?? []).map(partRecap).join(' ');
        const plan = w.outline[i]?.plan;
        lines.push(`Chapter ${i + 1}${w.outline[i]?.title ? `: ${w.outline[i].title}` : ''} — ${recap || (plan ? `(not written; planned) ${plan}` : '(not written)')}`);
    }
    return lines.length ? `<previous_chapters>\n${lines.join('\n')}\n</previous_chapters>` : '';
}

function chapterSoFarBlock(parts) {
    if (!parts.length) return '<chapter_so_far>\n(nothing written yet)\n</chapter_so_far>';
    const earlier = parts.slice(0, -1).map(partRecap).join(' ');
    const last = String(parts.at(-1).text ?? '');
    const tail = last.length > 1800 ? `…${last.slice(-1800)}` : last;
    return `<chapter_so_far>\n${earlier ? `Earlier in this chapter: ${earlier}\n\n` : ''}The chapter so far ends with:\n${tail}\n</chapter_so_far>`;
}

async function workCommon(f) {
    const vars = { ...baseVars(f.site), author: f.author };
    return {
        vars,
        canon: `<canon>\n${f.work.brief}\n</canon>`,
        mode: `<about_the_work>\n${P(f.mode === 'real' ? 'work_mode_real' : 'work_mode_work', vars)}\n</about_the_work>`,
        rules: await ruleBlocks(f.mode, vars),
    };
}

/** Canon brief: the chat (and memory / world info) condensed once per work, then reused by every request of it. */
export async function makeBrief(f, signal, same) {
    // how long the notes are asked to be (⚙ 설정 → 길이 제한; 0 = no length given)
    const max = Math.max(0, Math.floor(Number(getSettings().briefChars) || 0));
    const vars = { ...baseVars(f.site), notes_language: notesLanguage(), max: max || '', length_rule: max ? P('brief_length', { max }) : '' };
    const story = await fromTaskChat('story', buildContextBlock);
    const messages = await assembleMessages('system_brief', vars, [
        `<story_context>\n${story}\n</story_context>`,
        workBlock(f),
        plotBlock(f),
        `<task>\n${P('brief_task', vars)}${f.mode === 'real' && getSettings().realKnowledge ? `\n${P('brief_real', vars)}` : ''}\n</task>`,
        `<content_rules>\n${SAFETY_RULE}\n</content_rules>`,
    ]);
    const text = await requestChecked('brief', messages, signal, getSettings().profileId, '', 0, (raw) => {
        const t = stripThinking(raw).replace(/^```\w*\n?|```$/g, '').trim();
        if (!t) throw badReply('원작 자료 요약이 비어 있었어요.');
        return t;
    });
    if (!same()) throw chatChangedError();
    f.work.brief = capText(text, 'brief');
    saveSoon();
}

async function ensureBrief(f, signal, same) {
    if (f.work.brief.trim()) return;
    setBusyLabel('원작 자료 정리 중');
    await makeBrief(f, signal, same);
    hooks.rerenderView();
}

export async function makeOutline(f, { addOne = false } = {}, signal, same) {
    const w = f.work;
    await ensureBrief(f, signal, same);
    setBusyLabel('개요 만드는 중');
    const c = await workCommon(f);
    const st = w.setup;
    const translation = resolvedTranslation();
    const language = ficLanguage(f);
    const n = w.outline.length + 1;
    const shape = addOne ? P('outline_add', { ...c.vars, n }) : P(`outline_${st.status}`, { ...c.vars, total: st.total });
    const trRule = translation && !sameLanguage(translation, language)
        ? `Fill "title_tr" with a natural ${translation} translation of each title.`
        : 'Leave "title_tr" empty.';
    const aiChars = st.aiChars === true;
    const messages = await assembleMessages('system_write', c.vars, [
        c.canon,
        workBlock(f),
        c.mode,
        plotBlock(f),
        addOne ? outlineBlock(f) : '',
        `<task>\n${P('outline_task', { ...c.vars, shape, language, notes_language: notesLanguage() })}${aiChars ? `\n${P('outline_chars', { ...c.vars, ...lengthVars(f) })}` : ''}\n</task>`,
        ...c.rules,
        P('outline_format', { ...c.vars, title_tr_rule: trRule }),
        aiChars ? 'Every chapter object also has "chars": the chapter\'s length in characters, as a number.' : '',
    ]);
    const rows = await requestChecked('outline', messages, signal, getSettings().profileId, '', 0, (raw) => {
        const { json } = readJsonOrSalvage(raw, 'chapters');
        const arr = Array.isArray(json) ? json : json?.chapters;
        if (!Array.isArray(arr)) throw badReply('개요 응답 형식이 맞지 않아요 ("chapters" 목록이 없어요).');
        const got = arr.filter(x => x && typeof x === 'object').map((x) => {
            const row = {
                title: capText(String(x?.title ?? '').trim(), 'chapterTitle'),
                title_tr: capText(String(x?.title_tr ?? '').trim(), 'chapterTitle'),
                plan: capText(String(x?.plan ?? '').trim(), 'plan'),
            };
            const chars = aiChars ? chapterCharsValue(x?.chars ?? x?.characters ?? x?.length) : 0;
            if (chars) row.chars = chars;
            return row;
        }).filter(x => x.title || x.plan);
        if (!got.length) throw badReply('응답에서 개요를 찾지 못했어요.');
        return got;
    });
    if (aiChars && !rows.some(x => x.chars)) toastr.info('AI가 화별 글자 수를 정하지 않아서, 회별 분량을 그대로 써요. 개요의 글자 수 칸에 직접 적을 수도 있어요.', '', { timeOut: 8000 });
    if (!same()) throw chatChangedError();
    if (addOne) {
        w.outline.push(rows[0]);
        if (st.total < w.outline.length) { st.total = w.outline.length; syncListing(f); }
    } else {
        w.outline = rows.slice(0, st.total);
    }
    saveSoon();
}

const CUT_REASONS = new Set(['length', 'max_tokens', 'max_output_tokens', 'model_length']);

/**
 * Was a passage cut off by the token limit? The reply says so where the connection passes it on (OpenAI-style APIs,
 * most profiles). Where it doesn't (main API, Claude and Gemini through SillyTavern), a passage counts as cut off when
 * its closing </recap> is missing and it stops in the middle of a sentence (or the <recap> line itself is unfinished).
 */
function cutOff(raw, info) {
    const reason = String(info?.finish ?? '').toLowerCase();
    if (reason) return CUT_REASONS.has(reason);
    const text = stripThinking(raw).replace(/```\s*$/, '').trim();
    if (/<\/recap>/i.test(text)) return false;
    if (/<recap>/i.test(text)) return true;
    return !/[.!?。！？…‥"'”’」』）)\]〉》~♡♥☆★*—―-]$/.test(text);
}

function splitRecap(raw) {
    let text = stripThinking(raw).replace(/^```\w*\n?/, '').replace(/```\s*$/, '');
    let recap = '';
    const m = /<recap>([\s\S]*?)(?:<\/recap>|$)/i.exec(text);
    if (m) {
        recap = capText(m[1].trim(), 'recap');
        text = text.slice(0, m.index);
    }
    return { text: text.replace(/\n{3,}/g, '\n\n').trim(), recap };
}

/** Writes the next part of a chapter (or writes the last part again). */
export async function writePart(f, ci, { redo = false } = {}, signal, same) {
    const w = f.work;
    const st = w.setup;
    await ensureBrief(f, signal, same);
    setBusyLabel('쓰는 중');
    const ch = chapterOf(w, ci);
    const before = redo ? ch.parts.slice(0, -1) : ch.parts;
    const written = before.reduce((a, p) => a + charCount(p.text), 0);
    // with a length limit for one part (⚙ 설정 → 길이 제한), parts are at most that long (see nextPart)
    const partLimit = limitOf('part');
    const { last: isLast, target } = nextPart(st, written, chapterSize(w, ci), partLimit);
    const language = ficLanguage(f);
    const n = ci + 1;
    const c = await workCommon(f);
    const cjk = ['ko', 'ja', 'zh'].includes(langCode(language));
    const words = cjk ? '' : ` (roughly ${Math.round(target / 5.5)} words)`;
    const finalChapter = n >= st.total;
    const ending = !isLast ? P('write_mid', c.vars) : finalChapter ? P(`write_end_${st.status}`, { ...c.vars, n }) : P('write_end_next', { ...c.vars, n });
    const messages = await assembleMessages('system_write', c.vars, [
        c.canon,
        workBlock(f),
        c.mode,
        plotBlock(f),
        outlineBlock(f, ci),
        previousChaptersBlock(f, ci),
        chapterSoFarBlock(before),
        `<task>\n${P('write_task', { ...c.vars, n, chars: target, words })}\n${ending}\n</task>`,
        ...c.rules,
        P('write_format', { ...c.vars, language }),
    ]);
    const { text, recap, cut } = await requestChecked('part', messages, signal, getSettings().profileId, '', Math.ceil(target * 2) + 800, (raw, info) => {
        const got = splitRecap(raw);
        if (!got.text) throw badReply('응답에 본문이 없었어요.');
        return { ...got, cut: cutOff(raw, info) };
    });
    if (!same()) throw chatChangedError();
    // longer than the user's limit: what is kept is the start, so the chapter does not end there, and the reply's
    // summary (which covers the part left out) gives way to the end of the text kept (see partRecap)
    const kept = capText(text, 'part');
    const trimmed = kept.length < text.length;
    const part = { text: kept, recap: trimmed ? '' : recap, at: Date.now() };
    if (redo && ch.parts.length) ch.parts[ch.parts.length - 1] = part;
    else ch.parts.push(part);
    // a reply cut off by the token limit, or far shorter than asked for, does not end the chapter: it stays open
    // (이어 쓰기 / 여기서 끝내기)
    const short = charCount(kept) < target * 0.4;
    ch.done = isLast && !short && !cut && !trimmed;
    if (trimmed) toastr.info(`응답이 본문 한 부분 길이 제한(${partLimit}자)보다 길어서 앞부분만 저장했어요. 이 화는 끝내지 않고 열어 뒀어요.`, '', { timeOut: 10000 });
    else if (cut) toastr.info(`응답이 최대 응답 토큰에 닿아 중간에 끊겼어요.${isLast ? ' 이 화를 끝내지 않고 열어 뒀으니 이어 쓰거나 "여기서 이 화 끝내기"를 눌러 주세요.' : ''} 자주 끊기면 설정의 최대 응답 토큰을 늘려 주세요.`, '', { timeOut: 10000 });
    else if (isLast && short) toastr.info('이번 부분이 요청한 분량보다 많이 짧아서, 이 화를 끝내지 않고 열어 뒀어요. 이어 쓰거나 "여기서 이 화 끝내기"를 눌러 주세요.', '', { timeOut: 8000 });
    markChapter(f, ci);
    saveSoon();
}

function commentsBlock(comments) {
    if (!comments.length) return '<comments>\n(no comments yet)\n</comments>';
    return `<comments>\n${comments.map((x, i) => `[c${i}]${x.reply_to >= 0 ? ` (reply to c${x.reply_to})` : ''} ${x.author}: ${x.body}`).join('\n')}\n</comments>`;
}

export async function makeComments(f, ci, signal, same) {
    const s = getSettings();
    const w = f.work;
    const st = w.setup;
    const ch = chapterOf(w, ci);
    if (!ch.parts.length) throw new Error('이 화에 아직 본문이 없어요. 먼저 본문을 써 주세요.');
    const n = ci + 1;
    const c = await workCommon(f);
    const language = ficLanguage(f);
    const translation = resolvedTranslation();
    const sameCall = !!translation && !s.translateConn && !sameLanguage(translation, language);
    const count = clampInt(st.commentCount, 1, 30, 6);
    const notes = [];
    // ending / last-update reactions only once the last chapter is actually finished
    if (n >= st.total && ch.done && st.status === 'complete') notes.push(P('comments_complete', c.vars));
    if (n >= st.total && ch.done && st.status === 'abandoned') notes.push(P('comments_abandoned', c.vars));
    const recap = ch.parts.map(partRecap).join(' ');
    const last = String(ch.parts.at(-1).text ?? '');
    const chapter = `<chapter>\nChapter ${n} of ${st.total}${w.outline[ci]?.title ? `: ${w.outline[ci].title}` : ''}\nWhat happens: ${recap}\nHow it ends:\n${last.length > 1500 ? `…${last.slice(-1500)}` : last}\n</chapter>`;
    const messages = await assembleMessages('system_comments', c.vars, [
        workBlock(f),
        c.mode,
        chapter,
        commentsBlock(ch.comments),
        `<task>\n${P('comments_task', { ...c.vars, count, n, language })}${notes.length ? `\n${notes.join('\n')}` : ''}\n</task>`,
        `<site_style>\n${P(`comments_${f.site}`, c.vars)}\n</site_style>`,
        ...c.rules,
        P('comments_format', { ...c.vars, next: ch.comments.length, tr_rule: sameCall ? P('translate_comments_same', { translation }) : 'Leave "body_tr" empty.' }),
    ]);
    const arr = await requestChecked('comments', messages, signal, s.profileId, '', 0, (raw) => {
        const { json } = readJsonOrSalvage(raw, 'comments');
        const got = Array.isArray(json) ? json : json?.comments;
        if (!Array.isArray(got)) throw badReply('댓글 응답 형식이 맞지 않아요 ("comments" 목록이 없어요).');
        if (!got.some(x => x && typeof x === 'object' && String(x.body ?? '').trim())) throw badReply('응답에서 댓글을 찾지 못했어요.');
        return got;
    });
    if (!same()) throw chatChangedError();
    const startAt = ch.comments.length;
    // number of each reply comment [c(startAt + k)] → its place once empty ones are dropped
    const kept = new Map();
    const made = [];
    arr.forEach((x, k) => {
        const body = capText(String(x?.body ?? '').trim(), 'comment');
        if (!x || typeof x !== 'object' || !body) return;
        const r = Number(x.reply_to);
        let reply = -1;
        if (Number.isInteger(r) && r >= 0) {
            if (r < startAt) reply = r;                                  // an existing comment
            else if (kept.has(r)) reply = kept.get(r);                   // an earlier new one that was kept
        }
        kept.set(startAt + k, startAt + made.length);
        made.push({
            author: capText(String(x.author ?? '').trim(), 'author') || 'Guest',
            body,
            body_tr: sameCall ? capText(String(x.body_tr ?? '').trim(), 'comment') : '',
            reply_to: reply,
            time: String(x.time ?? '').trim(),
            trLang: sameCall && typeof x.body_tr === 'string' ? translation : '',
        });
    });
    if (!made.length) throw new Error('응답에서 댓글을 찾지 못했어요.');
    ch.comments.push(...made);
    markChapter(f, ci);
    saveSoon();
    if (translation && !sameCall && !sameLanguage(translation, language)) {
        hooks.rerenderView();
        setBusyLabel('댓글 번역 중');
        const tr = await translateTexts(made.map(x => x.body), translation, signal);
        if (!same()) throw chatChangedError();
        made.forEach((x, k) => {
            if (tr[k] === null) return;   // missing from the reply: shown in the original
            x.body_tr = capText(tr[k], 'comment');
            x.trLang = translation;
        });
        markChapter(f, ci);
        saveSoon();
    }
}

/** Translates the parts of a chapter that have no translation in the reading language yet. */
export async function translateChapter(f, ci, signal, same) {
    const translation = resolvedTranslation();
    const ch = chapterOf(f.work, ci);
    const { conn, model } = translationConnection();
    const todo = ch.parts.filter(p => p.trLang !== translation);
    for (const p of todo) {
        const messages = [
            { role: 'system', content: P('translate_system') },
            { role: 'user', content: `<passage>\n${p.text}\n</passage>\n\n${P('translate_text', { translation })}` },
            ...tailMessage({ translation }),
        ];
        const text = await requestChecked('trtext', messages, signal, conn, model, Math.ceil(charCount(p.text) * 2.2) + 400, (raw) => {
            const t = stripThinking(raw).replace(/^```\w*\n?|```\s*$/g, '').replace(/<\/?passage>/gi, '').trim();
            if (!t) throw badReply('번역 결과가 비어 있었어요.');
            return t;
        });
        if (!same()) throw chatChangedError();
        p.text_tr = capText(text, 'partTr');
        p.trLang = translation;
        markChapter(f, ci);
        saveSoon();
        hooks.rerenderView();
    }
}

/** Translates the comments of a chapter that have no translation in the reading language yet. */
export async function translateComments(f, ci, signal, same) {
    const translation = resolvedTranslation();
    if (!translation) return;
    const ch = chapterOf(f.work, ci);
    const todo = ch.comments.filter(x => x.trLang !== translation);
    if (!todo.length) return;
    const tr = await translateTexts(todo.map(x => x.body), translation, signal);
    if (!same()) throw chatChangedError();
    let missing = 0;
    todo.forEach((x, k) => {
        if (tr[k] === null) { missing++; return; }
        x.body_tr = capText(tr[k], 'comment');
        x.trLang = translation;
    });
    if (missing) toastr.warning(`댓글 ${missing}개는 번역이 빠져서 원문으로 남겨 뒀어요. 다시 누르면 그것만 번역해요.`);
    markChapter(f, ci);
    saveSoon();
}

/**
 * A task on one work. Its results are only put in while the chat is the same, the work still exists and its setup,
 * canon brief and outline were not changed by the user meanwhile (those fields are locked while it runs).
 */
export function workTask(f, what, label, fn) {
    const rev = Number(f.work?.rev) || 0;
    return runTask(what, label, { ficId: f.id, site: f.site, mode: f.mode }, (signal, same) => fn(signal, () => {
        same();
        if (!ficAlive(busy?.data, f)) throw codedError('work-gone');
        if ((Number(f.work?.rev) || 0) !== rev) throw codedError('work-edited');
        return true;
    }));
}
