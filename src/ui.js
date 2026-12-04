// Panel: overlay, bar, list, events, menu entries and start-up
import { DEFAULT_PROMPTS, defaultSettings, MODES, MODULE, SITES } from './config.js';
import { $id, capText, chatKey, clampInt, ctx, esc, getSettings, hasChat, resolvedTranslation, saveSettings } from './core.js';
import { hooks, listPages, secOpen, taskState, ui, workSecClosed, workSecOpen } from './state.js';
import { loadBookEntries, presetChoice, presetPicks, readPresetBlocks, WI_MODES } from './gather.js';
import {
    chapterCharsValue,
    chapterOf,
    deleteAllData,
    deleteOrphanData,
    discardLocalCopy,
    ensureStore,
    ficAlive,
    findFic,
    findOrphanData,
    flushChatStore,
    fmtBytes,
    forceSave,
    getChatStore,
    handleIsOpen,
    isLocked,
    loadWork,
    markChapter,
    newerLocalCopy,
    openHandle,
    passwordMatches,
    reloadFromServer,
    removeComment,
    removeFics,
    removePart,
    restoreLocalCopy,
    saveChatStoreNow,
    saveChatStoreSoon,
    saveConflict,
    saveFailed,
    startWorkAnew,
    STATUSES,
    storeError,
    storeState,
    syncListing,
    touchWork,
    unsavedChanges,
    warnNotSaved,
    workFileMissing,
    workOf,
    writtenChapters,
} from './store.js';
import { migrateApiKeys } from './secrets.js';
import { resolveConnection } from './connect.js';
import {
    busy,
    FAIL_TITLE,
    failedReply,
    generateList,
    makeBrief,
    makeComments,
    makeOutline,
    markFailedReplySeen,
    translateChapter,
    translateComments,
    translateListed,
    workTask,
    writePart,
} from './generate.js';
import { addImportedWork, exportWorkJson, exportWorkMarkdown, pickJsonFile, readWorkFile } from './backup.js';
import { PAGE_SIZE, pagerHtml, shown, SITE_PAGES } from './sites.js';
import {
    applyEditFic,
    applyEditing,
    editFicChanged,
    editingChanged,
    editingIndex,
    renderEditFic,
    resumeEditing,
    startEditComment,
    startEditFic,
    startEditPart,
} from './ui-edit.js';
import { briefReadHtml, fillWorkSection, outlineReadHtml, renderWork, renderWorkLower, scheduleWorkRedraw } from './ui-work.js';
import {
    confirmBox,
    loadModelsInto,
    memoryListHtml,
    onApiAction,
    onPromptAction,
    orphanDeleteLabel,
    readBox,
    renderOrphanBox,
    renderSettings,
    renderWorldInfo,
    rerenderSettingsKeepScroll,
    setBookPicks,
    syncApiFormKind,
    textBox,
    updateKeyNote,
    wiModeAfterPick,
} from './ui-settings.js';

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
function isOpen() {
    return $id('stff_overlay')?.classList.contains('open');
}

// ---- screen theme (⚙ 설정 → 화면) -----------------------------------------------------
const THEMES = ['theme', 'light', 'dark'];
const themeName = () => (THEMES.includes(getSettings().theme) ? getSettings().theme : 'theme');

function applyTheme() {
    const ov = $id('stff_overlay');
    if (!ov) return;
    for (const t of THEMES) ov.classList.toggle(`stff-t-${t}`, t === themeName());
}

function buildOverlay() {
    if ($id('stff_overlay')) return;
    const siteBtns = Object.entries(SITES).map(([id, si]) => `<button class="stff-site" data-site="${id}" aria-label="${esc(si.name)}">${esc(si.label)}</button>`).join('');
    document.body.insertAdjacentHTML('beforeend', `
    <div id="stff_overlay" class="stff-overlay stff-t-${themeName()}">
        <div class="stff-window" role="dialog" aria-modal="true" aria-label="깡깡 팬픽션" tabindex="-1">
            <div class="stff-top">
                <b class="stff-brand"><i class="fa-solid fa-book-open"></i> 팬픽</b>
                <div class="stff-sites">${siteBtns}</div>
                <div class="stff-topbtns">
                    <button data-act="settings" title="설정" aria-label="설정"><i class="fa-solid fa-gear"></i></button>
                    <button data-act="close" title="닫기" aria-label="닫기"><i class="fa-solid fa-xmark"></i></button>
                </div>
            </div>
            <div class="stff-bar" id="stff_bar"></div>
            <div class="stff-notice" id="stff_notice"></div>
            <div class="stff-body" id="stff_body"></div>
        </div>
    </div>`);
    const ov = $id('stff_overlay');
    ov.addEventListener('click', onClick);
    ov.addEventListener('change', onChange);
    ov.addEventListener('input', onInput);
    ov.addEventListener('keydown', onKeyDown);
    ov.addEventListener('pointerdown', onPointerDown, true);
    // <details> remember whether they are open across re-renders ('toggle' does not bubble)
    ov.addEventListener('toggle', (e) => {
        const d = e.target;
        if (d?.dataset?.sec) { if (d.open) secOpen.add(d.dataset.sec); else secOpen.delete(d.dataset.sec); }
        if (d?.dataset?.wsec) {
            if (d.open) { workSecOpen.add(d.dataset.wsec); workSecClosed.delete(d.dataset.wsec); fillWorkSection(d); }
            else { workSecOpen.delete(d.dataset.wsec); workSecClosed.add(d.dataset.wsec); }
        }
    }, true);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) ov.dataset.downOutside = '1'; else delete ov.dataset.downOutside; });
    ov.addEventListener('click', (e) => { if (e.target === ov && ov.dataset.downOutside) closePanel(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && isOpen() && !document.querySelector('.popup[open], dialog[open]')) closePanel(); });
}

function openPanel() {
    buildOverlay();
    const s = getSettings();
    ui.selSite = s.lastSite;
    ui.selMode = s.lastMode;
    if (ui.view !== 'work' || !findFic(ui.openFicId)) ui.view = 'list';
    if (!isOpen()) {
        const active = document.activeElement;
        ui.returnFocus = active && active !== document.body ? active : null;
    }
    $id('stff_overlay').classList.add('open');
    setPageInert(true);
    pushBackEntry();
    renderAll();
    $id('stff_overlay').querySelector('.stff-window')?.focus({ preventScroll: true });
    loadChatData();
}

/** Reads this chat's fanfic data if it is not loaded yet, then redraws (and offers a newer copy kept on this device). */
function loadChatData() {
    const chat = chatKey();
    if (!chat) return;
    const before = storeState();
    ensureStore().then(() => {
        if (chatKey() !== chat) return;
        if (before !== 'ready' && isOpen()) renderAll();
        checkLocalCopy();
    }, () => {
        if (isOpen() && chatKey() === chat) renderAll();
    });
}

function closePanel({ fromHistory = false } = {}) {
    if (!fromHistory && historyEntry) {
        // take our entry off the history again (its popstate finds historyEntry off and does nothing)
        historyEntry = false;
        try { history.back(); } catch { /* no history API */ }
    }
    $id('stff_overlay')?.classList.remove('open');
    ui.apiEdit = null;
    setPageInert(false);
    const back = ui.returnFocus;
    ui.returnFocus = null;
    if (back?.isConnected && typeof back.focus === 'function') back.focus({ preventScroll: true });
    else $id('extensionsMenuButton')?.focus?.({ preventScroll: true });
}

// ---- the phone's back button ------------------------------------------------------------
// On a phone, "back" would leave SillyTavern's page, and everything being made with it. While the panel is open, one
// history entry of ours sits on top: back goes one step back inside the panel (an editor closes, the work page goes
// to the list, the settings go to where they were opened from) and, on the list, closes the panel.
let historyEntry = false;

function pushBackEntry() {
    if (historyEntry) return;
    try {
        history.pushState({ stffPanel: true }, '');
        historyEntry = true;
    } catch { /* no history API */ }
}

