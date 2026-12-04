// Site pages: AO3, LOFTER, Postype, pixiv, Joara and pictBLand looks of a list and of a work's header
import { SITES } from './config.js';
import { esc, getSettings, hashStr, resolvedTranslation, truncate } from './core.js';
import { ui } from './state.js';
import { RATING_TEXT, WARNING_TEXT, writtenChapters } from './store.js';

// ---------------------------------------------------------------------------
// Site pages
// ---------------------------------------------------------------------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const PAGE_SIZE = 10;

// Words of each site shown around a work's text
export const SITE_WORDS = {
    ao3: { chapter: (n) => `Chapter ${n}`, comments: 'Comments', author: 'Author', none: 'No comments yet.' },
    lofter: { chapter: (n) => `第${n}篇`, comments: '评论', author: '作者', none: '还没有评论' },
    postype: { chapter: (n) => `${n}화`, comments: '댓글', author: '작성자', none: '아직 댓글이 없어요' },
    pixiv: { chapter: (n) => `第${n}話`, comments: 'コメント', author: '作者', none: 'まだコメントはありません' },
    joara: { chapter: (n) => `${n}화`, comments: '코멘트', author: '작가', none: '아직 코멘트가 없어요' },
    pictbland: { chapter: (n) => `第${n}話`, comments: 'コメント', author: '作者', none: 'まだコメントはありません。' },
};

export const num = (n) => Number(n || 0).toLocaleString('en-US');
const pad2 = (n) => String(n).padStart(2, '0');

/** Korean count style of Joara: 2,741 · 8.3만 · 252.9만 */
function koNum(n) {
    n = Number(n) || 0;
    if (n < 10000) return n.toLocaleString('en-US');
    const v = n / 10000;
    return `${v >= 100 ? Math.round(v) : Math.round(v * 10) / 10}만`;
}

