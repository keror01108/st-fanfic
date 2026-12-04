// Work page: setup, canon brief, outline, chapters written part by part, comments
import { sameLanguage } from './config.js';
import { $id, esc, getSettings, maxAttr, resolvedTranslation } from './core.js';
import { hooks, ui, workSecClosed, workSecOpen } from './state.js';
import {
    chapterChars,
    chapterCharsValue,
    chapterSize,
    ficLanguage,
    findFic,
    fmtBytes,
    getChatStore,
    hasText,
    isLocked,
    nextPart,
    outlineHasChars,
    STATUS_LABEL,
    STATUSES,
    storeSizes,
    workOf,
    workSize,
} from './store.js';
import { busy } from './generate.js';
import { coverStyle, num, renderAo3, SITE_CARDS, SITE_END, SITE_FOOT, SITE_GATES, SITE_WORDS, siteTop } from './sites.js';
import { commentEditorHtml, isEditing, partEditorHtml, rememberFocus, restoreFocus } from './ui-edit.js';

// ---------------------------------------------------------------------------
// Work page
// ---------------------------------------------------------------------------
function paragraphs(text) {
    return String(text ?? '').split(/\n+/).map(t => t.trim()).filter(Boolean).map(t => `<p>${esc(t)}</p>`).join('');
}

function partHtml(p) {
    const translation = resolvedTranslation();
    const tr = translation && p.trLang === translation ? p.text_tr : '';
    if (!tr || ui.showOriginal) return paragraphs(p.text);
    if (getSettings().trDisplay === 'both') return `${paragraphs(p.text)}<div class="stff-tr">${paragraphs(tr)}</div>`;
    return paragraphs(tr);
}

/** A part of the chapter with its 고치기 button, or its editor. */
function partBlock(f, ci, p, i) {
    if (isEditing('part', f, ci, p)) return partEditorHtml(f, ci, i);
    return `<div class="stff-part" data-pi="${i}">${partHtml(p)}<div class="stff-part-tools"><button class="stff-edit-btn" data-act="w-edit-part" data-i="${i}" title="이 부분 고치기" aria-label="${i + 1}번째 부분 고치기" ${lockAttr(f)}><i class="fa-solid fa-pen"></i> 고치기</button></div></div>`;
}

function commentHtml(f, x, i, children, ci) {
    if (isEditing('comment', f, ci, x)) return commentEditorHtml(f, ci, i);
    const translation = resolvedTranslation();
    const tr = !ui.showOriginal && translation && x.trLang === translation && x.body_tr ? x.body_tr : '';
    const both = getSettings().trDisplay === 'both';
    const body = tr ? (both ? `${esc(x.body).replace(/\n/g, '<br>')}<div class="stff-tr">${esc(tr).replace(/\n/g, '<br>')}</div>` : `<span title="${esc(x.body)}">${esc(tr).replace(/\n/g, '<br>')}</span>`) : esc(x.body).replace(/\n/g, '<br>');
    const op = x.author === f.author;
    return `<li class="stff-cmt${op ? ' op' : ''}">
        <div class="stff-cmt-head"><span class="stff-cmt-av" style="${coverStyle({ title: x.author, author: 'c' })}"></span><b>${esc(x.author)}</b>${op ? `<span class="stff-cmt-badge">${esc(SITE_WORDS[f.site].author)}</span>` : ''}<span class="stff-cmt-time">${esc(x.time)}</span><span class="stff-cmt-tools"><button data-act="w-edit-cmt" data-i="${i}" title="댓글 고치기" aria-label="${esc(x.author)}의 댓글 고치기" ${lockAttr(f)}><i class="fa-solid fa-pen"></i></button><button data-act="w-del-cmt" data-i="${i}" title="댓글 지우기" aria-label="${esc(x.author)}의 댓글 지우기" ${lockAttr(f)}><i class="fa-solid fa-xmark"></i></button></span></div>
        <div class="stff-cmt-body">${body}</div>
        ${children.length ? `<ul class="stff-cmt-replies">${children.join('')}</ul>` : ''}
    </li>`;
}