function onPopState() {
    if (!historyEntry) return;
    historyEntry = false;
    if (!isOpen()) return;
    if (stepBack()) pushBackEntry();
    else closePanel({ fromHistory: true });
}

/** One step back inside the panel; false on the list (nowhere to go back to). */
function stepBack() {
    if (document.querySelector('.popup[open], dialog[open]')) return true;   // a question is open: answered first
    if (ui.editing) {
        if (editingChanged()) askDropDraft();
        else { ui.editing = null; renderWorkLower(); }
        return true;
    }
    if (ui.view === 'editfic') {
        if (editFicChanged()) askDropDraft();
        else closeEditFic();
        return true;
    }
    if (ui.view === 'wi') { ui.view = 'settings'; renderAll(); return true; }
    if (ui.view === 'settings') {
        ui.view = ui.backView === 'work' && findFic(ui.openFicId) ? 'work' : 'list';
        ui.apiEdit = null;
        renderAll();
        return true;
    }
    if (ui.view === 'work') { ui.view = 'list'; renderAll(); return true; }
    return false;
}

/** Back (or Esc) in an editor with changes: asks before they are thrown away. */
async function askDropDraft() {
    if (!(await confirmBox('고치던 내용을 저장하지 않고 닫을까요?'))) return;
    if (ui.editing) { ui.editing = null; renderWorkLower(); } else if (ui.view === 'editfic') closeEditFic();
}

/** While the panel is open the page behind it can't be reached with the keyboard or a screen reader. */
function setPageInert(on) {
    if (on) {
        if (ui.inerted.length) return;
        ui.inerted = [...document.body.children].filter(el => el.id !== 'stff_overlay' && !el.inert
            && !el.matches('script, style, link, dialog, .popup, #toast-container, [id^="toast"]'));
        for (const el of ui.inerted) el.inert = true;
    } else {
        for (const el of ui.inerted) el.inert = false;
        ui.inerted = [];
    }
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** Tab and Shift+Tab go round inside the panel. */
function trapTab(e) {
    const win = $id('stff_overlay')?.querySelector('.stff-window');
    if (!win) return;
    const items = [...win.querySelectorAll(FOCUSABLE)].filter(el => el.getClientRects().length && !el.closest('[inert], .stff-hide'));
    if (!items.length) { e.preventDefault(); win.focus(); return; }
    const first = items[0];
    const last = items.at(-1);
    const cur = document.activeElement;
    if (!win.contains(cur) || cur === win) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && cur === first) {
        e.preventDefault();
        last.focus();
    } else if (!e.shiftKey && cur === last) {
        e.preventDefault();
        first.focus();
    }
}

/** A copy of this chat's data kept on this device after a failed save, newer than the chat file: offered back. */
async function checkLocalCopy() {
    const chat = chatKey();
    const copy = await newerLocalCopy();
    if (chatKey() !== chat) return;
    const had = !!ui.localCopy;
    ui.localCopy = copy;
    if (isOpen() && (had || copy)) renderAll();
}

function renderAll() {
    if (!$id('stff_overlay')) return;
    document.querySelectorAll('#stff_overlay .stff-site').forEach(b => b.classList.toggle('on', b.dataset.site === ui.selSite && (ui.view === 'list' || ui.view === 'work')));
    renderBar();
    rerenderView();
}

/**
 * Redraw asked for by a running task (progress, results). The settings and world info views show none of it, and
 * drawing them again would take the focus out of a field that is being typed in.
 */
function rerenderForTask() {
    if (ui.view !== 'settings' && ui.view !== 'wi') { rerenderView(); return; }
    // the one control there that depends on a task running
    const del = $id('stff_body')?.querySelector('[data-act="data-delete-all"]');
    if (del) del.disabled = !!busy;
}

function rerenderView() {
    if (!isOpen()) return;
    if (ui.view === 'settings') renderSettings();
    else if (ui.view === 'wi') renderWorldInfo();
    else if (ui.view === 'work') renderWork();
    else if (ui.view === 'editfic') renderEditFic();
    else renderList();
}

function busyHtml() {
    const away = busy.chatId !== chatKey();
    return `<button class="stff-primary" data-act="stop"><i class="fa-solid fa-stop"></i> 중지</button><span class="stff-bar-info" role="status" ${away ? 'title="다른 채팅에서 시작한 작업이에요. 끝나면 그 채팅에 저장돼요."' : ''}><i class="fa-solid fa-spinner fa-spin"></i> ${esc(busy.label)}${away ? ' (다른 채팅)' : ''}</span>`;
}

/** Buttons shown in every view when needed: 저장 안 됨, 응답 원문 (a request failed), 원문/번역. */
function barExtrasHtml({ original = false } = {}) {
    const out = [];
    if (saveFailed()) out.push('<button class="stff-warn" data-act="save-retry" title="서버에 저장하지 못했어요. 눌러서 다시 저장해요."><i class="fa-solid fa-triangle-exclamation"></i> 저장 안 됨 · 다시 저장</button>');
    if (failedReply()) out.push('<button data-act="bad-reply" title="읽지 못한 응답의 원문을 봐요"><i class="fa-solid fa-file-circle-exclamation"></i> 응답 원문</button>');
    if (original && resolvedTranslation() && getSettings().trDisplay === 'replace') {
        out.push(`<button data-act="orig" class="${ui.showOriginal ? 'on' : ''}" aria-pressed="${ui.showOriginal}" title="번역 대신 원문으로 보기">원문</button>`);
    }
    return out.join('');
}

/** Offer of a newer copy kept on this device (after a failed save), above every view. */
function renderNotice() {
    const box = $id('stff_notice');
    if (!box) return;
    const copy = ui.localCopy;
    const when = copy ? esc(new Date(copy.at).toLocaleString()) : '';
    box.innerHTML = (saveConflict() ? `<div class="stff-banner" role="alert">
            <i class="fa-solid fa-code-compare"></i>
            <span>이 채팅의 팬픽 데이터가 다른 탭이나 기기에서 바뀌었어요. 그 내용을 덮어쓰지 않으려고 저장을 멈췄어요. 어느 쪽을 남길까요?</span>
            <button data-act="conflict-reload" title="다른 곳에서 바꾼 내용을 불러와요. 이 창의 내용은 이 기기에 남겨 둬서, 불러온 뒤에도 되돌리기로 고를 수 있어요.">서버 내용 불러오기</button>
            <button data-act="conflict-force" title="다른 곳에서 바꾼 내용은 사라져요.">이 창 내용으로 덮어쓰기</button>
        </div>` : '') + (copy ? `<div class="stff-banner" role="alert">
            <i class="fa-solid fa-life-ring"></i>
            <span>${copy.conflict
                ? `다른 탭이나 기기에서 바뀌어서 저장하지 않은, 이 기기의 팬픽 데이터가 있어요 (${when}). 되돌리면 지금 서버에 있는 내용 대신 이 데이터를 저장해요.`
                : `저장에 실패했을 때 이 기기에 남겨 둔 팬픽 데이터가 있어요 (${when}). 서버에 있는 것보다 새것이에요.`}</span>
            <button data-act="copy-restore">되돌리기</button>
            <button data-act="copy-discard">지우기</button>
        </div>` : '');
}