function fmtDate(ts, style) {
    const d = new Date(ts || Date.now());
    const y = d.getFullYear(); const m = d.getMonth() + 1; const day = d.getDate();
    switch (style) {
        case 'ao3': return `${pad2(day)} ${MONTHS[m - 1]} ${y}`;
        case 'lofter': return y === new Date().getFullYear() ? `${pad2(m)}-${pad2(day)}` : `${y}-${pad2(m)}-${pad2(day)}`;
        case 'pixiv': return `${y}年${m}月${day}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
        case 'md': return y === new Date().getFullYear() ? `${pad2(m)}/${pad2(day)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}` : `${y}/${pad2(m)}/${pad2(day)}`;
        default: return `${y}.${pad2(m)}.${pad2(day)}`;
    }
}

/** The listing's translation, when it is in the current 번역 language (off or another language: none). */
function currentTr(f) {
    const translation = resolvedTranslation();
    return !!translation && f.trLang === translation;
}

export function shown(f, field, { block = false } = {}) {
    const orig = String(f[field] ?? '');
    const tr = currentTr(f) && !ui.showOriginal ? String(f[`${field}_tr`] ?? '') : '';
    const br = (t) => esc(t).replace(/\n/g, '<br>');
    if (!tr || tr === orig) return br(orig);
    if (getSettings().trDisplay === 'both') {
        return block ? `${br(orig)}<div class="stff-tr">${br(tr)}</div>` : `${br(orig)} <span class="stff-tr-inline">${br(tr)}</span>`;
    }
    return `<span title="${esc(orig)}">${br(tr)}</span>`;
}

function shownTag(f, i) {
    const orig = f.tags[i];
    const tr = currentTr(f) && !ui.showOriginal ? f.tags_tr?.[i] : '';
    if (!tr || tr === orig) return esc(orig);
    if (getSettings().trDisplay === 'both') return `${esc(orig)} <span class="stff-tr-inline">(${esc(tr)})</span>`;
    return `<span title="${esc(orig)}">${esc(tr)}</span>`;
}

export function coverStyle(f) {
    const h = hashStr(f.title + f.author);
    const a = h % 360;
    const b = (a + 40 + (h >> 9) % 80) % 360;
    return `background: linear-gradient(135deg, hsl(${a} 55% 62%), hsl(${b} 50% 42%));`;
}

/** Attributes of a list card: opens the work when clicked (not on the work page's own header). */
function cardAttrs(f, header) {
    return header ? '' : ` data-open="${esc(f.id)}" tabindex="0" role="link" aria-label="${esc(`${f.title} — ${f.author}`)} (열기)"`;
}

/** Buttons in the card's corner: 작품 정보 고치기 (also on the work page's header) and 지우기 (list only). */
function delBtn(f, header) {
    const edit = `<button class="stff-editfic${header ? ' in-header' : ''}" data-act="edit-fic" data-id="${esc(f.id)}" title="작품 정보 고치기" aria-label="${esc(f.title)} 작품 정보 고치기"><i class="fa-solid fa-pen"></i></button>`;
    if (header) return edit;
    return `${edit}<button class="stff-del" data-act="del" data-id="${esc(f.id)}" title="이 작품 지우기" aria-label="${esc(f.title)} 지우기"><i class="fa-solid fa-xmark"></i></button>`;
}

function writtenBadge(f, header) {
    const n = header ? 0 : writtenChapters(f);
    if (!n) return '';
    return `<span class="stff-written" title="본문을 쓴 화"><i class="fa-solid fa-book-open"></i> ${n}</span>`;
}

function fandomName(st) {
    return st?.fandom?.trim() || '';
}

// ---- AO3 -------------------------------------------------------------------
function ao3Squares(f) {
    const ratingCls = { G: 'g', T: 't', M: 'm', E: 'e', NR: 'nr' }[f.rating];
    const cat = f.category.length > 1 ? 'multi' : ({ 'F/F': 'ff', 'F/M': 'fm', Gen: 'gen', 'M/M': 'mm', Multi: 'multi', Other: 'other' }[f.category[0]] ?? 'none');
    const catLabel = f.category.length ? f.category.join(', ') : 'No category';
    const warn = f.warnings.includes('none') ? 'none' : (f.warnings.includes('unwarned') && f.warnings.length === 1 ? 'unwarned' : 'yes');
    const complete = f.status === 'complete';
    return `<ul class="stff-ao3-req">
        <li class="r-${ratingCls}" title="${esc(RATING_TEXT[f.rating])}">${esc(f.rating === 'NR' ? '' : f.rating)}</li>
        <li class="c-${cat}" title="${esc(catLabel)}"></li>
        <li class="w-${warn}" title="${esc(f.warnings.map(w => WARNING_TEXT[w]).join(', '))}">${warn === 'yes' ? '!' : (warn === 'unwarned' ? '?' : '')}</li>
        <li class="s-${complete ? 'done' : 'wip'}" title="${complete ? 'Complete Work' : 'Work in Progress'}">${complete ? '✓' : ''}</li>
    </ul>`;
}

export function renderAo3(f, header = false) {
    const tag = (t) => `<li><a>${t}</a></li>`;
    const warnTags = f.warnings.map(w => `<li class="warn"><strong><a>${esc(WARNING_TEXT[w])}</a></strong></li>`).join('');
    const rels = f.relationships.map(r => tag(esc(r))).join('');
    const chars = f.characters.map(r => tag(esc(r))).join('');
    const free = f.tags.map((_, i) => tag(shownTag(f, i))).join('');
    const chapters = `${f.chapters}/${f.total || '?'}`;
    const language = f.lang || SITES.ao3.lang;
    return `<li class="stff-ao3-work"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-ao3-head">
            ${ao3Squares(f)}
            <h4 class="stff-ao3-heading"><a class="stff-ao3-title">${shown(f, 'title')}</a> by <a class="stff-ao3-author">${esc(f.author)}</a> ${writtenBadge(f, header)}</h4>
            <h5 class="stff-ao3-fandoms"><a>${esc(f.fandom || 'Original Work')}</a></h5>
            <p class="stff-ao3-date">${fmtDate(f.stats.updated, 'ao3')}</p>
        </div>
        <ul class="stff-ao3-tags">${warnTags}${rels}${chars}${free}</ul>
        ${f.summary ? `<blockquote class="stff-ao3-summary">${shown(f, 'summary', { block: true })}</blockquote>` : ''}
        ${f.series ? `<h6 class="stff-ao3-series">Part ${Math.max(1, (hashStr(f.id) % 4) + 1)} of <a>${esc(f.series)}</a></h6>` : ''}
        <dl class="stff-ao3-stats">
            <dt>Language:</dt><dd>${esc(language)}</dd>
            <dt>Words:</dt><dd>${num(f.length)}</dd>
            <dt>Chapters:</dt><dd>${chapters}</dd>
            ${f.stats.comments ? `<dt>Comments:</dt><dd><a>${num(f.stats.comments)}</a></dd>` : ''}
            <dt>Kudos:</dt><dd><a>${num(f.stats.likes)}</a></dd>
            ${f.stats.bookmarks ? `<dt>Bookmarks:</dt><dd><a>${num(f.stats.bookmarks)}</a></dd>` : ''}
            <dt>Hits:</dt><dd>${num(f.stats.views)}</dd>
        </dl>
    </li>`;
}

function ao3Top() {
    return `<div class="stff-ao3-banner"><span class="stff-ao3-logo">Archive of Our Own</span><span class="stff-ao3-beta">beta</span></div>
        <div class="stff-ao3-nav"><span>Fandoms</span><span>Browse</span><span>Search</span><span>About</span></div>`;
}

function ao3Page(fics, st, extra, total) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    const heading = `${num(total)} Work${total === 1 ? '' : 's'}${fandom ? ` in <a>${esc(fandom)}</a>` : ''}`;
    return `<div class="stff-ao3">
        ${ao3Top()}
        <div class="stff-ao3-main">
            <h2 class="stff-ao3-h2">${heading}</h2>
            ${extra}
            <ol class="stff-ao3-list">${fics.map(f => renderAo3(f)).join('')}</ol>
        </div>
    </div>`;
}

// ---- LOFTER ----------------------------------------------------------------
function renderLofter(f, header = false) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const heat = f.stats.likes + f.stats.recommends + f.stats.comments;
    const coll = f.kind === 'series' || f.series
        ? `<div class="stff-lof-coll"><i class="fa-solid fa-layer-group"></i> 合集 · ${esc(f.series || f.title)} <span>${f.status === 'complete' ? `已完结 · 共${f.chapters}篇` : `更新至第${f.chapters}篇`}</span></div>`
        : '';
    return `<div class="stff-lof-card"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-lof-user">
            <span class="stff-lof-avatar" style="${coverStyle({ title: f.author, author: '' })}">${esc(Array.from(f.author)[0] ?? '?')}</span>
            <span class="stff-lof-name">${esc(f.author)}</span>
            ${writtenBadge(f, header)}
            <span class="stff-lof-time">${fmtDate(f.stats.updated, 'lofter')}</span>
        </div>
        <div class="stff-lof-title">${shown(f, 'title')}</div>
        ${f.summary ? `<div class="stff-lof-text">${shown(f, 'summary', { block: true })}</div>` : ''}
        ${coll}
        <div class="stff-lof-tags">${tags}</div>
        <div class="stff-lof-foot">
            <span>热度 ${num(heat)}</span>
            <span class="stff-lof-icons"><i class="fa-regular fa-comment"></i> ${num(f.stats.comments)} <i class="fa-solid fa-share-nodes"></i> ${num(f.stats.recommends)} <i class="fa-regular fa-heart"></i> ${num(f.stats.likes)}</span>
        </div>
    </div>`;
}

function lofterTop(st) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-lof-top"><span class="stff-lof-logo">LOFTER</span><span class="stff-lof-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '同人')}</span></div>`;
}

function lofterPage(fics, st, extra, total) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-lof">
        ${lofterTop(st)}
        ${fandom ? `<div class="stff-lof-taghead"><b>#${esc(fandom)}</b><span>${num(total)} 篇内容</span></div>` : ''}
        <div class="stff-lof-tabs"><span class="on">最新</span><span>热门</span><span>文章</span></div>
        ${extra}
        <div class="stff-lof-list">${fics.map(f => renderLofter(f)).join('')}</div>
    </div>`;
}

// ---- Postype ---------------------------------------------------------------
function renderPostype(f, header = false) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const adult = f.rating === 'E';
    return `<div class="stff-pt-card"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-pt-body">
            ${f.series ? `<div class="stff-pt-series">${esc(f.series)} · ${f.chapters}화${f.status === 'complete' ? ' (완결)' : ''}</div>` : ''}
            <div class="stff-pt-title">${adult ? '<span class="stff-pt-adult">성인</span>' : ''}${shown(f, 'title')} ${writtenBadge(f, header)}</div>
            ${f.summary ? `<div class="stff-pt-sub">${shown(f, 'summary', { block: true })}</div>` : ''}
            ${f.paid ? `<div class="stff-pt-paid"><i class="fa-solid fa-lock"></i> 이 아래로 유료 포스트예요 · <b>${num(f.stats.price)} P</b></div>` : ''}
            <div class="stff-pt-tags">${tags}</div>
            <div class="stff-pt-meta">
                <span class="stff-pt-ch"><span class="stff-pt-chav" style="${coverStyle({ title: f.author, author: 'x' })}"></span>${esc(f.author)}</span>
                <span>${fmtDate(f.stats.updated)}</span>
                <span><i class="fa-regular fa-heart"></i> ${num(f.stats.likes)}</span>
                <span><i class="fa-regular fa-comment"></i> ${num(f.stats.comments)}</span>
            </div>
        </div>
        <div class="stff-pt-thumb" style="${coverStyle(f)}"><span>${esc(truncate(f.title, 18))}</span></div>
    </div>`;
}

function postypeTop(st) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-pt-top"><span class="stff-pt-logo">POSTYPE</span><span class="stff-pt-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom ? `#${fandom}` : '2차 창작')}</span></div>`;
}