function commentsListHtml(f, comments, ci) {
    const kids = comments.map(() => []);
    const roots = [];
    // replies nest under the comment they answer (in order); replies to replies go under the same root
    const rootOf = comments.map((x, i) => (x.reply_to >= 0 && x.reply_to < i ? x.reply_to : -1));
    const findRoot = (i) => { let r = i; let guard = 0; while (rootOf[r] >= 0 && guard++ < 50) r = rootOf[r]; return r; };
    comments.forEach((x, i) => {
        const r = rootOf[i] >= 0 ? findRoot(i) : -1;
        if (r >= 0 && r !== i) kids[r].push(i); else roots.push(i);
    });
    return roots.map(i => commentHtml(f, comments[i], i, kids[i].map(k => commentHtml(f, comments[k], k, [], ci)), ci)).join('');
}

/** Fields of a work are locked while a task of that work runs (its result is made from them). */
function lockAttr(f) {
    return busy?.ficId === f.id ? 'disabled' : '';
}

function workSetupHtml(f) {
    const st = f.work.setup;
    const lock = lockAttr(f);
    const oneshot = st.kind === 'oneshot';
    const totalLabel = { complete: '전체 화수', ongoing: '지금까지 올라온 화수 (나중에 늘릴 수 있어요)', abandoned: '끊긴 화수 (이 화에서 연재가 멈춰요)' }[st.status];
    return `<div class="stff-wgrid">
        <label>형태<select data-w="kind" ${lock}><option value="oneshot" ${oneshot ? 'selected' : ''}>단편</option><option value="series" ${oneshot ? '' : 'selected'}>연재 (여러 화)</option></select></label>
        <label>상태<select data-w="status" ${lock}>${STATUSES.map(k => `<option value="${k}" ${st.status === k ? 'selected' : ''}>${STATUS_LABEL[k]}</option>`).join('')}</select></label>
        ${oneshot ? '' : `<label>${totalLabel}<input type="number" data-w="total" ${lock} min="1" value="${st.total}"></label>`}
        <label>${oneshot ? '전체 분량' : (outlineHasChars(f.work) ? '회별 분량 (개요에 글자 수가 없는 화)' : '회별 분량')} (글자)<input type="number" data-w="chapterChars" ${lock} min="1" step="500" value="${st.chapterChars}"></label>
        <label>한 번에 쓸 분량 (글자)<input type="number" data-w="partChars" ${lock} min="1" step="100" value="${st.partChars}"></label>
        <label>댓글 한 번에<input type="number" data-w="commentCount" ${lock} min="1" value="${st.commentCount}"></label>
    </div>
    <label class="stff-wlabel">대략적인 전개 <small>선택 · 아무 언어나 OK</small></label>
    <textarea data-w="plot" ${lock} ${maxAttr('plot')} rows="3" placeholder="예: 둘이 처음 만난 날로 돌아가는 회귀물. 중반에 오해가 생기고, 마지막엔 화해하며 끝.">${esc(st.plot)}</textarea>
    <p class="stff-whint">본문은 "한 번에 쓸 분량"씩 나눠서 만들어요. 화 분량에 닿으면 그 화가 끝나요.${lock ? ' <b>이 작품을 만드는 동안에는 설정·요약·개요를 바꿀 수 없어요.</b>' : ''}</p>`;
}

function workBriefHtml(f) {
    const w = f.work;
    const b = busy?.ficId === f.id;
    return `<p class="stff-whint">채팅·기억·월드 인포를 이 작품에 필요한 만큼만 한 번 정리해 두고, 개요·본문을 만들 때마다 이걸 써요. 직접 고쳐도 돼요.</p>
        <textarea data-w="brief" ${lockAttr(f)} ${maxAttr('brief')} rows="6" placeholder="아직 없어요. 개요나 본문을 처음 만들 때 자동으로 만들어져요.">${esc(w.brief)}</textarea>
        <div class="stff-wrow">
            ${w.brief.trim() ? '<button class="stff-btn" data-act="w-brief-view"><i class="fa-solid fa-expand"></i> 전체 보기</button>' : ''}
            <button class="stff-btn" data-act="w-brief" ${busy ? 'disabled' : ''}>${b && busy.what === 'brief' ? '<i class="fa-solid fa-spinner fa-spin"></i> ' : ''}${w.brief.trim() ? '다시 만들기' : '지금 만들기'}</button>
        </div>`;
}