function renderBar() {
    renderNotice();
    const bar = $id('stff_bar');
    if (!bar) return;
    if (ui.view === 'editfic') {
        bar.innerHTML = `<button data-act="ef-cancel"><i class="fa-solid fa-arrow-left"></i> 돌아가기</button><span class="stff-bar-title">작품 정보 고치기</span><span class="stff-bar-gap"></span>${barExtrasHtml()}${busy ? busyHtml() : ''}`;
        return;
    }
    if (ui.view === 'settings' || ui.view === 'wi') {
        const title = ui.view === 'wi' ? '참고할 월드 인포 (이 채팅)' : '설정';
        bar.innerHTML = `<button data-act="${ui.view === 'wi' ? 'settings' : 'back'}"><i class="fa-solid fa-arrow-left"></i> 돌아가기</button><span class="stff-bar-title">${title}</span><span class="stff-bar-gap"></span>${barExtrasHtml()}${busy ? busyHtml() : ''}`;
        return;
    }
    if (ui.view === 'work') {
        const f = findFic(ui.openFicId);
        bar.innerHTML = `<button data-act="to-list"><i class="fa-solid fa-arrow-left"></i> 목록</button><span class="stff-bar-title stff-bar-work">${f ? shown(f, 'title') : ''}</span><span class="stff-bar-gap"></span>${barExtrasHtml({ original: true })}${busy ? busyHtml() : ''}`;
        return;
    }
    const s = getSettings();
    const st = hasChat() ? getChatStore() : null;
    const count = st ? (st.lists[ui.selSite] ?? []).filter(f => f.mode === ui.selMode).length : 0;
    const translation = resolvedTranslation();
    const untranslated = st && translation ? (st.lists[ui.selSite] ?? []).filter(f => f.mode === ui.selMode && f.trLang !== translation).length : 0;
    const counts = [3, 5, 8, 10, 15];
    const cur = clampInt(s.listCount, 1, 15, 5);
    if (!counts.includes(cur)) counts.push(cur);
    counts.sort((a, b) => a - b);
    bar.innerHTML = `
        <select id="stff_mode" title="${esc(MODES[ui.selMode].hint)}" aria-label="생성 모드">${Object.entries(MODES).map(([k, m]) => `<option value="${k}" ${k === ui.selMode ? 'selected' : ''}>${m.label}</option>`).join('')}</select>
        <select id="stff_count" title="한 번에 만들 작품 수" aria-label="한 번에 만들 작품 수">${counts.map(n => `<option value="${n}" ${n === cur ? 'selected' : ''}>${n}편</option>`).join('')}</select>
        <input id="stff_topic" type="text" aria-label="주제나 요청 (선택)" placeholder="주제/요청 (선택) — 예: 현대 AU 위주, 조연 커플링" value="${esc(ui.topicText)}">
        ${busy ? busyHtml() : `<button class="stff-primary" data-act="generate" ${hasChat() ? '' : 'disabled'}><i class="fa-solid fa-wand-magic-sparkles"></i> 목록 생성</button>`}
        ${!busy && untranslated ? `<button data-act="translate" title="번역 안 된 작품 ${untranslated}편 번역"><i class="fa-solid fa-language"></i> 번역 ${untranslated}</button>` : ''}
        <span class="stff-bar-info" title="${esc(MODES[ui.selMode].hint)}">${count}편</span>
        ${barExtrasHtml({ original: true })}
        <button data-act="import" title="내보낸 작품 가져오기 (JSON)" aria-label="내보낸 작품 가져오기" ${busy || !hasChat() ? 'disabled' : ''}><i class="fa-solid fa-file-import"></i></button>
        ${count && !busy ? '<button data-act="clear" title="이 사이트·모드의 목록 비우기" aria-label="이 사이트·모드의 목록 비우기"><i class="fa-solid fa-trash-can"></i></button>' : ''}`;
}

function renderList() {
    if (ui.view !== 'list') return;
    const body = $id('stff_body');
    if (!body) return;
    if (!hasChat()) {
        body.innerHTML = '<div class="stff-empty">채팅을 열면 그 채팅의 팬픽 목록이 여기에 나와요.</div>';
        return;
    }
    const state = storeState();
    if (state !== 'ready') {
        body.innerHTML = state === 'error'
            ? `<div class="stff-empty">이 채팅의 팬픽 데이터를 불러오지 못했어요.<br><small>${esc(storeError())}</small><br><br><button data-act="reload-store"><i class="fa-solid fa-rotate"></i> 다시 불러오기</button></div>`
            : '<div class="stff-empty"><i class="fa-solid fa-spinner fa-spin"></i> 불러오는 중…</div>';
        return;
    }
    const st = getChatStore();
    const all = (st.lists[ui.selSite] ?? []).filter(f => f.mode === ui.selMode);
    const key = `${ui.selSite}:${ui.selMode}`;
    const pages = Math.max(1, Math.ceil(all.length / PAGE_SIZE));
    const page = Math.min(Math.max(1, listPages.get(key) ?? 1), pages);
    listPages.set(key, page);
    const fics = all.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
    const loading = busy && busy.what === 'list' && busy.chatId === chatKey() && busy.site === ui.selSite && busy.mode === ui.selMode && page === 1
        ? `<div class="stff-loading"><i class="fa-solid fa-spinner fa-spin"></i> ${busy.label === '목록 만드는 중' ? '팬들이 글을 올리는 중…' : esc(busy.label)}</div>`
        : '';
    const empty = !all.length && !loading
        ? `<div class="stff-page-empty">아직 목록이 없어요.<br>위의 <b>목록 생성</b>을 누르면 ${esc(MODES[ui.selMode].hint)} 목록을 만들어요.<br><small>작품을 누르면 본문과 댓글을 만들 수 있어요.</small></div>`
        : '';
    const scroll = body.scrollTop;
    body.innerHTML = `<div class="stff-page stff-site-${ui.selSite}">${SITE_PAGES[ui.selSite](fics, st, loading + empty, all.length)}${pagerHtml(page, pages)}</div>`;
    body.scrollTop = scroll;
}

async function openWork(id) {
    const f = findFic(id);
    if (!f) return;
    if (f.workFile && !f.work) {
        try {
            await loadWork(f);
        } catch (e) {
            toastr.error(esc(e?.message ?? e), '본문을 불러오지 못했어요');
            return;
        }
        if (findFic(id) !== f || ui.view !== 'list') return;
        if (!f.work && workFileMissing(f)) {
            // the link to its file stays unless the user chooses to start it again
            const anew = await confirmBox(`"${f.title}"의 본문 파일을 서버에서 찾지 못했어요. 잠깐 서버에 닿지 않은 것일 수도 있어요.\n\n빈 상태로 새로 시작할까요? 취소하면 그대로 두고, 다음에 열 때 다시 찾아봐요.`);
            if (!anew || findFic(id) !== f || ui.view !== 'list') return;
            startWorkAnew(f);
        }
    }
    ui.openFicId = id;
    ui.editing = null;
    const w = workOf(f);
    ui.openChapter = 0;
    for (let i = 0; i < w.setup.total; i++) {
        if (!w.chapters[i]?.done) { ui.openChapter = i; break; }
    }
    // a part or comment that was being edited here when another chat was opened
    const kept = ui.drafts.get(chatKey());
    if (kept?.editing?.ficId === id) {
        ui.drafts.delete(chatKey());
        if (kept.editFic) ui.drafts.set(chatKey(), { editFic: kept.editFic });
        if (resumeEditing(f, kept.editing)) {
            ui.openChapter = kept.editing.ci;
            toastr.info('다른 채팅으로 가기 전에 고치던 내용을 다시 열었어요.');
        } else {
            textBox('이어서 고칠 수 없었던 내용', `고치던 부분이 그 사이 바뀌거나 지워져서 편집 창을 다시 열지 못했어요. 필요하면 아래 내용을 복사해 두세요.\n\n${Object.values(kept.editing.draft).join('\n\n')}`);
        }
    }
    ui.view = 'work';
    renderAll();
    $id('stff_body').scrollTop = 0;
    // chapter files that could not be found when the work was read are looked for again
    loadWork(f).then(() => { if (ui.view === 'work' && ui.openFicId === id) renderWork(); }, () => {});
}


