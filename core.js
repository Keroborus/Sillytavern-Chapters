// Chapters: the parts that don't touch SillyTavern, so they can be tested on their own.

/** Characters SillyTavern can't put in a chat file name. */
export const cleanName = (s) => String(s ?? '').replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 150);

const CH_RE = /^(.*?)(\b(?:part|chapter|ch\.?)\s*)(\d+)(.*)$/i;

/** The chapter number a chat name ends in ("... - Part 1" → 1), or null. */
export function numberIn(name) {
    const m = String(name || '').match(CH_RE);
    return m ? Number(m[3]) : null;
}

/** What to suggest for the chat being finished: its own name, with " - Chapter N" added when it has no number. */
export function suggestOldName(name, n) {
    return numberIn(name) != null ? String(name) : `${name} - Chapter ${n}`;
}

/** "Story - Part 1" → "Story - Part 2"; "Story - Chapter 3 - The Gala" → "Story - Chapter 4"; anything else → "<name> - Chapter 2". */
export function suggestNewName(oldName, n) {
    const m = String(oldName || '').match(CH_RE);
    if (m) return `${m[1]}${m[2]}${Number(m[3]) + 1}`.trim();
    return `${oldName} - Chapter ${(n || 1) + 1}`;
}

/** Messages the story model sees (hidden ones and Summaryception's ghosted ones are told apart). */
const visible = (m) => m && (!m.is_system || m.extra?.sc_ghosted);

/**
 * The last `k` messages, copied, to open the next chapter with. Skips trailing system notes, un-hides
 * messages Summaryception had folded into a summary, and returns where the copy starts in the old chat.
 */
export function carryMessages(chat, k) {
    const idx = [];
    for (let i = chat.length - 1; i >= 0 && idx.length < k; i--) if (visible(chat[i])) idx.unshift(i);
    const msgs = idx.map((i) => {
        const m = structuredClone(chat[i]);
        if (m.extra?.sc_ghosted) { m.is_system = false; delete m.extra.sc_ghosted; }
        return m;
    });
    return { msgs, from: idx[0] ?? chat.length, to: idx[idx.length - 1] ?? -1 };
}

/** The newest tracker in the chat, or null. */
export function lastTracker(chat) {
    for (let i = chat.length - 1; i >= 0; i--) {
        const t = chat[i]?.tracker;
        if (t && typeof t === 'object' && Object.keys(t).length) return t;
    }
    return null;
}

// chat metadata keys that belong to one chat file and must not be copied
const DROP = new Set(['integrity', 'chat_id_hash', 'tainted', 'timedWorldInfo', 'lastInContextMessageId', 'summaryception', 'chapters']);

/**
 * The next chapter's chat metadata, built from the old chat's.
 * Everything is carried (Author's Note, persona, chat variables, Data Bank files, other extensions' settings)
 * except per-file bookkeeping. State that counts messages is moved to the new chat's numbering.
 * @param {object} old  the old chat's chat_metadata
 * @param {object} o    { book, integrity, offset, count, oldHighest, from, chapter, skip }
 *   skip: metadata keys of extensions that are switched off; they aren't carried
 *   offset: index of the first copied message in the new chat; count: copied messages; from: their first index in the old chat
 */
export function carryMetadata(old, o) {
    const meta = {};
    const skip = new Set(o.skip || []); // state of extensions that are off: it stays in the old chapter
    for (const [k, v] of Object.entries(old || {})) if (!DROP.has(k) && !skip.has(k)) meta[k] = structuredClone(v);
    const last = o.offset + o.count - 1; // index of the newest message in the new chat

    meta.integrity = o.integrity;
    if (o.book) meta.world_info = o.book;
    meta.chapters = o.chapter;
    // Summaryception starts clean: the recap in the lorebook stands in for its summaries.
    if (!skip.has('summaryception')) meta.summaryception = { layers: [], summarizedUpTo: -1, ghostedIndices: [] };

    if (meta.smartMemory && typeof meta.smartMemory === 'object') {
        const s = meta.smartMemory;
        // memories, people, arcs and the state ledger come along; the running summary is the old chapter's
        s.lastExtractCutoff = last;
        s.lastInjectionRefresh = last;
        s.summary = '';
        delete s.summaryEnd; delete s.summaryUpdated;
        s.sceneHistory = [];
        s.lastActive = Date.now();
    }
    if (meta.livingWorld && typeof meta.livingWorld === 'object') {
        const w = meta.livingWorld;
        // meters, NPCs, history and follow-ups stay; the reply counter recounts in the new chat
        w.lastCount = null;
        w.pending = [];
        w.catchUp = null;
    }
    if (meta.STMemoryBooks && typeof meta.STMemoryBooks === 'object') {
        const b = meta.STMemoryBooks;
        b.sceneStart = null; b.sceneEnd = null;
        delete b.highestMemoryProcessed; delete b.highestMemoryProcessedManuallySet;
        // copied messages already saved as memories in the old chat aren't saved again
        const h = Number(o.oldHighest);
        if (Number.isFinite(h) && h >= o.from) b.highestMemoryProcessed = Math.min(last, o.offset + (h - o.from));
    }
    const worn = meta.wardrobe?.worn;
    if (worn && typeof worn === 'object') for (const r of Object.values(worn)) if (r && typeof r === 'object') r.at = last;
    return meta;
}