function workOutlineHtml(f) {
    const w = f.work;
    const lock = lockAttr(f);
    // a length field per chapter once the model decides them (or any chapter already has one)
    const showChars = w.setup.aiChars || outlineHasChars(w);
    const rows = w.outline.map((c, i) => `<div class="stff-orow">
        <div class="stff-orow-head"><b>${esc(SITE_WORDS[f.site].chapter(i + 1))}</b><input type="text" data-wo="title" data-i="${i}" ${lock} ${maxAttr('chapterTitle')} aria-label="${i + 1}화 제목" value="${esc(c.title)}" placeholder="제목">${c.title_tr ? `<small>${esc(c.title_tr)}</small>` : ''}</div>
        <textarea data-wo="plan" data-i="${i}" ${lock} ${maxAttr('plan')} aria-label="${i + 1}화 개요" rows="2" placeholder="이 화에서 일어날 일">${esc(c.plan)}</textarea>
        ${showChars ? `<label class="stff-orow-chars">글자 수<input type="number" data-wo="chars" data-i="${i}" ${lock} min="1" step="100" value="${chapterCharsValue(c.chars) || ''}" placeholder="${w.setup.chapterChars} (회별 분량)" aria-label="${i + 1}화 글자 수"></label>` : ''}
    </div>`).join('');
    const canAdd = w.setup.kind === 'series' && w.setup.status === 'ongoing' && w.outline.length;
    const per = Number(f.length) ? `${num(f.length)}${f.site === 'ao3' ? '단어' : '자'} · ${num(f.chapters)}화` : '';
    return `<p class="stff-whint">화마다 제목과 할 일을 짧게 정해요. 없어도 본문은 쓸 수 있고, 고쳐 두면 그대로 따라 써요.</p>
        ${rows || '<p class="stff-whint">아직 개요가 없어요.</p>'}
        <label class="stff-check stff-wcheck"><input type="checkbox" data-w="aiChars" ${lock} ${w.setup.aiChars ? 'checked' : ''}><span>개요를 만들 때 화별 글자 수도 AI가 정하기</span></label>
        <p class="stff-whint">켜면 AI가 목록에 나온 분량${per ? `(${per})` : ''}과 작품 소개를 보고 화마다 글자 수를 정해요. 조용한 화는 짧게, 중요한 화는 길게 나눠요. 정한 글자 수는 위의 칸에서 고칠 수 있고, 비워 둔 화는 회별 분량을 써요.</p>
        <div class="stff-wrow">
            ${w.outline.length ? '<button class="stff-btn" data-act="w-outline-view"><i class="fa-solid fa-expand"></i> 전체 보기</button>' : ''}
            <button class="stff-btn" data-act="w-outline" ${busy ? 'disabled' : ''}>${w.outline.length ? '개요 다시 만들기' : '개요 만들기'}</button>
            ${canAdd ? `<button class="stff-btn" data-act="w-outline-add" ${busy ? 'disabled' : ''}>다음 화 개요 추가</button>` : ''}
        </div>`;
}

// ---- 전체 보기 (the canon brief / outline in a large reading popup) ------------------------
const readText = (t) => `<div class="stff-read-text">${esc(String(t ?? '').trim())}</div>`;

/** The canon brief as it is now (also what is being typed in its box). */
export function briefReadHtml(f) {
    return readText(f.work.brief);
}

/** Every chapter of the outline: its title (and translation), what happens in it and its length when one is set. */
export function outlineReadHtml(f) {
    const words = SITE_WORDS[f.site];
    return f.work.outline.map((c, i) => {
        const chars = chapterCharsValue(c.chars);
        return `<section class="stff-read-ch">
            <h4>${esc(words.chapter(i + 1))}${c.title ? `: ${esc(c.title)}` : ''}</h4>
            ${c.title_tr ? `<p class="stff-read-sub">${esc(c.title_tr)}</p>` : ''}
            ${String(c.plan ?? '').trim() ? readText(c.plan) : '<p class="stff-read-sub">(적힌 내용 없음)</p>'}
            ${chars ? `<p class="stff-read-sub">글자 수 ${num(chars)}자</p>` : ''}
        </section>`;
    }).join('');
}