// ---- work page actions ----------------------------------------------------------------
async function onWorkAction(act, el) {
    const f = findFic(ui.openFicId);
    if (!f) return;
    const w = workOf(f);
    const ci = Math.min(Math.max(0, ui.openChapter), w.setup.total - 1);
    // after a question: still the same chat and the work still there (another chat may have been opened meanwhile)
    const h = openHandle();
    const stillHere = () => {
        if (!handleIsOpen(h) || !ficAlive(h, f)) { toastr.warning('묻는 동안 다른 채팅이 열렸거나 작품이 지워져서 하지 않았어요.'); return false; }
        if (busy?.ficId === f.id) { toastr.info('묻는 동안 이 작품을 만드는 작업이 시작돼서 하지 않았어요.'); return false; }
        return true;
    };
    switch (act) {
        case 'w-edit-part':
        case 'w-edit-cmt': {
            if (busy?.ficId === f.id) return;
            if (editingChanged() && (!(await confirmBox('고치던 내용을 저장하지 않고 닫을까요?')) || !stillHere())) return;
            const i = Number(el.dataset.i);
            if (act === 'w-edit-part') startEditPart(f, ci, i); else startEditComment(f, ci, i);
            renderWorkLower();
            $id('stff_wlower')?.querySelector('.stff-editor textarea')?.focus();
            return;
        }
        case 'ed-save': {
            const err = applyEditing(f);
            if (err) { toastr.warning(err); renderWorkLower(); return; }
            renderWorkLower();
            renderBar();
            toastr.success('고쳤어요.');
            return;
        }
        case 'ed-cancel':
            if (editingChanged() && !(await confirmBox('고치던 내용을 저장하지 않고 닫을까요?'))) return;
            ui.editing = null;
            renderWorkLower();
            return;
        case 'ed-del-part': {
            const idx = editingIndex(f);
            if (idx < 0 || busy?.ficId === f.id) return;
            if (!(await confirmBox('이 부분을 지울까요? 되돌릴 수 없어요.')) || !stillHere() || !ui.editing) return;
            const at = editingIndex(f);
            if (at < 0) return;
            removePart(chapterOf(w, ui.editing.ci), at);
            markChapter(f, ui.editing.ci);
            ui.editing = null;
            touchWork(f);
            saveChatStoreSoon();
            renderWork();
            return;
        }
        case 'w-del-cmt': {
            if (busy?.ficId === f.id) return;
            const ch = chapterOf(w, ci);
            const x = ch.comments[Number(el.dataset.i)];
            if (!x || !(await confirmBox(`${x.author}의 댓글을 지울까요?${ch.comments.some(y => y.reply_to === Number(el.dataset.i)) ? ' 이 댓글에 달린 답글은 따로 남아요.' : ''}`)) || !stillHere()) return;
            if (ui.editing?.ref === x) ui.editing = null;
            removeComment(ch, ch.comments.indexOf(x));
            markChapter(f, ci);
            touchWork(f);
            saveChatStoreSoon();
            renderWorkLower();
            return;
        }
        // ---- a locked work (pictBLand) ----
        case 'w-pass': {
            const box = $id('stff_pass');
            const msg = $id('stff_pass_msg');
            if (!box || !isLocked(f)) return;
            if (!passwordMatches(f, box.value)) {
                if (msg) msg.textContent = box.value.trim() ? 'パスワードが違います' : 'パスワードを入力してください';
                box.focus();
                box.select();
                return;
            }
            f.unlocked = true;
            saveChatStoreSoon();
            renderWork();
            $id('stff_body').scrollTop = 0;
            return;
        }
        case 'w-pass-show': {
            const box = $id('stff_pass');
            if (!box) return;
            const show = box.type === 'password';
            box.type = show ? 'text' : 'password';
            el.textContent = show ? '非表示' : '表示';
            el.setAttribute('aria-pressed', String(show));
            return;
        }
        case 'w-pass-reveal': {
            if (!isLocked(f) || !(await confirmBox('비밀번호를 보고 이 작품을 열까요?')) || !stillHere()) return;
            f.unlocked = true;
            saveChatStoreSoon();
            renderWork();
            $id('stff_body').scrollTop = 0;
            const alts = (f.password_alts ?? []).filter(Boolean);
            toastr.info(`비밀번호는 "${esc(f.password)}"였어요.${alts.length ? ` (${alts.map(a => `"${esc(a)}"`).join(', ')}도 돼요)` : ''}`, '', { timeOut: 10000 });
            return;
        }
        case 'w-chap':
            ui.openChapter = clampInt(el.dataset.i, 0, w.setup.total - 1, 0);
            renderWork();
            $id('stff_body').querySelector('.stff-chapnav')?.scrollIntoView({ block: 'start' });
            return;
        case 'w-addch':
            if (busy?.ficId === f.id) return;
            touchWork(f);
            w.setup.total += 1;
            syncListing(f);
            saveChatStoreSoon();
            ui.openChapter = w.setup.total - 1;
            renderWork();
            return;
        case 'w-brief':
            if (w.brief.trim() && (!(await confirmBox('지금 원작 자료 요약을 지우고 새로 만들까요?')) || !stillHere())) return;
            await workTask(f, 'brief', '원작 자료 정리 중', (signal, same) => makeBrief(f, signal, same));
            return;
        case 'w-outline':
            if (w.outline.length && (!(await confirmBox('지금 개요를 새로 만든 개요로 바꿀까요?')) || !stillHere())) return;
            await workTask(f, 'outline', '개요 만드는 중', (signal, same) => makeOutline(f, {}, signal, same));
            return;
        case 'w-brief-view':
            if (!w.brief.trim()) return;
            await readBox(`원작 자료 요약 · ${f.title}`, briefReadHtml(f));
            return;
        case 'w-outline-view':
            if (!w.outline.length) return;
            await readBox(`개요 · ${f.title}`, outlineReadHtml(f));
            return;
        case 'w-outline-add':
            await workTask(f, 'outline', '개요 만드는 중', (signal, same) => makeOutline(f, { addOne: true }, signal, same));
            return;
        case 'w-write':
            await workTask(f, 'part', '쓰는 중', (signal, same) => writePart(f, ci, {}, signal, same));
            return;
        case 'w-redo':
            if (!(await confirmBox('이 화의 마지막 부분을 지우고 다시 쓸까요?')) || !stillHere()) return;
            await workTask(f, 'part', '쓰는 중', (signal, same) => writePart(f, ci, { redo: true }, signal, same));
            return;
        case 'w-end':
            chapterOf(w, ci).done = true;
            markChapter(f, ci);
            saveChatStoreSoon();
            renderWork();
            return;
        case 'w-dellast': {
            const ch = chapterOf(w, ci);
            if (!ch.parts.length || !(await confirmBox('이 화의 마지막 부분을 지울까요?')) || !stillHere()) return;
            ch.parts.pop();
            ch.done = false;
            markChapter(f, ci);
            saveChatStoreSoon();
            renderWork();
            return;
        }
        case 'w-trcomments':
            await workTask(f, 'trcomments', '댓글 번역 중', (signal, same) => translateComments(f, ci, signal, same));
            return;
        case 'w-export-json':
            exportWorkJson(f);
            return;
        case 'w-export-md':
            exportWorkMarkdown(f);
            return;
        case 'w-tr':
            await workTask(f, 'trtext', '본문 번역 중', (signal, same) => translateChapter(f, ci, signal, same));
            return;
        case 'w-comments':
            await workTask(f, 'comments', '댓글 만드는 중', (signal, same) => makeComments(f, ci, signal, same));
            return;
        case 'w-clearcomments': {
            const ch = chapterOf(w, ci);
            if (!(await confirmBox('이 화의 댓글을 모두 지울까요?')) || !stillHere()) return;
            ch.comments = [];
            markChapter(f, ci);
            saveChatStoreSoon();
            renderWork();
            return;
        }
        default:
    }
}

