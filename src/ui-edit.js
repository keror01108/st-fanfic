// Editing by hand: a listing's details (its own view), a part of the text and a comment (in place on the work page)
import { $id, esc, maxAttr } from './core.js';
import { hooks, ui } from './state.js';
import {
    editComment,
    editListing,
    editPart,
    ficLanguage,
    findFic,
    listingDraft,
    markChapter,
    RATING_TEXT,
    saveChatStoreSoon,
    touchWork,
} from './store.js';
import { busy } from './generate.js';

/** Can a work be edited now? (not while a task of it, or the list translation, is running) */
function editBlocked(f) {
    return !!busy && (busy.ficId === f.id || (busy.what === 'translate' && busy.site === f.site));
}

// ---- a part of the text ------------------------------------------------------------------
export function startEditPart(f, ci, i) {
    const p = f.work?.chapters?.[ci]?.parts?.[i];
    if (!p) return;
    const draft = { text: p.text ?? '', recap: p.recap ?? '', ...(p.text_tr ? { text_tr: p.text_tr } : {}) };
    ui.editing = { kind: 'part', ficId: f.id, ci, ref: p, draft, orig: { ...draft } };
}

export function partEditorHtml(f, ci, i) {
    const d = ui.editing.draft;
    const p = f.work.chapters[ci].parts[i];
    return `<div class="stff-editor" data-edit="part" role="group" aria-label="${i + 1}번째 부분 고치기">
        <label class="stff-wlabel">본문 <small>원문 (${esc(ficLanguage(f))})</small>
            <textarea data-ed="text" rows="12" ${maxAttr('part')}>${esc(d.text)}</textarea></label>
        ${'text_tr' in d ? `<label class="stff-wlabel">번역 <small>${esc(p.trLang || '')} · 비우면 "이 화 번역"으로 다시 번역할 수 있어요</small>
            <textarea data-ed="text_tr" rows="10" ${maxAttr('partTr')}>${esc(d.text_tr)}</textarea></label>` : ''}
        <label class="stff-wlabel">이어 쓰기용 요약 <small>다음 부분을 쓸 때 AI가 보는 이 부분의 요약이에요. 본문에서 뺀 내용이 여기 남아 있으면 같이 고쳐 주세요.</small>
            <textarea data-ed="recap" rows="2" ${maxAttr('recap')}>${esc(d.recap)}</textarea></label>
        <div class="stff-wrow">
            <button class="stff-btn primary" data-act="ed-save"><i class="fa-solid fa-check"></i> 저장</button>
            <button class="stff-btn" data-act="ed-cancel">취소</button>
            <span class="stff-bar-gap"></span>
            <button class="stff-btn" data-act="ed-del-part"><i class="fa-solid fa-trash-can"></i> 이 부분 지우기</button>
        </div>
    </div>`;
}

// ---- a comment ----------------------------------------------------------------------------
export function startEditComment(f, ci, i) {
    const x = f.work?.chapters?.[ci]?.comments?.[i];
    if (!x) return;
    const draft = { author: x.author ?? '', body: x.body ?? '', ...(x.body_tr ? { body_tr: x.body_tr } : {}) };
    ui.editing = { kind: 'comment', ficId: f.id, ci, ref: x, draft, orig: { ...draft } };
}

export function commentEditorHtml(f, ci, i) {
    const d = ui.editing.draft;
    const x = f.work.chapters[ci].comments[i];
    return `<li class="stff-cmt editing"><div class="stff-editor" data-edit="comment" role="group" aria-label="댓글 고치기">
        <label class="stff-wlabel">작성자<input type="text" data-ed="author" ${maxAttr('author')} value="${esc(d.author)}"></label>
        <label class="stff-wlabel">댓글<textarea data-ed="body" rows="4" ${maxAttr('comment')}>${esc(d.body)}</textarea></label>
        ${'body_tr' in d ? `<label class="stff-wlabel">번역 <small>${esc(x.trLang || '')} · 비우면 "댓글 번역"으로 다시 번역할 수 있어요</small>
            <textarea data-ed="body_tr" rows="3" ${maxAttr('comment')}>${esc(d.body_tr)}</textarea></label>` : ''}
        <div class="stff-wrow">
            <button class="stff-btn primary" data-act="ed-save"><i class="fa-solid fa-check"></i> 저장</button>
            <button class="stff-btn" data-act="ed-cancel">취소</button>
        </div>
    </div></li>`;
}