function workDataHtml(f) {
    const sz = storeSizes();
    const all = sz ? sz.list + sz.works : 0;
    return `<p class="stff-whint">이 작품 데이터 <b>${fmtBytes(workSize(f))}</b> · 이 채팅의 팬픽 데이터 전체 ${fmtBytes(all)}. 채팅 파일과 따로, 실리태번 서버의 파일로 저장돼요. 이 작품의 본문은 작품을 열 때만 불러와요.</p>
        <div class="stff-wrow">
            <button class="stff-btn" data-act="w-export-json"><i class="fa-solid fa-file-code"></i> JSON으로 내보내기</button>
            <button class="stff-btn" data-act="w-export-md"><i class="fa-brands fa-markdown"></i> Markdown으로 내보내기</button>
        </div>
        <p class="stff-whint">JSON은 다른 채팅에서 목록 위의 <i class="fa-solid fa-file-import"></i> 가져오기로 다시 넣을 수 있어요(설정·개요·본문·댓글 모두). Markdown은 읽기용이에요.</p>`;
}

/** A folding section of the work page; its content is only made while it is open (see fillWorkSection). */
function workSection(id, title, f, openDefault) {
    const open = workSecOpen.has(id) || (openDefault && !workSecClosed.has(id));
    return `<details class="stff-wsec" data-wsec="${id}" ${open ? 'open' : ''}><summary>${title}</summary><div class="stff-wsec-body">${open ? SECTION_HTML[id](f) : ''}</div></details>`;
}

const SECTION_HTML = {
    setup: (f) => workSetupHtml(f),
    brief: (f) => workBriefHtml(f),
    outline: (f) => workOutlineHtml(f),
    data: (f) => workDataHtml(f),
};

/** A section of the work page was opened: its content is made now. */
export function fillWorkSection(details) {
    const id = details?.dataset?.wsec;
    const body = details?.querySelector('.stff-wsec-body');
    const f = ui.view === 'work' ? findFic(ui.openFicId) : null;
    if (!f || !body || !SECTION_HTML[id] || body.childElementCount) return;
    workOf(f);
    body.innerHTML = SECTION_HTML[id](f);
}

// Up to this many chapters every chapter button is shown; past it, the first and last ones, those around
// the open chapter and a box to jump to any chapter number
const NAV_ALL = 40;

function chapterNavHtml(f, w, ci) {
    const st = w.setup;
    const words = SITE_WORDS[f.site];
    let idx;
    if (st.total <= NAV_ALL) idx = Array.from({ length: st.total }, (_, i) => i);
    else {
        const set = new Set([0, 1, st.total - 2, st.total - 1]);
        for (let i = Math.max(0, ci - 6); i <= Math.min(st.total - 1, ci + 6); i++) set.add(i);
        idx = [...set].sort((a, b) => a - b);
    }
    let prev = -1;
    const btns = idx.map((i) => {
        const gap = i > prev + 1 ? '<span class="stff-chap-gap" aria-hidden="true">…</span>' : '';
        prev = i;
        const c = w.chapters[i];
        const state = c?.done ? 'done' : c?.parts?.length ? 'part' : '';
        return `${gap}<button class="${i === ci ? 'on' : ''} ${state}" data-act="w-chap" data-i="${i}" ${i === ci ? 'aria-current="true"' : ''}>${esc(words.chapter(i + 1))}${state === 'done' ? ' <i class="fa-solid fa-check" aria-label="완료"></i>' : ''}</button>`;
    }).join('');
    const jump = st.total > NAV_ALL
        ? `<label class="stff-chap-jump">화 이동 <input type="number" data-wjump min="1" max="${st.total}" placeholder="${ci + 1}" aria-label="이동할 화 번호 (1~${st.total})"></label>`
        : '';
    const add = st.status === 'ongoing' ? '<button class="stff-chap-add" data-act="w-addch" title="한 화 늘리기" aria-label="한 화 늘리기"><i class="fa-solid fa-plus"></i></button>' : '';
    return `<div class="stff-chapnav">${jump}${btns}${add}</div>`;
}