// ---- events ------------------------------------------------------------------
async function onClick(e) {
    if (ui.workRedrawSkipped) {
        ui.workRedrawSkipped = false;
        if (!e.target.closest('[data-act]')) scheduleWorkRedraw(0);
    }
    const site = e.target.closest('.stff-site');
    if (site) {
        ui.selSite = site.dataset.site;
        getSettings().lastSite = ui.selSite;
        saveSettings();
        ui.view = 'list';
        renderAll();
        $id('stff_body').scrollTop = 0;
        return;
    }
    const el = e.target.closest('[data-act]');
    if (!el) {
        const card = e.target.closest('[data-open]');
        if (card && ui.view === 'list' && !window.getSelection()?.toString()) openWork(card.dataset.open);
        return;
    }
    if (el.disabled) return;
    const act = el.dataset.act;
    if (act.startsWith('af-')) { e.preventDefault(); await onApiAction(act, el); return; }
    if (act.startsWith('pr-') || act.startsWith('ps-')) { e.preventDefault(); await onPromptAction(act, el); return; }
    if (act.startsWith('w-') || act.startsWith('ed-')) { e.preventDefault(); await onWorkAction(act, el); return; }
    switch (act) {
        case 'close': closePanel(); return;
        case 'settings':
            if (ui.view === 'list' || ui.view === 'work') { ui.backView = ui.view; ui.slopCheck = true; }
            ui.view = 'settings';
            renderAll();
            return;
        case 'back': ui.view = ui.backView === 'work' && findFic(ui.openFicId) ? 'work' : 'list'; ui.apiEdit = null; renderAll(); return;
        case 'to-list': ui.view = 'list'; renderAll(); return;
        case 'generate': ui.topicText = $id('stff_topic')?.value ?? ui.topicText; generateList(); return;
        case 'stop': busy?.controller.abort(); return;
        case 'reload-store': loadChatData(); renderAll(); return;
        case 'data-delete-all': {
            const h = openHandle();
            if (busy || !h) return;
            if (!(await confirmBox('이 채팅의 팬픽 목록·본문·댓글·월드 인포 선택을 서버에서 모두 지울까요? 되돌릴 수 없어요. 남기고 싶은 작품은 먼저 내보내 주세요.'))) return;
            // the chat that was asked about, and only while it is still the open one
            if (!handleIsOpen(h) || busy) { toastr.warning('묻는 동안 다른 채팅이 열렸거나 작업이 시작돼서 지우지 않았어요.'); return; }
            const left = await deleteAllData(h);
            listPages.clear();
            ui.localCopy = null;
            if (left) toastr.warning(`이 채팅의 팬픽 데이터를 지웠지만, 서버의 파일 ${left}개는 지우지 못했어요 (이름이 stff-로 시작하는 파일). 서버 연결을 확인해 주세요.`, '', { timeOut: 10000 });
            else toastr.success('이 채팅의 팬픽 데이터를 지웠어요.');
            renderAll();
            return;
        }
        case 'orphan-scan': {
            if (ui.orphan?.state === 'scanning' || ui.orphan?.state === 'deleting') return;
            const o = { state: 'scanning', step: '확인하는 중' };
            ui.orphan = o;
            renderOrphanBox();
            try {
                const r = await findOrphanData((step) => { if (ui.orphan === o) { o.step = step; renderOrphanBox(); } }, busy?.chatId ?? null);
                if (ui.orphan === o) ui.orphan = { state: 'done', items: r.items, recent: r.recent, picked: new Set(r.items.map(x => x.id)) };
            } catch (err) {
                if (ui.orphan === o) ui.orphan = { state: 'error', error: `찾지 못했어요: ${err?.message ?? err}` };
            }
            renderOrphanBox();
            return;
        }
        case 'orphan-delete': {
            const o = ui.orphan;
            if (o?.state !== 'done') return;
            const items = o.items.filter(x => o.picked.has(x.id));
            if (!items.length) return;
            const works = items.reduce((a, x) => a + x.count, 0);
            const files = items.reduce((a, x) => a + x.files.length, 0);
            const bytes = items.reduce((a, x) => a + x.bytes, 0);
            if (!(await confirmBox(`고른 ${items.length}개 채팅의 팬픽 데이터(작품 ${works}편 · 파일 ${files}개 · ${fmtBytes(bytes)})를 서버에서 지울까요? 되돌릴 수 없어요. 지운 채팅을 백업에서 되살려도 이 팬픽 데이터는 돌아오지 않아요.`)) || ui.orphan !== o) return;
            const d = { ...o, state: 'deleting', step: '지우는 중' };
            ui.orphan = d;
            renderOrphanBox();
            try {
                const r = await deleteOrphanData(items, busy?.chatId ?? null, (step) => { if (ui.orphan === d) { d.step = step; renderOrphanBox(); } });
                // the list as the scan right before deleting found it: what changed meanwhile is shown again, not checked
                // data deleted only in part stays picked (to be tried again); what was left alone for a reason is not
                const stayed = new Set(r.stayed.filter(id => !r.partial.includes(id)));
                if (ui.orphan === d) ui.orphan = { state: 'done', items: r.left, recent: r.recent, picked: new Set(r.left.map(x => x.id).filter(id => o.picked.has(id) && !stayed.has(id))) };
                if (r.failed) toastr.warning(`팬픽 데이터 파일 ${r.removed}개를 지웠지만 ${r.failed}개는 지우지 못했어요. 서버 연결을 확인하고 다시 눌러 주세요.`, '', { timeOut: 10000 });
                else if (r.done.length) toastr.success(`지운 채팅의 팬픽 데이터 ${r.done.length}개(파일 ${r.removed}개)를 지웠어요.`);
                if (r.stayed.length > r.partial.length) toastr.info(`${r.stayed.length - r.partial.length}개는 지우지 않았어요. 찾은 뒤에 다시 쓰이거나 바뀌었거나, 남겨 둔 데이터가 아직 그 파일을 써요. 목록을 다시 확인해 주세요.`, '', { timeOut: 12000 });
            } catch (err) {
                if (ui.orphan === d) ui.orphan = { ...o, state: 'done' };
                toastr.error(esc(err?.message ?? err), '지우지 못했어요');
            }
            renderOrphanBox();
            return;
        }
        case 'orig': ui.showOriginal = !ui.showOriginal; renderAll(); return;
        case 'edit-fic': {
            const f = findFic(el.dataset.id);
            if (!f) return;
            startEditFic(f, ui.view === 'work' ? 'work' : 'list');
            // the listing editor of this work that was open when another chat was opened
            const kept = ui.drafts.get(chatKey());
            if (kept?.editFic?.id === f.id) {
                ui.editFic = { ...kept.editFic, back: ui.editFic.back };
                if (kept.editing) ui.drafts.set(chatKey(), { editing: kept.editing }); else ui.drafts.delete(chatKey());
                toastr.info('다른 채팅으로 가기 전에 고치던 내용을 다시 열었어요.');
            }
            renderAll();
            $id('stff_body').scrollTop = 0;
            $id('stff_body').querySelector('[data-ef="title"]')?.focus();
            return;
        }
        case 'ef-save': {
            const err = applyEditFic();
            if (err) { const out = $id('stff_ef_result'); if (out) out.textContent = err; return; }
            closeEditFic();
            toastr.success('작품 정보를 고쳤어요.');
            return;
        }
        case 'ef-cancel':
            if (editFicChanged() && !(await confirmBox('고치던 내용을 저장하지 않고 닫을까요?'))) return;
            closeEditFic();
            return;
        case 'save-retry': {
            el.disabled = true;
            const ok = await saveChatStoreNow();
            if (ok) toastr.success('저장했어요.');
            else if (saveConflict()) warnNotSaved();
            else toastr.error('아직 저장되지 않아요. 실리태번 서버가 켜져 있는지, 저장 공간이 남았는지 확인해 주세요.');
            renderBar();
            return;
        }
        case 'conflict-reload': {
            const h = openHandle();
            if (!h) return;
            if (busy?.chatId === chatKey()) { toastr.info('이 채팅의 작업이 끝난 뒤에 눌러 주세요.'); return; }
            if (!(await confirmBox('서버에 있는 내용(다른 탭이나 기기에서 바꾼 것)을 불러올까요? 이 창에서 고친 내용은 이 기기에 남겨 두고, 불러온 뒤 위의 "되돌리기"로 다시 고를 수 있어요.'))) return;
            if (!handleIsOpen(h)) { toastr.warning('묻는 동안 다른 채팅이 열려서 하지 않았어요.'); return; }
            let ok = await reloadFromServer();
            if (!ok) {
                if (!(await confirmBox('이 창의 내용을 이 기기에 남겨 두지 못했어요. 그래도 불러오면 이 창에서 고친 내용은 사라져요. 불러올까요?'))) return;
                if (!handleIsOpen(h)) return;
                ok = await reloadFromServer(true);
            }
            // the works are other objects now
            ui.editing = null;
            ui.editFic = null;
            ui.view = 'list';
            listPages.clear();
            renderAll();
            checkLocalCopy();
            return;
        }
        case 'conflict-force': {
            const h = openHandle();
            if (!h || !(await confirmBox('이 창의 내용으로 서버의 팬픽 데이터를 덮어쓸까요? 다른 탭이나 기기에서 바꾼 내용은 사라져요.'))) return;
            if (!handleIsOpen(h)) { toastr.warning('묻는 동안 다른 채팅이 열려서 하지 않았어요.'); return; }
            if (await forceSave()) toastr.success('이 창의 내용으로 저장했어요.');
            else warnNotSaved();
            renderAll();
            return;
        }
        case 'bad-reply': {
            const r = failedReply();
            if (!r) { renderBar(); return; }
            markFailedReplySeen();
            renderBar();
            await textBox(`읽지 못한 응답 (${FAIL_TITLE[r.what] ?? r.what})`, `${r.error}\n\n${r.raw || '(빈 응답)'}`);
            return;
        }
        case 'import': {
            if (busy || !hasChat()) return;
            const chat = chatKey();
            const text = await pickJsonFile();
            if (text == null) return;
            // into the chat it was started in (the file picker may stay open while another chat is opened)
            if (chatKey() !== chat) { toastr.warning('파일을 고르는 동안 다른 채팅이 열려서 가져오지 않았어요.'); return; }
            try {
                await ensureStore();
                if (chatKey() !== chat) { toastr.warning('불러오는 동안 다른 채팅이 열려서 가져오지 않았어요.'); return; }
                const f = addImportedWork(readWorkFile(text));
                if (!(await saveChatStoreNow())) warnNotSaved();
                ui.selSite = f.site;
                ui.selMode = f.mode;
                listPages.set(`${f.site}:${f.mode}`, 1);
                ui.view = 'list';
                renderAll();
                toastr.success(`"${esc(f.title)}"을(를) ${esc(SITES[f.site].label)} · ${esc(MODES[f.mode].label)} 목록에 가져왔어요.`);
            } catch (e) {
                toastr.error(esc(e?.message ?? e), '가져오지 못했어요');
            }
            return;
        }
        case 'copy-restore': {
            const copy = ui.localCopy;
            if (!copy || !(await confirmBox('이 기기에 남겨 둔 데이터로 이 채팅의 팬픽 목록·본문·댓글을 바꿀까요? 지금 서버에 있는 팬픽 데이터는 그 데이터로 바뀌어요.'))) return;
            ui.localCopy = null;
            // the works are other objects now (and the open one may not be read yet): back to the list
            ui.editing = null;
            ui.editFic = null;
            ui.view = 'list';
            const ok = await restoreLocalCopy(copy);
            if (ok) toastr.success('되돌렸어요.'); else warnNotSaved();
            renderAll();
            return;
        }
        case 'copy-discard': {
            const copy = ui.localCopy;
            if (!copy || !(await confirmBox('이 기기에 남겨 둔 팬픽 데이터를 지울까요? 서버에 있는 데이터는 그대로예요.'))) return;
            ui.localCopy = null;
            await discardLocalCopy(copy);
            renderAll();
            return;
        }
        case 'translate': translateListed(); return;
        case 'page': {
            listPages.set(`${ui.selSite}:${ui.selMode}`, Number(el.dataset.page) || 1);
            renderList();
            $id('stff_body').scrollTop = 0;
            return;
        }
        case 'clear': {
            const h = openHandle();
            const site = ui.selSite;
            const mode = ui.selMode;
            if (!h || !(await confirmBox(`${SITES[site].label} · ${MODES[mode].label} 목록을 모두 지울까요? 쓴 본문과 댓글도 같이 지워져요.`))) return;
            if (!handleIsOpen(h)) { toastr.warning('묻는 동안 다른 채팅이 열려서 지우지 않았어요.'); return; }
            removeFics(site, f => f.mode === mode, h);
            if (!(await saveChatStoreNow(h))) warnNotSaved(h);
            renderBar();
            renderList();
            return;
        }
        case 'del': {
            if (!hasChat()) return;
            if (busy?.ficId === el.dataset.id) { toastr.info('이 작품을 만드는 중이라 지금은 지울 수 없어요. 멈추거나 끝난 뒤에 지워 주세요.'); return; }
            const f = findFic(el.dataset.id);
            const h = openHandle();
            const site = ui.selSite;
            if (!f || !(await confirmBox(writtenChapters(f) ? `"${f.title}"을(를) 지울까요? 쓴 본문과 댓글도 같이 지워져요.` : `"${f.title}"을(를) 목록에서 지울까요?`))) return;
            if (!handleIsOpen(h)) { toastr.warning('묻는 동안 다른 채팅이 열려서 지우지 않았어요.'); return; }
            const id = el.dataset.id;
            removeFics(site, x => x.id === id, h);
            saveChatStoreSoon(h);
            renderBar();
            renderList();
            return;
        }
        case 'gen-models': loadModelsInto('gen', el); return;
        case 'tr-models': loadModelsInto('tr', el); return;
        case 'mem-refresh': {
            const box = $id('stff_mem_list');
            if (!box) return;
            const html = await memoryListHtml();
            if (box.isConnected) box.innerHTML = html;
            return;
        }
        case 'pre-enabled':
        case 'pre-none': {
            const choice = presetChoice();
            const blocks = readPresetBlocks(choice);
            if (!choice || !blocks) return;
            if (act === 'pre-none' && presetPicks(choice.key).size && !(await confirmBox('고른 프리셋 토글을 모두 해제할까요?'))) return;
            getSettings().presetPicks[choice.key] = act === 'pre-none' ? [] : blocks.filter(b => !b.history && b.enabled && b.content.trim()).map(b => b.id);
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        }
        case 'wi-open': ui.view = 'wi'; renderAll(); return;
        case 'wi-book': {
            const name = el.closest('.stff-wi-book').dataset.book;
            if (ui.wiOpenBooks.has(name)) ui.wiOpenBooks.delete(name); else ui.wiOpenBooks.add(name);
            renderWorldInfo();
            return;
        }
        case 'wi-all':
        case 'wi-none':
        case 'wi-enabled': {
            const book = el.dataset.book;
            if (act === 'wi-none' && getChatStore()?.wi?.picks?.[book]?.length && !(await confirmBox(`"${book}"에서 고른 항목을 모두 해제할까요?`))) return;
            const entries = await loadBookEntries(book);
            const uids = act === 'wi-none' ? [] : entries.filter(x => act === 'wi-all' || !x.disable).map(x => x.uid);
            setBookPicks(book, uids);
            const note = uids.length ? wiModeAfterPick() : '';
            saveChatStoreSoon();
            if (note) toastr.info(note);
            renderWorldInfo();
            return;
        }
        default:
    }
}