/** Is this part / comment (the object itself, so it follows when others are added or removed) being edited? */
export function isEditing(kind, f, ci, obj) {
    const e = ui.editing;
    return !!e && e.kind === kind && e.ficId === f.id && e.ci === ci && e.ref === obj;
}

/** Was something typed in the open editor? */
export function editingChanged() {
    const e = ui.editing;
    return !!e && JSON.stringify(e.draft) !== JSON.stringify(e.orig);
}

/** Where the part / comment being edited is now (-1 when it is gone, e.g. written again). */
export function editingIndex(f) {
    const e = ui.editing;
    const ch = f.work?.chapters?.[e?.ci];
    if (!e || e.ficId !== f.id || !ch) return -1;
    return (e.kind === 'part' ? ch.parts : ch.comments).indexOf(e.ref);
}

/** Puts the edit in. Returns a problem to show, or '' when it was saved. */
export function applyEditing(f) {
    const e = ui.editing;
    if (!e || e.ficId !== f.id) return '';
    if (editBlocked(f)) return '이 작품을 만드는 중이라 지금은 저장할 수 없어요. 끝난 뒤에 저장해 주세요.';
    if (editingIndex(f) < 0) { ui.editing = null; return '고치던 부분이 다시 쓰였거나 지워져서 저장하지 않았어요.'; }
    const err = e.kind === 'part' ? editPart(e.ref, e.draft) : editComment(e.ref, e.draft);
    if (err) return err;
    markChapter(f, e.ci);
    ui.editing = null;
    touchWork(f);
    saveChatStoreSoon();
    return '';
}

// ---- a listing (its own view) ---------------------------------------------------------------
export function startEditFic(f, back) {
    const draft = listingDraft(f);
    ui.editFic = { id: f.id, back, draft, orig: structuredClone(draft) };
    ui.view = 'editfic';
}

/** Was something typed in the listing editor? */
export function editFicChanged() {
    const e = ui.editFic;
    return !!e && !!e.orig && JSON.stringify(e.draft) !== JSON.stringify(e.orig);
}

/**
 * Puts back an editor kept when another chat was opened (see the drafts in ui.js) on the part or comment it was
 * for: the same object when this chat's data was kept, else the one that still has the text it started from. False
 * when there is none any more.
 */
export function resumeEditing(f, e) {
    const ch = f.work?.chapters?.[e.ci];
    const list = ch ? (e.kind === 'part' ? ch.parts : ch.comments) : [];
    const same = (x) => (e.kind === 'part'
        ? (x.text ?? '') === e.orig.text && (x.recap ?? '') === e.orig.recap
        : (x.body ?? '') === e.orig.body && (x.author ?? '') === e.orig.author);
    const ref = list.includes(e.ref) ? e.ref : list.find(same);
    if (!ref) return false;
    ui.editing = { ...e, ficId: f.id, ref };
    return true;
}