function workLowerHtml(f) {
    const w = workOf(f);
    const st = w.setup;
    const words = SITE_WORDS[f.site];
    const ci = Math.min(Math.max(0, ui.openChapter), st.total - 1);
    const ch = w.chapters[ci] ?? { parts: [], done: false, comments: [] };
    const len = chapterChars(ch);
    const size = chapterSize(w, ci);
    const mine = busy?.ficId === f.id;
    const translation = resolvedTranslation();

    const nav = st.kind === 'oneshot' ? '' : chapterNavHtml(f, w, ci);

    const title = w.outline[ci]?.title;
    const heading = st.kind === 'oneshot' ? '' : `<h3 class="stff-chap-title">${esc(words.chapter(ci + 1))}${title ? `: ${esc(title)}` : ''}</h3>`;
    const status = mine ? `<div class="stff-wbusy"><i class="fa-solid fa-spinner fa-spin"></i> ${esc(busy.label)}…</div>` : '';
    const untranslated = translation && ch.parts.some(p => p.trLang !== translation) && !sameLanguage(translation, ficLanguage(f));
    const canWrite = !busy;
    const textCtl = `<div class="stff-wrow stff-wctl">
        <span class="stff-wcount">${num(len)} / ${num(size)}자${chapterCharsValue(w.outline[ci]?.chars) ? ' (개요)' : ''}${ch.done ? ' · 이 화 완료' : ''}</span>
        ${!ch.done ? `<button class="stff-btn primary" data-act="w-write" ${canWrite ? '' : 'disabled'}><i class="fa-solid fa-feather"></i> ${ch.parts.length ? '이어 쓰기' : '쓰기 시작'} (약 ${num(nextPart(st, len, size).target)}자)</button>` : ''}
        ${!ch.done && ch.parts.length ? `<button class="stff-btn" data-act="w-end" ${canWrite ? '' : 'disabled'} title="더 쓰지 않고 이 화를 끝난 것으로 해요">여기서 이 화 끝내기</button>` : ''}
        ${ch.parts.length ? `<button class="stff-btn" data-act="w-redo" ${canWrite ? '' : 'disabled'}>마지막 부분 다시 쓰기</button><button class="stff-btn" data-act="w-dellast" ${canWrite ? '' : 'disabled'}>마지막 부분 지우기</button>` : ''}
        ${untranslated ? `<button class="stff-btn" data-act="w-tr" ${canWrite ? '' : 'disabled'}><i class="fa-solid fa-language"></i> 이 화 번역</button>` : ''}
        ${ch.done && ci + 1 < st.total ? `<button class="stff-btn primary" data-act="w-chap" data-i="${ci + 1}">${esc(words.chapter(ci + 2))}로 <i class="fa-solid fa-arrow-right"></i></button>` : ''}
    </div>`;

    const comments = ch.comments ?? [];
    // comments made before 번역 was turned on (or in another reading language) can be translated afterwards
    const cmtUntranslated = translation && !sameLanguage(translation, ficLanguage(f)) ? comments.filter(x => x.trLang !== translation).length : 0;
    const commentsHtml = ch.parts.length ? `<div class="stff-wcomments">
        <h4>${esc(words.comments)} <span>${comments.length}</span></h4>
        ${comments.length ? `<ul class="stff-cmt-list">${commentsListHtml(f, comments, ci)}</ul>` : `<p class="stff-cmt-none">${esc(words.none)}</p>`}
        <div class="stff-wrow">
            <button class="stff-btn" data-act="w-comments" ${canWrite ? '' : 'disabled'}><i class="fa-regular fa-comments"></i> ${comments.length ? '댓글 더 만들기' : '댓글 만들기'} (${st.commentCount}개)</button>
            ${cmtUntranslated ? `<button class="stff-btn" data-act="w-trcomments" ${canWrite ? '' : 'disabled'}><i class="fa-solid fa-language"></i> 댓글 번역 ${cmtUntranslated}</button>` : ''}
            ${comments.length ? `<button class="stff-btn" data-act="w-clearcomments" ${canWrite ? '' : 'disabled'}>이 화 댓글 지우기</button>` : ''}
        </div>
    </div>` : '';

    return `${nav}
        <div class="stff-wchapter">
            ${heading}
            <div class="stff-wtext">${ch.parts.length ? ch.parts.map((p, i) => partBlock(f, ci, p, i)).join('') : '<p class="stff-wempty">아직 본문이 없어요. 아래에서 쓰기 시작을 눌러 주세요.</p>'}</div>
            ${status}
            ${textCtl}
        </div>
        ${ch.parts.length ? SITE_FOOT[f.site]?.(f) ?? '' : ''}
        ${commentsHtml}
        ${SITE_END[f.site]?.(f) ?? ''}`;
}