function onKeyDown(e) {
    const t = e.target;
    if (e.key === 'Tab') { trapTab(e); return; }
    if (e.key === 'Escape' && !e.isComposing) {
        // Esc in an editor closes the editor, not the panel
        // the question opens once this key press is over (it would otherwise close it right away)
        if (t.closest?.('.stff-editor') && ui.editing) {
            e.stopPropagation();
            e.preventDefault();
            if (editingChanged()) { setTimeout(askDropDraft, 0); return; }
            ui.editing = null;
            renderWorkLower();
            return;
        }
        if (ui.view === 'editfic') {
            e.stopPropagation();
            e.preventDefault();
            if (editFicChanged()) setTimeout(askDropDraft, 0); else closeEditFic();
            return;
        }
        return;
    }
    if (e.key !== 'Enter' || e.isComposing) return;
    if (t.dataset?.wjump !== undefined) { e.preventDefault(); jumpToChapter(t); return; }
    if (t.id === 'stff_pass') { e.preventDefault(); onWorkAction('w-pass', t); return; }
    if (t.id === 'stff_topic') {
        e.preventDefault();
        ui.topicText = t.value;
        if (!busy) generateList();
        return;
    }
    if (t.id === 'stff_wi_filter') { ui.wiFilter = t.value; renderWorldInfo(); return; }
    const card = t.closest?.('[data-open]');
    if (card && t === card) openWork(card.dataset.open);
}