function postypePage(fics, st, extra, total) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-pt">
        ${postypeTop(st)}
        <div class="stff-pt-tabs"><span class="on">포스트</span><span>시리즈</span><span>채널</span></div>
        ${fandom ? `<div class="stff-pt-count">#${esc(fandom)} 포스트 ${num(total)}개</div>` : ''}
        ${extra}
        <div class="stff-pt-list">${fics.map(f => renderPostype(f)).join('')}</div>
    </div>`;
}

// ---- pixiv -----------------------------------------------------------------
function renderPixiv(f, header = false) {
    const tags = [f.fandom, ...f.relationships].filter(Boolean).map(t => `<span>#${esc(t)}</span>`).join('')
        + f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('');
    const minutes = Math.max(1, Math.round(f.length / 500));
    const r18 = f.rating === 'E' ? '<span class="stff-px-r18">R-18</span>' : '';
    return `<div class="stff-px-card"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-px-cover" style="${coverStyle(f)}">
            ${r18}
            <span class="stff-px-covertitle">${esc(truncate(f.title, 24))}</span>
            ${f.series ? `<span class="stff-px-coverseries"><i class="fa-solid fa-book"></i> ${f.chapters}</span>` : ''}
        </div>
        <div class="stff-px-main">
            ${f.series ? `<div class="stff-px-series"><i class="fa-solid fa-book"></i> ${esc(f.series)} #${f.chapters}</div>` : ''}
            <div class="stff-px-title">${shown(f, 'title')} ${writtenBadge(f, header)}</div>
            <div class="stff-px-author"><span class="stff-px-av" style="${coverStyle({ title: f.author, author: 'p' })}"></span>${esc(f.author)}</div>
            <div class="stff-px-len">${num(f.length)}文字 · 約${minutes}分</div>
            <div class="stff-px-tags">${tags}</div>
            ${f.summary ? `<div class="stff-px-caption">${shown(f, 'summary', { block: true })}</div>` : ''}
            <div class="stff-px-stats">
                <span><i class="fa-solid fa-face-smile"></i> ${num(f.stats.likes)}</span>
                <span><i class="fa-solid fa-heart"></i> ${num(f.stats.bookmarks)}</span>
                <span><i class="fa-solid fa-eye"></i> ${num(f.stats.views)}</span>
                <span class="stff-px-date">${fmtDate(f.stats.updated, 'pixiv')}</span>
            </div>
        </div>
    </div>`;
}

function pixivTop(st) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-px-top"><span class="stff-px-logo">pixiv</span><span class="stff-px-search"><i class="fa-solid fa-magnifying-glass"></i> ${esc(fandom || '小説')}</span></div>`;
}