function editFicHtml(f) {
    const d = ui.editFic.draft;
    const hasTr = 'title_tr' in d;
    // limits (⚙ 설정 → 길이 제한) show as the fields' maxlength; lists are checked entry by entry when saved
    const input = (key, label, hint = '', limit = key) => `<label>${label}${hint ? ` <small>${hint}</small>` : ''}</label>
        <input type="text" data-ef="${key}" ${limit ? maxAttr(limit) : ''} value="${esc(d[key])}">`;
    const area = (key, label, hint = '', rows = 4, limit = '') => `<label>${label}${hint ? ` <small>${hint}</small>` : ''}</label>
        <textarea data-ef="${key}" rows="${rows}" ${limit ? maxAttr(limit) : ''}>${esc(d[key])}</textarea>`;
    return `<div class="stff-settings stff-editfic-form">
        <p class="stff-hint">목록에 보이는 작품 정보를 고쳐요. 고친 제목·요약·태그는 이 작품의 개요·본문·댓글을 만들 때도 그대로 쓰여요. 조회수 같은 숫자는 고치지 않아요.</p>
        ${input('title', '제목')}
        ${hasTr ? input('title_tr', '제목 번역', '', 'title') : ''}
        ${input('author', '작가')}
        ${input('fandom', '원작')}
        ${area('summary', '요약', '', 5, 'summary')}
        ${hasTr ? area('summary_tr', '요약 번역', '', 5, 'summary') : ''}
        ${area('tags', '태그', `한 줄에 하나${hasTr ? '. 번역은 "태그 = 번역"처럼 적어요' : ''}`, 6)}
        ${input('relationships', '관계', '쉼표로 구분', '')}
        ${input('characters', '등장인물', '쉼표로 구분', '')}
        ${input('series', '시리즈', '', 'fandom')}
        ${input('genre', '장르', '조아라·LOFTER 등에 보여요')}
        ${'password' in d ? `${input('password', '비밀번호', '잠긴 작품을 열 때 적는 답. 비우면 잠기지 않아요', 'tag')}
        ${input('password_alts', '다른 언어로 된 답', '쉼표로 구분 · 이렇게 적어도 열려요', '')}
        ${input('pass_hint', '비밀번호 힌트', '', 'title')}
        ${'pass_hint_tr' in d ? input('pass_hint_tr', '힌트 번역', '', 'title') : ''}` : ''}
        <label>등급</label>
        <select data-ef="rating">${Object.entries(RATING_TEXT).map(([k, v]) => `<option value="${k}" ${d.rating === k ? 'selected' : ''}>${k} · ${esc(v)}</option>`).join('')}</select>
        <div class="stff-row stff-right">
            <span class="stff-af-result" id="stff_ef_result" role="status"></span>
            <button data-act="ef-cancel">취소</button>
            <button class="stff-primary" data-act="ef-save" ${editBlocked(f) ? 'disabled' : ''}><i class="fa-solid fa-floppy-disk"></i> 저장</button>
        </div>
    </div>`;
}

export function renderEditFic() {
    const body = $id('stff_body');
    if (!body || ui.view !== 'editfic') return;
    const f = ui.editFic ? findFic(ui.editFic.id) : null;
    if (!f) { ui.view = 'list'; ui.editFic = null; hooks.renderAll(); return; }
    const focus = rememberFocus(body);
    body.innerHTML = editFicHtml(f);
    restoreFocus(body, focus);
}

/** Saves the listing editor. Returns a problem to show, or '' when it was saved. */
export function applyEditFic() {
    const f = ui.editFic ? findFic(ui.editFic.id) : null;
    if (!f) return '고치던 작품이 없어졌어요.';
    if (editBlocked(f)) return '이 작품을 만들거나 번역하는 중이라 지금은 저장할 수 없어요.';
    const err = editListing(f, ui.editFic.draft);
    if (err) return err;
    if (f.work) touchWork(f);
    saveChatStoreSoon();
    return '';
}

// ---- keeping the field being typed in across redraws ---------------------------------------------
export function rememberFocus(root) {
    const a = document.activeElement;
    if (!a || !root.contains(a)) return null;
    const d = a.dataset ?? {};
    const key = d.ed ? `[data-ed="${d.ed}"]` : d.ef ? `[data-ef="${d.ef}"]`
        : d.w ? `[data-w="${d.w}"]` : d.wo ? `[data-wo="${d.wo}"][data-i="${d.i}"]` : null;
    if (!key) return null;
    return { key, start: a.selectionStart, end: a.selectionEnd, scroll: a.scrollTop };
}

export function restoreFocus(root, focus) {
    if (!focus) return;
    const el = root.querySelector(focus.key);
    if (!el) return;
    el.focus({ preventScroll: true });
    try { el.setSelectionRange(focus.start, focus.end); } catch { /* selects have no selection */ }
    el.scrollTop = focus.scroll;
}