/** Milestone lines remember which message added them; renumber them so a swipe in the new chat can't remove old ones. */
export function settleMilestoneSources(entry, tag) {
    if (!entry?.trackerSources) return false;
    let changed = false;
    for (const k of Object.keys(entry.trackerSources)) {
        if (typeof entry.trackerSources[k] === 'number') { entry.trackerSources[k] = tag; changed = true; }
    }
    return changed;
}

const clip = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? `${s.slice(0, n)}…` : s; };

/** The newest messages as a transcript, at most `max` characters, cut at a message boundary. */
export function transcript(chat, from, max) {
    const out = [];
    let size = 0;
    for (let i = chat.length - 1; i >= from; i--) {
        const m = chat[i];
        if (!visible(m) || !String(m.mes || '').trim()) continue;
        const line = `${m.name}: ${String(m.mes).trim()}`;
        if (size + line.length > max && out.length) break;
        out.unshift(line.length > max ? `${m.name}: …${String(m.mes).trim().slice(-max)}` : line);
        size += line.length;
    }
    return out.join('\n\n');
}

const SHAPE_FULL = (x) => `Write it in this shape, in past tense, plain prose and short bullet points, at most ${x.words} words:

## Previously: ${x.title}
**Where things stand:** the in-story date and time, where everyone is, and what is happening in the last moments of the chapter, ending on the exact beat the chat stops on.
**The story so far:** the key events in order, with in-story dates where known. Keep the turning points; drop small talk.
**Between the characters:** how each important relationship stands now, including anything unsaid.
**Who knows what:** secrets, cover stories, and who knows or doesn't know them.
**Open threads:** plans, promises, deadlines, upcoming events and unresolved questions, with dates where known.
`;

// Chronicle already gives the story model relationships, secrets, promises, threads and the timeline every turn,
// so with it the recap only does what Chronicle doesn't: the chapter's arc as one story, and the exact moment it stops.
const SHAPE_WITH_CHRONICLE = (x) => `The story model also gets a separate story memory every turn with the relationships, secrets, promises, open threads and timeline, so leave those out unless one is needed to make sense of the story. Write it in this shape, in past tense, plain prose, at most ${Math.min(x.words, 500)} words:

## Previously: ${x.title}
**Where things stand:** the in-story date and time, where everyone is, and what is happening in the last moments of the chapter, ending on the exact beat the chat stops on.
**The story so far:** the whole story up to now as one connected arc, in order, folding in what the earlier recap covers: how it started, the turning points and how they led to where things stand now. Keep it to the big picture; no play-by-play.
`;

/** The prompt for the recap. */
export function recapRequest(x) {
    const parts = [];
    const add = (title, body) => { if (String(body || '').trim()) parts.push(`### ${title}\n${String(body).trim()}`); };
    add('Recap written at the start of this chapter', x.prevRecap);
    const layers = (x.summaryception?.layers || []).filter((l) => Array.isArray(l) && l.length);
    // highest layer first: it covers the oldest part of the story
    add('Running summary (oldest part first)', [...layers].reverse().flat().map((s) => `- ${s.text}`).join('\n'));
    const sm = x.smartMemory || {};
    add('Story summary from Smart Memory', sm.summary);
    add('Ongoing story arcs', (sm.storyArcs || []).map((a) => `- ${a.content}`).join('\n'));
    add('Character states', Object.entries(sm.profiles || {}).map(([n, p]) => `${n}: ${clip(p?.character_state, 900)}`).join('\n\n'));
    add('Story memory from Chronicle (threads, relationships, timeline, scenes, details)', x.chronicle);
    add('Milestones (in-story dates)', x.milestones);
    add('Saved scene memories', (x.memoryTitles || []).join('\n'));
    const t = x.tracker;
    if (t) add('Scene right now', ['Time', 'Location', 'Weather', 'CharactersPresent', 'Whereabouts']
        .filter((k) => t[k] && (typeof t[k] !== 'string' || !t[k].startsWith('<')))
        .map((k) => `${k}: ${Array.isArray(t[k]) ? t[k].join(', ') : t[k]}`).join('\n'));
    add('The last stretch of the chat, word for word', x.transcript);

    const system = `You write the "previously" recap that opens the next chapter of a long roleplay between ${x.user} (played by the user) and ${x.char} (played by the AI). The new chapter continues the same scene with no gap, so the recap must let a reader who has never seen the old chat carry on exactly where it stops.

Use only what the material says. Don't invent, don't soften, don't judge. Prefer the word-for-word chat over the summaries when they disagree; prefer later material over earlier.

${x.chronicle ? SHAPE_WITH_CHRONICLE(x) : SHAPE_FULL(x)}
Don't write style or roleplay instructions, and don't address the reader.`;
    return [
        { role: 'system', content: system },
        { role: 'user', content: `${parts.join('\n\n')}\n\nWrite the recap now.` },
    ];
}

/** Takes off a thinking block or a code fence around the recap. */
export function cleanRecap(s) {
    return String(s ?? '').replace(/<think>[\s\S]*?<\/think>/gi, '').replace(/^\s*```(?:markdown|md)?\s*\n?/i, '').replace(/\n?```\s*$/, '').trim();
}