function pixivPage(fics, st, extra, total) {
    const fandom = ui.selMode === 'work' ? fandomName(st) : '';
    return `<div class="stff-px">
        ${pixivTop(st)}
        <div class="stff-px-tabs"><span>トップ</span><span>イラスト</span><span>マンガ</span><span class="on">小説</span></div>
        ${fandom ? `<div class="stff-px-head"><b>${esc(fandom)}</b>の小説 <span>${num(total)}件</span></div>` : ''}
        ${extra}
        <div class="stff-px-list">${fics.map(f => renderPixiv(f)).join('')}</div>
    </div>`;
}

// ---- Joara (mobile search result look) -------------------------------------
function joaraTitlePrefix(f) {
    const t = String(f.title ?? '').trim();
    return !t.startsWith('[') && f.fandom ? `[${esc(f.fandom)}] ` : '';
}

function renderJoara(f, header = false) {
    const status = f.status === 'complete' ? '완결' : '무료 연재';
    const chips = [f.fandom, f.genre].filter(Boolean).map(t => `<span>${esc(t)}</span>`).join('');
    return `<div class="stff-jr-row"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-jr-left">
            <div class="stff-jr-cover" style="${coverStyle(f)}">
                <span class="stff-jr-ctitle">${esc(truncate(f.title, 22))}</span>
                ${f.rating === 'E' ? '<b class="stff-jr-19">19</b>' : ''}
                <i class="fa-regular fa-star stff-jr-star"></i>
            </div>
            <div class="stff-jr-vote">투표하기 <i class="fa-solid fa-heart"></i></div>
        </div>
        <div class="stff-jr-info">
            <div class="stff-jr-meta">패러디 · ${status} · ${num(f.chapters)}화 ${writtenBadge(f, header)}</div>
            <div class="stff-jr-title">${joaraTitlePrefix(f)}${shown(f, 'title')}</div>
            <div class="stff-jr-author">${esc(f.author)}</div>
            ${f.summary ? `<div class="stff-jr-intro">${shown(f, 'summary', { block: true })}</div>` : ''}
            <div class="stff-jr-stats">
                <span><i class="fa-regular fa-eye"></i> ${koNum(f.stats.views)}</span>
                <span><i class="fa-solid fa-thumbs-up"></i> ${koNum(f.stats.likes)}</span>
                <span><i class="fa-solid fa-star"></i> ${koNum(f.stats.bookmarks)}</span>
                ${f.stats.comments ? `<span><i class="fa-solid fa-comment-dots"></i> ${koNum(f.stats.comments)}</span>` : ''}
            </div>
            ${chips ? `<div class="stff-jr-chips">${chips}</div>` : ''}
            ${f.tags.length && f.tags.some(Boolean) ? `<div class="stff-jr-tags">${f.tags.map((_, i) => `<span>#${shownTag(f, i)}</span>`).join('')}</div>` : ''}
        </div>
    </div>`;
}