export function renderWork() {
    const body = $id('stff_body');
    if (!body || ui.view !== 'work') return;
    const f = findFic(ui.openFicId);
    if (!f) { ui.view = 'list'; hooks.renderAll(); return; }
    const w = workOf(f);
    const top = body.scrollTop;
    if (isLocked(f) && SITE_GATES[f.site]) {
        // the work asks for its password first (what was typed survives a redraw)
        const typed = $id('stff_pass');
        const keep = typed ? { value: typed.value, type: typed.type, focused: document.activeElement === typed, msg: $id('stff_pass_msg')?.textContent ?? '' } : null;
        body.innerHTML = `<div class="stff-page stff-site-${f.site}"><div class="stff-work">${siteTop(f.site, getChatStore(), f)}${SITE_GATES[f.site](f)}</div></div>`;
        body.scrollTop = top;
        const box = $id('stff_pass');
        if (keep && box) {
            box.value = keep.value;
            box.type = keep.type;
            const show = body.querySelector('[data-act="w-pass-show"]');
            if (show && keep.type === 'text') { show.textContent = '非表示'; show.setAttribute('aria-pressed', 'true'); }
            const msg = $id('stff_pass_msg');
            if (msg) msg.textContent = keep.msg;
            if (keep.focused) box.focus({ preventScroll: true });
        }
        return;
    }
    const focus = rememberFocus(body);
    body.innerHTML = `<div class="stff-page stff-site-${f.site}"><div class="stff-work">
        ${siteTop(f.site, getChatStore(), f)}
        <div class="stff-whead">${f.site === 'ao3' ? `<ol class="stff-ao3-list">${renderAo3(f, true)}</ol>` : SITE_CARDS[f.site](f, true)}</div>
        <div class="stff-wtools">
            ${workSection('setup', '<i class="fa-solid fa-sliders"></i> 분량·전개 설정', f, !hasText(w))}
            ${workSection('brief', '<i class="fa-solid fa-scroll"></i> 원작 자료 요약', f, false)}
            ${workSection('outline', '<i class="fa-solid fa-list-ol"></i> 개요', f, false)}
            ${workSection('data', '<i class="fa-solid fa-box-archive"></i> 내보내기·용량', f, false)}
        </div>
        <div id="stff_wlower">${workLowerHtml(f)}</div>
    </div></div>`;
    body.scrollTop = top;
    restoreFocus(body, focus);
}

/** Redraws only the chapter list, the chapter and its comments (the setup form keeps focus and what is being typed). */
export function renderWorkLower() {
    const box = $id('stff_wlower');
    const f = findFic(ui.openFicId);
    if (!box || ui.view !== 'work' || !f) return;
    const focus = rememberFocus(box);
    box.innerHTML = workLowerHtml(f);
    restoreFocus(box, focus);
}

// Number fields of the setup: applied as typed, the lower part is redrawn a moment later — never inside a
// blur/change (a button click right after typing must not land on a redrawn button)

export function scheduleWorkRedraw(delay) {
    clearTimeout(ui.workRedrawTimer);
    ui.workRedrawTimer = setTimeout(() => { ui.workRedrawTimer = null; renderWorkLower(); hooks.renderBar(); }, delay);
}