function closeEditFic() {
    const back = ui.editFic?.back;
    const id = ui.editFic?.id;
    ui.editFic = null;
    ui.view = back === 'work' && findFic(id) ? 'work' : 'list';
    renderAll();
}

function jumpToChapter(t) {
    const f = findFic(ui.openFicId);
    const n = Number(t.value);
    if (!f || t.value === '' || !Number.isFinite(n)) return;
    ui.openChapter = clampInt(n - 1, 0, workOf(f).setup.total - 1, 0);
    renderWork();
    const nav = $id('stff_body')?.querySelector('.stff-chapnav');
    nav?.scrollIntoView({ block: 'start' });
    nav?.querySelector('button.on')?.focus({ preventScroll: true });
}

function onInput(e) {
    const t = e.target;
    if (t.dataset.ed !== undefined) { if (ui.editing) ui.editing.draft[t.dataset.ed] = t.value; return; }
    if (t.dataset.ef !== undefined) { if (ui.editFic) ui.editFic.draft[t.dataset.ef] = t.value; return; }
    if (t.classList.contains('stff-af-url')) {
        clearTimeout(ui.inputTimer);
        ui.inputTimer = setTimeout(() => updateKeyNote(t.closest('.stff-api-form')), 400);
        return;
    }
    if (t.dataset.set && (t.tagName === 'TEXTAREA' || t.type === 'text')) {
        clearTimeout(ui.inputTimer);
        ui.inputTimer = setTimeout(() => applySetting(t), 400);
        return;
    }
    if (t.dataset.w !== undefined) {
        applyWorkField(t);
        if (t.type === 'number') scheduleWorkRedraw(700);
        return;
    }
    if (t.dataset.wo !== undefined) {
        applyOutlineField(t);
        if (t.type === 'number') scheduleWorkRedraw(700);
        return;
    }
    switch (t.id) {
        case 'stff_topic': ui.topicText = t.value; return;
        case 'stff_s_langcustom': getSettings().customLanguage = t.value; saveSettings(); return;
        case 'stff_s_trcustom': getSettings().customTranslate = t.value; saveSettings(); return;
        case 'stff_s_genmodel': {
            const s = getSettings();
            const conn = resolveConnection(s.profileId);
            if (conn.type === 'profile' && conn.profile) { s.modelOverrides[conn.profile.id] = t.value.trim(); saveSettings(); }
            return;
        }
        case 'stff_s_trmodel': getSettings().translateModel = t.value.trim(); saveSettings(); return;
        case 'stff_s_fandom': {
            const st = getChatStore();
            if (st) { st.fandom = t.value.trim(); saveChatStoreSoon(); }
            return;
        }
        case 'stff_pr_box': {
            const s = getSettings();
            if (t.value.trim() === '' || t.value === DEFAULT_PROMPTS[ui.prKey]) delete s.prompts[ui.prKey];
            else s.prompts[ui.prKey] = t.value;
            const state = $id('stff_pr_state');
            if (state) state.textContent = s.prompts[ui.prKey] ? '수정됨' : '기본값';
            saveSettings();
            return;
        }
        default:
    }
    if (t.classList.contains('stff-ps-name') || t.classList.contains('stff-ps-text')) {
        const s = getSettings();
        const x = s.promptSaves.find(v => v.id === t.closest('.stff-psave')?.dataset.id);
        if (!x) return;
        if (t.classList.contains('stff-ps-name')) x.name = t.value.slice(0, 80); else x.text = t.value;
        saveSettings();
    }
}

function applySetting(t) {
    const s = getSettings();
    const key = t.dataset.set;
    if (!Object.hasOwn(defaultSettings, key)) return;
    if (t.type === 'checkbox') s[key] = t.checked;
    else if (t.type === 'number') {
        const n = Number(t.value);
        if (!Number.isFinite(n)) return;
        s[key] = Math.max(Number(t.min || 0), Math.min(Number(t.max || 1e9), Math.round(n)));
    } else s[key] = t.value;
    saveSettings();
}

/** A field of the open work's setup (or its canon brief) changed. */
function applyWorkField(t) {
    const f = findFic(ui.openFicId);
    if (!f || busy?.ficId === f.id) return;
    const w = workOf(f);
    touchWork(f);
    const key = t.dataset.w;
    const d = getSettings().workDefaults;
    if (key === 'brief') w.brief = capText(t.value, 'brief');
    else if (key === 'plot') w.setup.plot = capText(t.value, 'plot');
    else if (key === 'aiChars') w.setup.aiChars = !!t.checked;
    else if (key === 'kind') w.setup.kind = t.value === 'oneshot' ? 'oneshot' : 'series';
    else if (key === 'status') w.setup.status = STATUSES.includes(t.value) ? t.value : 'complete';
    else {
        if (!['total', 'chapterChars', 'partChars', 'commentCount'].includes(key)) return;
        const n = Number(t.value);
        if (!Number.isFinite(n) || t.value === '') return;
        w.setup[key] = clampInt(n, 1, Number.MAX_SAFE_INTEGER, w.setup[key]);
        if (key !== 'total') { d[key] = w.setup[key]; saveSettings(); }
    }
    if (w.setup.kind === 'oneshot') w.setup.total = 1;
    else if (key === 'kind' && w.setup.total < 2) w.setup.total = Math.max(2, f.chapters || 2);
    syncListing(f);
    saveChatStoreSoon();
}

// A click is coming: drop a pending lower redraw (the click's own action redraws what it changes)
function onPointerDown() {
    if (ui.workRedrawTimer) { clearTimeout(ui.workRedrawTimer); ui.workRedrawTimer = null; ui.workRedrawSkipped = true; }
}


function applyOutlineField(t) {
    const f = findFic(ui.openFicId);
    if (!f || busy?.ficId === f.id) return;
    touchWork(f);
    const row = f.work?.outline?.[Number(t.dataset.i)];
    if (!row) return;
    if (t.dataset.wo === 'chars') {
        const n = chapterCharsValue(t.value);
        if (n) row.chars = n; else delete row.chars;
    } else {
        if (t.dataset.wo === 'title') row.title = capText(t.value, 'chapterTitle');
        else row.plan = capText(t.value, 'plan');
    }
    saveChatStoreSoon();
}