function joaraTop(st, title = '') {
    const q = title || (ui.selMode === 'work' ? fandomName(st) : '') || '패러디';
    return `<div class="stff-jr-top"><i class="fa-solid fa-chevron-left"></i><span class="stff-jr-q">${esc(q)}</span><i class="fa-solid fa-magnifying-glass"></i><i class="fa-solid fa-sliders"></i></div>`;
}

function joaraPage(fics, st, extra, total) {
    const all = (st.lists.joara ?? []).filter(f => f.mode === ui.selMode);
    const keywords = all.filter(f => f.tags.length).length;
    return `<div class="stff-jr">
        ${joaraTop(st)}
        <div class="stff-jr-tabs"><span>전체 ${num(total)}</span><span class="on">제목 <b>${num(total)}</b></span><span>작가 0</span><span>키워드 ${num(keywords)}</span></div>
        ${extra}
        <div class="stff-jr-list">${fics.map(f => renderJoara(f)).join('')}</div>
    </div>`;
}

// ---- password form (pictBLand) ---------------------------------------------
/**
 * The box a locked work asks its password in. 답 보기 (the extension's own, in Korean) opens it with the answer shown,
 * for a reader who is stuck.
 */
function passForm({ send, back = '', placeholder = '' }) {
    return `<div class="stff-pass-box">
            <input id="stff_pass" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="${esc(placeholder)}" aria-label="パスワード">
            <button class="stff-pass-show" data-act="w-pass-show" aria-pressed="false">表示</button>
        </div>
        <p class="stff-pass-msg" id="stff_pass_msg" role="alert"></p>
        <div class="stff-pass-btns">${send}${back}</div>
        <button class="stff-pass-reveal" data-act="w-pass-reveal">막혔나요? 답 보기</button>`;
}

