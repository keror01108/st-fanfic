// A work as a file: JSON (can be brought back with 가져오기) and Markdown (to read anywhere)
import { SITES } from './config.js';
import { cleanWork, getChatStore, normFic, RATING_TEXT, STATUS_LABEL, str, syncListing } from './store.js';
import { num, SITE_WORDS } from './sites.js';

const EXPORT_FORMAT = 'st-fanfic-work';
const EXPORT_VERSION = 1;

/** File name made from a title (characters file systems refuse are replaced). */
function fileName(title, ext) {
    const base = String(title ?? '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'fanfic';
    return `${base}.${ext}`;
}

function downloadText(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function workJson(f) {
    return JSON.stringify({ format: EXPORT_FORMAT, version: EXPORT_VERSION, exportedAt: new Date().toISOString(), fic: f }, null, 2);
}

export function exportWorkJson(f) {
    downloadText(fileName(f.title, 'json'), workJson(f), 'application/json');
}

/** The work as Markdown: listing, then every chapter with its text and comments (translations under the originals). */
export function workMarkdown(f) {
    const w = f.work ?? { setup: {}, outline: [], chapters: [] };
    const words = SITE_WORDS[f.site] ?? SITE_WORDS.ao3;
    const quote = (t) => String(t ?? '').split('\n').map(l => `> ${l}`).join('\n');
    const out = [`# ${f.title}`];
    if (f.title_tr && f.title_tr !== f.title) out.push(`*${f.title_tr}*`);
    const st = w.setup ?? {};
    const shape = st.kind === 'oneshot' ? '단편' : `${num(st.total || f.chapters)}화 · ${STATUS_LABEL[st.status] ?? STATUS_LABEL[f.status] ?? ''}`;
    out.push('', [
        `- 사이트: ${SITES[f.site]?.label ?? f.site} (${f.mode === 'real' ? '현실 모드' : '작품 모드'})`,
        `- 작가: ${f.author}`,
        f.fandom ? `- 원작: ${f.fandom}` : '',
        `- 등급: ${RATING_TEXT[f.rating] ?? f.rating}`,
        `- 형태: ${shape}`,
        f.relationships?.length ? `- 관계: ${f.relationships.join(', ')}` : '',
        f.characters?.length ? `- 등장인물: ${f.characters.join(', ')}` : '',
        f.tags?.length ? `- 태그: ${f.tags.join(', ')}` : '',
        f.password ? `- 비밀번호: ${[f.password, ...(f.password_alts ?? [])].join(' / ')}${f.pass_hint ? ` (힌트: ${f.pass_hint})` : ''}` : '',
    ].filter(Boolean).join('\n'));
    if (f.summary) out.push('', quote(f.summary));
    if (f.summary_tr && f.summary_tr !== f.summary) out.push('', quote(f.summary_tr));
    const total = Math.max(w.chapters.length, st.kind === 'oneshot' ? 1 : 0);
    for (let i = 0; i < total; i++) {
        const ch = w.chapters[i];
        if (!ch?.parts?.length && !ch?.comments?.length) continue;
        const title = w.outline?.[i]?.title;
        out.push('', `## ${words.chapter(i + 1)}${title ? `: ${title}` : ''}`);
        for (const p of ch.parts ?? []) out.push('', String(p.text ?? '').trim());
        const tr = (ch.parts ?? []).filter(p => p.text_tr);
        if (tr.length) {
            out.push('', `### 번역${tr[0].trLang ? ` (${tr[0].trLang})` : ''}`);
            for (const p of tr) out.push('', String(p.text_tr).trim());
        }
        if (ch.comments?.length) {
            out.push('', `### ${words.comments} (${ch.comments.length})`, '');
            ch.comments.forEach((x, k) => {
                const reply = x.reply_to >= 0 && x.reply_to < k;
                const head = `${reply ? '  - ↳ ' : '- '}**${x.author}**${x.time ? ` (${x.time})` : ''}: `;
                out.push(`${head}${String(x.body ?? '').replace(/\n+/g, ' ')}`);
                if (x.body_tr && x.body_tr !== x.body) out.push(`${reply ? '    ' : '  '}  *${String(x.body_tr).replace(/\n+/g, ' ')}*`);
            });
        }
    }
    return `${out.join('\n')}\n`;
}

export function exportWorkMarkdown(f) {
    downloadText(fileName(f.title, 'md'), workMarkdown(f), 'text/markdown');
}

// ---- import ------------------------------------------------------------------
/** A work file read back. Throws (with a message for the user) when it is not one. */
export function readWorkFile(text) {
    let json;
    try { json = JSON.parse(text); } catch { throw new Error('JSON 파일을 읽지 못했어요.'); }
    if (json?.format !== EXPORT_FORMAT || !json.fic || typeof json.fic !== 'object') throw new Error('깡깡 팬픽션(팬픽 피드)에서 내보낸 작품 파일(JSON)이 아니에요.');
    if (Number(json.version) > EXPORT_VERSION) throw new Error('더 새 버전의 깡깡 팬픽션에서 내보낸 파일이에요. 확장을 업데이트한 뒤 가져와 주세요.');
    const o = json.fic;
    if (!SITES[o.site]) throw new Error('파일의 사이트를 알 수 없어요.');
    const mode = o.mode === 'real' ? 'real' : 'work';
    const f = normFic(o, o.site, mode, str(o.lang), str(o.trLang), { limited: false });   // everything it had, whatever the limits
    if (!f.title) throw new Error('파일에 작품 제목이 없어요.');
    f.at = Number(o.at) || f.at;
    const s = o.stats;
    if (s && typeof s === 'object' && ['views', 'likes', 'published', 'updated'].every(k => Number.isFinite(Number(s[k])))) {
        f.stats = { ...f.stats };
        for (const k of Object.keys(f.stats)) if (Number.isFinite(Number(s[k]))) f.stats[k] = Math.max(0, Math.round(Number(s[k])));
    }
    const w = cleanWork(o.work);
    if (w) {
        f.work = w;
        syncListing(f);
    }
    return f;
}

/** Puts an imported work at the top of the current chat's list of its site. */
export function addImportedWork(f) {
    const st = getChatStore();
    if (!st) throw new Error('먼저 채팅을 열어 주세요.');
    st.lists[f.site] = [f, ...(st.lists[f.site] ?? [])];
    return f;
}

/** Lets the user pick a .json file; resolves with its text (null when nothing was picked). */
export function pickJsonFile() {
    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.style.display = 'none';
        input.addEventListener('change', async () => {
            const file = input.files?.[0];
            input.remove();
            if (!file) { resolve(null); return; }
            try { resolve(await file.text()); } catch { resolve(null); }
        }, { once: true });
        input.addEventListener('cancel', () => { input.remove(); resolve(null); }, { once: true });
        document.body.appendChild(input);
        input.click();
    });
}