async function onChange(e) {
    const t = e.target;
    const s = getSettings();
    if (t.id === 'stff_topic') return;
    if (t.dataset.ef !== undefined) { if (ui.editFic) ui.editFic.draft[t.dataset.ef] = t.value; return; }
    if (t.dataset.ed !== undefined) return;
    if (t.dataset.set) {
        applySetting(t);
        if (t.dataset.set === 'trDisplay') rerenderView();
        if (t.dataset.set === 'theme') applyTheme();
        return;
    }
    if (t.dataset.limit) {
        const n = Number(t.value);
        getSettings().limits[t.dataset.limit] = Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
        if (!(n > 0)) t.value = '0';
        saveSettings();
        return;
    }
    if (t.dataset.w !== undefined) {
        if (t.tagName === 'SELECT' || t.type === 'checkbox') { applyWorkField(t); setTimeout(() => { renderWork(); renderBar(); }, 0); }
        else if (t.type === 'number') { applyWorkField(t); scheduleWorkRedraw(250); }
        return;
    }
    if (t.dataset.wo !== undefined) {
        if (t.type === 'number') { applyOutlineField(t); scheduleWorkRedraw(250); }
        return;
    }
    if (t.classList.contains('stff-orphan-pick')) {
        const o = ui.orphan;
        if (o?.picked) { if (t.checked) o.picked.add(t.dataset.id); else o.picked.delete(t.dataset.id); }
        const btn = $id('stff_orphan')?.querySelector('[data-act="orphan-delete"]');
        if (btn) { const d = orphanDeleteLabel(); btn.innerHTML = d.html; btn.disabled = !d.n; }
        return;
    }
    if (t.classList.contains('stff-af-kind') || t.classList.contains('stff-af-vxmode')) { syncApiFormKind(t.closest('.stff-api-form')); return; }
    if (t.classList.contains('stff-af-modelsel')) {
        if (t.value) t.closest('.stff-api-form').querySelector('.stff-af-model').value = t.value;
        return;
    }
    switch (t.id) {
        case 'stff_mode':
            ui.selMode = MODES[t.value] ? t.value : 'work';
            s.lastMode = ui.selMode;
            saveSettings();
            renderBar();
            renderList();
            return;
        case 'stff_count':
            s.listCount = clampInt(t.value, 1, 15, 5);
            saveSettings();
            return;
        case 'stff_s_conn':
            s.profileId = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_lang':
            s.language = t.value;
            saveSettings();
            $id('stff_s_langcustom')?.classList.toggle('stff-hide', t.value !== 'custom');
            return;
        case 'stff_s_tr':
            s.translateTo = t.value;
            saveSettings();
            $id('stff_s_trcustom')?.classList.toggle('stff-hide', t.value !== 'custom');
            return;
        case 'stff_s_trconn':
            if (s.translateConn !== t.value) s.translateModel = '';
            s.translateConn = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_promptmode':
            s.promptMode = t.value === 'preset' ? 'preset' : 'ext';
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_preset':
            s.presetSource = t.value;
            saveSettings();
            rerenderSettingsKeepScroll();
            return;
        case 'stff_pr_key':
            ui.prKey = t.value;
            rerenderSettingsKeepScroll();
            return;
        case 'stff_s_wimode':
            if (!getChatStore()) return;
            getChatStore().wi.mode = WI_MODES[t.value] ? t.value : 'auto';
            saveChatStoreSoon();
            if (ui.view === 'wi') renderWorldInfo();
            return;
        default:
    }
    if (t.classList.contains('stff-genmodelsel') && t.value) {
        const conn = resolveConnection(s.profileId);
        if (conn.type === 'profile' && conn.profile) { s.modelOverrides[conn.profile.id] = t.value; saveSettings(); rerenderSettingsKeepScroll(); }
        return;
    }
    if (t.classList.contains('stff-trmodelsel') && t.value) {
        s.translateModel = t.value;
        saveSettings();
        rerenderSettingsKeepScroll();
        return;
    }
    if (t.classList.contains('stff-pre-check')) {
        const choice = presetChoice();
        if (!choice) return;
        const set = presetPicks(choice.key);
        if (t.checked) set.add(t.dataset.id); else set.delete(t.dataset.id);
        s.presetPicks[choice.key] = [...set];
        saveSettings();
        return;
    }
    if (t.classList.contains('stff-mem-check')) {
        s.extMemoryChoice[t.dataset.key] = t.checked;
        saveSettings();
        return;
    }
    if (t.classList.contains('stff-wi-check')) {
        const store = getChatStore();
        if (!store) return;
        const book = t.dataset.book;
        const set = new Set((store.wi.picks[book] ?? []).map(String));
        if (t.checked) set.add(String(t.dataset.uid)); else set.delete(String(t.dataset.uid));
        setBookPicks(book, [...set]);
        const note = t.checked ? wiModeAfterPick() : '';
        saveChatStoreSoon();
        if (note) { toastr.info(note); renderWorldInfo(); return; }
        const head = t.closest('.stff-wi-book')?.querySelector('.stff-wi-count');
        if (head) head.textContent = set.size ? `${set.size}개 선택` : '';
    }
}

// ---------------------------------------------------------------------------
// Menu + extension drawer
// ---------------------------------------------------------------------------
function addWandButton() {
    const menu = $id('extensionsMenu');
    if (!menu || $id('stff_wand')) return;
    menu.insertAdjacentHTML('beforeend', `
        <div id="stff_wand" class="list-group-item flex-container flexGap5 interactable" tabindex="0">
            <div class="fa-solid fa-book-open extensionsMenuExtensionButton"></div>
            팬픽
        </div>`);
    $id('stff_wand').addEventListener('click', () => openPanel());
}

function addSettingsDrawer() {
    const host = $id('extensions_settings2') ?? $id('extensions_settings');
    if (!host || $id('stff_drawer')) return;
    host.insertAdjacentHTML('beforeend', `
    <div id="stff_drawer" class="extension_settings">
      <div class="inline-drawer">
        <div class="inline-drawer-toggle inline-drawer-header">
          <b>깡깡 팬픽션</b>
          <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
        </div>
        <div class="inline-drawer-content">
          <div class="menu_button" id="stff_drawer_open"><i class="fa-solid fa-book-open"></i> 팬픽 창 열기</div>
          <small>설정은 팬픽 창의 ⚙ 버튼에 있어요. 마법봉 메뉴의 "팬픽"으로도 열 수 있어요.</small>
        </div>
      </div>
    </div>`);
    $id('stff_drawer_open').addEventListener('click', () => openPanel());
}

let shownChat = null;   // the chat the panel's state belongs to

function onChatChanged() {
    const chat = chatKey();
    // a running task is not stopped: it finishes into the chat it was started in (see runTask)
    // the same chat was only loaded again (a reload, another extension): what is open and being typed stays
    if (chat && chat === shownChat) return;
    // what was being typed in an editor is kept for a while, per chat: opening that work (or its listing editor)
    // again there puts it back
    if (shownChat) {
        const editing = ui.editing && editingChanged() ? ui.editing : null;
        const editFic = ui.editFic && editFicChanged() ? ui.editFic : null;
        if (editing || editFic) ui.drafts.set(shownChat, { editing, editFic });
    }
    shownChat = chat;
    taskState.switches++;
    listPages.clear();
    ui.localCopy = null;
    ui.editing = null;
    ui.editFic = null;
    if (chat && ui.drafts.has(chat) && isOpen()) toastr.info('이 채팅에서 고치던 내용이 남아 있어요. 그 작품(또는 작품 정보 고치기)을 다시 열면 이어서 고칠 수 있어요.', '', { timeOut: 8000 });
    if (ui.view === 'editfic') ui.view = 'list';
    if (isOpen()) loadChatData();
    if (!isOpen()) { if (ui.view === 'work') ui.view = 'list'; return; }
    if (ui.view === 'wi') ui.view = 'settings';
    if (ui.view === 'work' && !findFic(ui.openFicId)) ui.view = 'list';
    renderAll();
}

(function init() {
    Object.assign(hooks, { renderBar, rerenderView: rerenderForTask, renderAll });
    window.addEventListener('popstate', onPopState);
    const { eventSource, event_types } = ctx();
    eventSource.on(event_types.APP_READY, () => {
        getSettings();
        addWandButton();
        addSettingsDrawer();
        migrateApiKeys().catch(e => console.warn(`[${MODULE}] moving API keys failed`, e));
    });
    eventSource.on(event_types.CHAT_CHANGED, onChatChanged);
    // a change still waiting for its save goes out when the page is hidden (app switched away, tab closed)
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushChatStore(); });
    // data that is neither on the server nor on this device would be lost with the page: the browser asks first
    window.addEventListener('beforeunload', (e) => {
        if (!unsavedChanges()) return;
        flushChatStore();   // a save still waiting starts now (the browser asks first, so it has time to finish)
        e.preventDefault();
        e.returnValue = '';
    });
    for (const k of ['CONNECTION_PROFILE_CREATED', 'CONNECTION_PROFILE_UPDATED', 'CONNECTION_PROFILE_DELETED']) {
        if (event_types[k]) eventSource.on(event_types[k], () => { if (isOpen() && ui.view === 'settings' && !ui.apiEdit) rerenderSettingsKeepScroll(); });
    }
})();