// ---- pictBLand (mobile look) ---------------------------------------------------
const tagChips = (f, icon = false) => f.tags.map((_, i) => `<span>${icon ? '<i class="fa-solid fa-tag"></i> ' : '#'}${shownTag(f, i)}</span>`).join('');

/** Works filed under the fandom (work mode) show it as their first tag. */
function pbTagsHtml(f, icon = false) {
    const lead = f.mode === 'work' && f.fandom && !f.tags.includes(f.fandom) ? `<span>${icon ? '<i class="fa-solid fa-tag"></i> ' : '#'}${esc(f.fandom)}</span>` : '';
    return lead + tagChips(f, icon);
}

/** The picture of a list entry: the site's "Follower Only" / "Locked Works" covers, or a blurred book. */
function pbThumb(f) {
    const plain = hashStr(`${f.id}pb`) % 3 === 0;   // some authors keep their own cover anyway
    if (f.followers && !plain) return '<div class="stff-pb-ph"><i class="fa-solid fa-user-lock"></i><b>Follower Only</b><small>フォロワー限定公開作品</small></div>';
    if (f.lock && !plain) return '<div class="stff-pb-ph"><i class="fa-solid fa-lock"></i><b>Locked Works</b><small>この作品は作者によってロックがかけられています</small></div>';
    return '<div class="stff-pb-ph blur"><i class="fa-solid fa-book-open"></i></div>';
}

function pbUser(f, big = false) {
    return `<span class="stff-pb-user"><span class="stff-pb-av${big ? ' big' : ''}" style="${coverStyle({ title: f.author, author: 'b' })}"></span>${esc(f.author)}</span>`;
}

function renderPictbland(f, header = false) {
    if (header) return pictblandHead(f);
    return `<div class="stff-pb-item"${cardAttrs(f, header)}>
        ${delBtn(f, header)}
        <div class="stff-pb-row1">
            <span class="stff-pb-type">小説</span>${f.lock ? '<span class="stff-pb-key">鍵付</span>' : ''}${f.followers ? '<span class="stff-pb-fol">フォロ限</span>' : ''}${writtenBadge(f, header)}
            <span class="stff-pb-date">${fmtDate(f.stats.updated, 'md')}</span>
        </div>
        <div class="stff-pb-row2">
            <div class="stff-pb-left">${pbThumb(f)}<div class="stff-pb-len">${num(f.length)}字</div></div>
            <div class="stff-pb-main">
                ${f.series ? `<div class="stff-pb-series"><i class="fa-solid fa-book"></i> ${esc(f.series)}</div>` : ''}
                <div class="stff-pb-title">${shown(f, 'title')}</div>
                ${f.summary ? `<div class="stff-pb-cap">${shown(f, 'summary', { block: true })}</div>` : ''}
                <div class="stff-pb-tags">${pbTagsHtml(f)}</div>
            </div>
        </div>
        <div class="stff-pb-row3">${pbUser(f)}<span class="stff-pb-sq"><i class="fa-regular fa-star"></i></span><span class="stff-pb-sq"><i class="fa-solid fa-arrow-up-right-from-square"></i></span></div>
    </div>`;
}

