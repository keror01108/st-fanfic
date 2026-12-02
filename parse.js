// Reading model replies: JSON pulled out of free text, cut-off arrays salvaged
// ---------------------------------------------------------------------------
// JSON from model replies
// ---------------------------------------------------------------------------

function escapeControlCharsInStrings(json) {
    let out = '';
    let inStr = false;
    let escaped = false;
    for (const ch of json) {
        if (inStr) {
            if (escaped) { out += ch; escaped = false; continue; }
            if (ch === '\\') { out += ch; escaped = true; continue; }
            if (ch === '"') { inStr = false; out += ch; continue; }
            if (ch === '\n') { out += '\\n'; continue; }
            if (ch === '\r') continue;
            if (ch === '\t') { out += '\\t'; continue; }
            out += ch;
        } else {
            if (ch === '"') inStr = true;
            out += ch;
        }
    }
    return out;
}

export function stripThinking(raw) {
    return String(raw ?? '').replace(/<think(?:ing)?>[\s\S]*?<\/think(?:ing)?>/gi, '');
}

export function extractJson(raw) {
    let text = stripThinking(raw).replace(/```(?:json)?/gi, '');
    try { return JSON.parse(text.trim()); } catch { /* text around it, or slightly broken */ }
    const tryRange = (open, close) => {
        const start = text.indexOf(open);
        const end = text.lastIndexOf(close);
        if (start < 0 || end <= start) return undefined;
        const json = text.slice(start, end + 1);
        try { return JSON.parse(json); } catch { /* fall through */ }
        try { return JSON.parse(escapeControlCharsInStrings(json).replace(/,\s*([}\]])/g, '$1')); } catch { return undefined; }
    };
    const o = text.indexOf('{');
    const a = text.indexOf('[');
    const order = a >= 0 && (o < 0 || a < o) ? [['[', ']'], ['{', '}']] : [['{', '}'], ['[', ']']];
    for (const [open, close] of order) {
        const v = tryRange(open, close);
        if (v !== undefined) return v;
    }
    if (o < 0 && a < 0) throw new Error('응답에서 JSON을 찾지 못했어요.');
    throw new SyntaxError('응답의 JSON 형식이 깨졌어요.');
}

/** When the reply was cut off (token limit), pull every complete object out of the array under `key`. */
export function salvageArray(raw, key) {
    const text = stripThinking(raw);
    const m = new RegExp(`"${key}"\\s*:\\s*\\[`).exec(text);
    if (!m) return [];
    const out = [];
    let depth = 0;
    let inStr = false;
    let escaped = false;
    let start = -1;
    for (let i = m.index + m[0].length; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inStr = false;
            continue;
        }
        if (ch === '"') { inStr = true; continue; }
        if (ch === '{') { if (depth === 0) start = i; depth++; continue; }
        if (ch === '}') {
            depth--;
            if (depth === 0 && start >= 0) {
                const chunk = text.slice(start, i + 1);
                try { out.push(JSON.parse(chunk)); } catch {
                    try { out.push(JSON.parse(escapeControlCharsInStrings(chunk).replace(/,\s*([}\]])/g, '$1'))); } catch { /* skip */ }
                }
                start = -1;
            }
            continue;
        }
        if (ch === ']' && depth === 0) break;
    }
    return out;
}