/** The top of a novel's page (the work page's header). */
function pictblandHead(f) {
    return `<div class="stff-pb-novel">
        ${delBtn(f, true)}
        <div class="stff-pb-ntitle"><h2>${shown(f, 'title')}</h2><span class="stff-pb-round"><i class="fa-solid fa-info"></i></span><span class="stff-pb-round"><i class="fa-solid fa-ellipsis"></i></span></div>
        ${pbUser(f, true)}
        ${f.series ? `<div class="stff-pb-series"><i class="fa-solid fa-book"></i> ${esc(f.series)}</div>` : ''}
        ${f.summary ? `<div class="stff-pb-ncap">${shown(f, 'summary', { block: true })}</div>` : ''}
        <div class="stff-pb-chips">${pbTagsHtml(f, true)}</div>
        <div class="stff-pb-nbtns"><span class="stff-pb-obtn"><i class="fa-regular fa-image"></i> 表紙を表示</span><span class="stff-pb-obtn"><i class="fa-solid fa-book-open"></i> 小説のみ表示</span></div>
    </div>`;
}

function pictblandTop() {
    return `<div class="stff-pb-top"><i class="fa-solid fa-bars"></i><span class="stff-pb-logo"><span><b>pict</b><b class="bl">BLand</b></span><small>illustration and novel SNS</small></span><i class="fa-solid fa-magnifying-glass"></i><i class="fa-regular fa-bell"></i></div>`;
}

function pictblandPage(fics, st, extra, total) {
    const q = ui.selMode === 'real' ? 'nmmn' : (fandomName(st) || '小説');
    // the tags used most by the works of this list
    const counts = new Map();
    for (const f of (st.lists.pictbland ?? []).filter(x => x.mode === ui.selMode)) for (const t of f.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    const popular = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([t]) => t);
    return `<div class="stff-pb">
        ${pictblandTop()}
        <div class="stff-pb-head">
            <div class="stff-pb-h1"><b>${esc(q)}の作品</b><span>${num(total)}件</span></div>
            <div class="stff-pb-sorts">
                <div class="stff-pb-seg"><span>人気順 <i class="fa-solid fa-circle-check"></i></span><span class="on">新着順</span></div>
                <div class="stff-pb-seg"><span class="on">すべて</span><span>イラスト</span><span>小説</span></div>
            </div>
            <div class="stff-pb-obtn wide"><i class="fa-solid fa-sliders"></i> 絞り込み</div>
            <div class="stff-pb-two"><span class="stff-pb-obtn"><i class="fa-solid fa-rss"></i> アンテナに登録</span><span class="stff-pb-obtn"><i class="fa-regular fa-eye-slash"></i> 除外に登録</span></div>
            ${popular.length ? `<div class="stff-pb-poplabel">検索結果の人気タグ</div><div class="stff-pb-chips">${popular.map(t => `<span><i class="fa-solid fa-tag"></i> ${esc(t)}</span>`).join('')}</div>` : ''}
        </div>
        ${extra}
        <div class="stff-pb-list">${fics.map(f => renderPictbland(f)).join('')}</div>
    </div>`;
}

function pictblandGate(f) {
    return `<div class="stff-pb-gate">
        <h2>この作品にはパスワードが掛かっています</h2>
        <p class="stff-pb-gnote">閲覧するにはパスワードを入力してください。(パスワードの内容に関するご質問は運営では受け付けておりません。投稿者に直接ご確認ください。)</p>
        <div class="stff-pb-gcard">
            <div class="stff-pb-gtitle">${shown(f, 'title')}</div>
            <div class="stff-pb-chips">${pbTagsHtml(f)}</div>
            ${f.summary ? `<div class="stff-pb-glabel">作品の説明</div><div class="stff-pb-gdesc">${shown(f, 'summary', { block: true })}</div>` : ''}
            ${f.pass_hint ? `<div class="stff-pb-hint">${shown(f, 'pass_hint', { block: true })}</div>` : ''}
            <label class="stff-pb-glabel" for="stff_pass">パスワード</label>
            ${passForm({
                send: '<button class="stff-pb-send" data-act="w-pass"><i class="fa-regular fa-paper-plane"></i> パスワード送信</button>',
                back: '<button class="stff-pb-back" data-act="to-list"><i class="fa-solid fa-arrow-left"></i> 戻る</button>',
            })}
        </div>
    </div>`;
}

/** Under the text of a chapter: ステキ！ (the site's like; how many is often kept private) */
function pictblandFoot(f) {
    const hidden = hashStr(`${f.id}suteki`) % 3 === 0;
    return `<div class="stff-pb-suteki">
        <div class="stff-pb-sbtns"><span class="stff-pb-sbtn main"><i class="fa-regular fa-heart"></i> ステキ！</span><span class="stff-pb-sbtn"><i class="fa-solid fa-lock"></i> 非公開ステキ</span><span class="stff-pb-sbtn sq"><i class="fa-regular fa-star"></i></span></div>
        <p>${hidden ? 'ステキ数は非公開です' : `ステキ！ ${num(f.stats.likes)}`}</p>
    </div>`;
}

/** After the comments: the author's card. */
function pictblandEnd(f) {
    const h = hashStr(`${f.author}pb`);
    return `<div class="stff-pb-poster"><h4>投稿ユーザー</h4><div class="stff-pb-pcard">${pbUser(f, true)}<div class="stff-pb-pnums">投稿 <b>${num(5 + (h % 120))}</b>　フォロー <b>${num(20 + ((h >>> 7) % 400))}</b></div></div></div>`;
}

export const SITE_PAGES = { ao3: ao3Page, lofter: lofterPage, postype: postypePage, pixiv: pixivPage, joara: joaraPage, pictbland: pictblandPage };
export const SITE_CARDS = { ao3: renderAo3, lofter: renderLofter, postype: renderPostype, pixiv: renderPixiv, joara: renderJoara, pictbland: renderPictbland };
/** A locked work's page (it asks for the password). */
export const SITE_GATES = { pictbland: pictblandGate };
/** Under a chapter's text / after its comments, where a site has something there. */
export const SITE_FOOT = { pictbland: pictblandFoot };
export const SITE_END = { pictbland: pictblandEnd };

export function siteTop(site, st, f) {
    switch (site) {
        case 'ao3': return ao3Top();
        case 'lofter': return lofterTop(st);
        case 'postype': return postypeTop(st);
        case 'pixiv': return pixivTop(st);
        case 'pictbland': return pictblandTop();
        default: return joaraTop(st, f?.title);
    }
}

export function pagerHtml(page, pages) {
    if (pages <= 1) return '';
    const from = Math.max(1, Math.min(page - 2, pages - 4));
    const to = Math.min(pages, from + 4);
    const nums = [];
    for (let p = from; p <= to; p++) nums.push(`<button data-act="page" data-page="${p}" class="${p === page ? 'on' : ''}" ${p === page ? 'aria-current="page"' : ''} aria-label="${p}페이지">${p}</button>`);
    return `<div class="stff-pager">
        <button data-act="page" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''} title="이전 페이지" aria-label="이전 페이지"><i class="fa-solid fa-chevron-left"></i></button>
        ${nums.join('')}
        <button data-act="page" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''} title="다음 페이지" aria-label="다음 페이지"><i class="fa-solid fa-chevron-right"></i></button>
    </div>`;
}
