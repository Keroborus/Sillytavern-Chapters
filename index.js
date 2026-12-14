/**
 * Chapters. One click moves a long chat into a fresh one, like a new chapter:
 *  1. you name the chapter you're finishing (and the new one),
 *  2. any messages not yet in Memory Books are saved as memories (optional),
 *  3. a "previously" recap is written and put in the chat's milestone lorebook as an always-on entry,
 *  4. the old chat is renamed and ends with a "continued in" note,
 *  5. a new chat opens with the last few messages copied over, linked to the same milestone lorebook,
 *     with the Author's Note, tracker, Chronicle, Smart Memory, Living World, Wardrobe and other chat settings carried over.
 * Chronicle (2026-12-13): its memory goes into the recap request; it carries itself into the new chapter.
 * Every chapter shares one milestone lorebook. The previous chapter's recap entry is switched off, since the
 * new recap covers it.
 */
import { chat, chat_metadata, characters, this_chid, getCurrentChatId, getRequestHeaders, getPastCharacterChats, openCharacterChat, renameChat, saveChatConditional, addOneMessage } from '../../../../script.js';
import { createWorldInfoEntry } from '../../../world-info.js';
import { getMessageTimeStamp } from '../../../RossAscends-mods.js';
import { extensionNames } from '../../../extensions.js';
import * as C from './core.js';

const ID = 'chapters';
const LOG = '[Chapters]';
const DEFAULTS = { keep: 4, profile: '', memories: true, review: false, words: 900 };
const ctx = () => SillyTavern.getContext();
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let busy = false;

function cfg() {
    const es = ctx().extensionSettings;
    es[ID] = Object.assign({}, DEFAULTS, es[ID]);
    return es[ID];
}
const save = () => ctx().saveSettingsDebounced();
/** Installed and switched on (by its folder in third-party). */
const running = (folder) => {
    const name = `third-party/${folder}`;
    return extensionNames.includes(name) && !(ctx().extensionSettings.disabledExtensions || []).includes(name);
};
const hasMemoryBooks = () => running('SillyTavern-MemoryBooks') && !!ctx().SlashCommandParser?.commands?.['stmb-catchup'];
/** Chronicle is on and keeping memory in this chat. */
const chronicleHere = () => { try { return !!globalThis.Chronicle?.state?.(); } catch { return false; } };
/** Chat metadata of memory extensions that are switched off: not read for the recap, not carried into the new chapter. */
function offKeys() {
    const off = [];
    if (!running('Extension-Summaryception')) off.push('summaryception');
    if (!running('Smart-Memory')) off.push('smartMemory');
    if (!running('Sillytavern-Living-World')) off.push('livingWorld');
    if (!running('SillyTavern-MemoryBooks')) off.push('STMemoryBooks');
    return off;
}
const profiles = () => ctx().extensionSettings.connectionManager?.profiles || [];

// ------------------------------------------------------------- the milestone lorebook
const ownBookName = (chatId) => `~ Milestones · ${String(chatId || '').replace(/[<>:"/\\|?*]+/g, '_')}`.slice(0, 120).trim();

/** The chat's lorebook; made and bound (named like Tracker's milestone books) if it has none. */
async function ensureBook() {
    const c = ctx(), names = c.getWorldInfoNames();
    const bound = chat_metadata.world_info;
    if (bound && names.includes(bound)) return bound;
    const name = ownBookName(getCurrentChatId());
    if (!names.includes(name)) {
        await c.saveWorldInfo(name, { entries: {} }, true);
        await c.updateWorldInfoList();
    }
    chat_metadata.world_info = name;
    await saveChatConditional();
    try { $('.chat_lorebook_button').addClass('world_set'); } catch { /* no button */ }
    return name;
}
const entries = (data) => Object.values(data?.entries || {});
const isMemory = (e) => e?.stmemorybooks === true || /^\[?\d{2,}\]?\s*-\s/.test(String(e?.comment || ''));
const milestoneEntry = (data) => entries(data).find((e) => e?.trackerMilestones === true) || entries(data).find((e) => String(e?.comment || '').trim().toLowerCase() === 'milestones');
const currentRecap = (data) => entries(data).filter((e) => e?.chaptersRecap && !e.disable).sort((a, b) => b.chaptersRecap - a.chaptersRecap)[0];

/** Puts the recap in the book (switching earlier recaps off) and pins milestone lines to the old chapter. */
async function writeRecap(book, n, title, recap) {
    const c = ctx();
    const data = structuredClone(await c.loadWorldInfo(book));
    if (!data.entries) data.entries = {};
    for (const e of entries(data)) if (e.chaptersRecap) e.disable = true;
    const e = createWorldInfoEntry(book, data);
    if (!e) throw new Error(`Couldn't add an entry to "${book}".`);
    Object.assign(e, {
        comment: `Chapter ${n} recap · ${title}`, key: ['recap', 'previously'], keysecondary: [],
        constant: true, disable: false, addMemo: true, excludeRecursion: true, preventRecursion: true,
        order: 95, position: 0, chaptersRecap: n,
        content: `[Recap of the story before this chapter. The chat continues straight on from where it ends.]\n\n${recap}`,
    });
    C.settleMilestoneSources(milestoneEntry(data), `chapter ${n}`);
    await c.saveWorldInfo(book, data, true);
    try { c.reloadWorldInfoEditor(book); } catch { /* editor closed */ }
}

// ------------------------------------------------------------- steps
/** Saves the messages Memory Books hasn't covered yet, in chunks of about 25. */
async function saveMemories() {
    const c = ctx();
    const h = chat_metadata.STMemoryBooks?.highestMemoryProcessed;
    let end = chat.length - 1;
    while (end >= 0 && chat[end]?.is_system) end--;
    const start = Number.isFinite(h) ? h + 1 : 0;
    if (start > end) return 0;
    const count = end - start + 1, chunks = Math.ceil(count / 25), interval = Math.ceil(count / chunks);
    // catch-up refuses to run with previews on; it's only switched off for this run
    const ms = c.extensionSettings.STMemoryBooks?.moduleSettings;
    const previews = ms?.showMemoryPreviews;
    if (ms) ms.showMemoryPreviews = false;
    try {
        await c.executeSlashCommandsWithOptions(`/stmb-catchup interval=${interval} start=${start} end=${end}`);
    } finally {
        if (ms) ms.showMemoryPreviews = previews;
    }
    // With the Top Info Bar on, Memory Books queues these as background jobs and the command returns at once.
    await waitForMemories(end);
    return chunks;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let stmbJobs;
async function memoryJobs() {
    if (stmbJobs === undefined) {
        try { stmbJobs = await import('../SillyTavern-MemoryBooks/stmbJobs.js'); } catch { stmbJobs = null; }
    }
    return stmbJobs;
}
/** Waits until Memory Books has saved memories up to message `end` and its queue is empty. */
async function waitForMemories(end) {
    const jobs = await memoryJobs();
    const chatId = getCurrentChatId(), t0 = Date.now();
    const done = () => chat_metadata.STMemoryBooks?.highestMemoryProcessed >= end;
    const active = () => { try { return !!jobs?.hasActiveStmbJobs?.(); } catch { return false; } };
    const wait = toastr.info('Waiting for Memory Books to finish…', 'Chapters', { timeOut: 0, extendedTimeOut: 0 });
    try {
        await sleep(800);
        while (!(done() && !active())) {
            if (getCurrentChatId() !== chatId) throw new Error('The chat changed while Memory Books was working. Nothing else was changed.');
            if (!active() && !done() && Date.now() - t0 > 8000) throw new Error("Memory Books stopped before saving the last messages (see its messages). Nothing else was changed; run Next chapter again to retry.");
            if (Date.now() - t0 > 30 * 60000) throw new Error('Memory Books is still working after 30 minutes. Nothing else was changed; run Next chapter again once it finishes.');
            await sleep(1500);
        }
    } finally {
        toastr.clear(wait);
    }
}

async function writeRecapText(book, n, title) {
    const c = ctx(), s = cfg();
    const data = await c.loadWorldInfo(book);
    const prev = currentRecap(data);
    const off = offKeys();
    const msgs = C.recapRequest({
        user: c.name1, char: c.name2, title, words: s.words,
        prevRecap: prev ? String(prev.content).replace(/^\[[^\]]*\]\s*/, '') : '',
        // only from extensions that are on: older chapters still hold state from ones switched off since
        summaryception: off.includes('summaryception') ? null : chat_metadata.summaryception,
        smartMemory: off.includes('smartMemory') ? null : chat_metadata.smartMemory,
        milestones: globalThis.Chronicle?.timelineActive?.() ? '' : String(milestoneEntry(data)?.content || '').replace(/^\[[^\]]*\]\s*/, ''),
        chronicle: chronicleHere() ? (globalThis.Chronicle.recapMaterial?.() || '') : '', // Chronicle's memory, threads, timeline and scenes
        memoryTitles: off.includes('STMemoryBooks') ? [] : entries(data).filter(isMemory).map((e) => e.comment),
        tracker: C.lastTracker(chat),
        transcript: C.transcript(chat, 0, 45000),
    });
    const all = profiles();
    const p = all.find((x) => x.id === s.profile) || all.find((x) => x.id === c.extensionSettings.connectionManager?.selectedProfile);
    if (!p) throw new Error('Pick a model for the recap under "More options".');
    const res = await c.ConnectionManagerRequestService.sendRequest(p.id, msgs, 4000, { extractData: true, includePreset: true });
    const text = C.cleanRecap(typeof res === 'string' ? res : res?.content);
    if (text.length < 200) throw new Error(`The recap came back ${text ? 'too short' : 'empty'}. Nothing was changed; try again or pick another model.`);
    return text;
}

async function fileExists(name) {
    const list = await getPastCharacterChats();
    return list.some((x) => String(x.file_name).replace(/\.jsonl$/, '').toLowerCase() === name.toLowerCase());
}

async function writeChatFile(fileName, meta, messages) {
    const res = await fetch('/api/chats/save', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify({
            ch_name: characters[this_chid].name,
            file_name: fileName,
            chat: [{ chat_metadata: meta, user_name: 'unused', character_name: 'unused' }, ...messages],
            avatar_url: characters[this_chid].avatar,
            force: false,
        }),
    });
    if (!res.ok) throw new Error(`SillyTavern wouldn't save the new chat (${res.status}).`);
}

const note = (mes) => ({ name: 'Chapters', is_user: false, is_system: true, send_date: getMessageTimeStamp(), mes, extra: { type: 'narrator', isSmallSys: true } });

// ------------------------------------------------------------- the whole move
async function nextChapter(opts) {
    const c = ctx(), s = cfg();
    const oldId = getCurrentChatId();
    const n = Number(chat_metadata.chapters?.n) || C.numberIn(opts.oldName) || C.numberIn(oldId) || 1;
    const step = (t) => toastr.info(t, 'Chapters', { timeOut: 2500 });

    step('Checking the milestone lorebook…');
    const book = await ensureBook();

    if (opts.memories && hasMemoryBooks()) {
        step('Saving the last scenes in Memory Books…');
        await saveMemories();
    }

    step('Writing the recap…');
    let recap = await writeRecapText(book, n, opts.oldName);
    if (opts.review) {
        const edited = await c.Popup.show.input('Recap', 'This goes in the milestone lorebook. Edit it if you like.', recap, { rows: 22, wide: true, large: true, okButton: 'Use it', cancelButton: 'Stop here' });
        if (edited == null) { toastr.info('Stopped. Nothing was changed.', 'Chapters'); return; }
        recap = String(edited).trim();
    }

    // everything the new chat needs, taken before the old chat is touched
    const { msgs, from, to } = C.carryMessages(chat, Math.max(1, Math.min(20, Number(opts.keep) || 4)));
    if (!msgs.length) throw new Error('There are no messages to carry over.');
    const oldMeta = structuredClone(chat_metadata);
    const oldHighest = oldMeta.STMemoryBooks?.highestMemoryProcessed;

    await writeRecap(book, n, opts.oldName, recap);

    let finished = oldId;
    if (opts.oldName !== oldId) {
        step('Renaming this chapter…');
        await renameChat(oldId, opts.oldName);
        finished = getCurrentChatId();
        if (finished === oldId) throw new Error(`Couldn't rename the chat. The recap is saved in "${book}"; nothing else was changed.`);
    }

    // the old chapter points forward
    chat_metadata.chapters = { ...(chat_metadata.chapters || {}), n, title: finished, next: opts.newName };
    const fwd = note(`**${finished}** ends here. Continued in **${opts.newName}**.`);
    chat.push(fwd);
    addOneMessage(fwd);
    await saveChatConditional();

    step('Starting the next chapter…');
    const intro = note(`**${opts.newName}** continues from **${finished}**. The recap is the "Chapter ${n} recap" entry in the **${book}** lorebook.`);
    const meta = C.carryMetadata(oldMeta, {
        book, integrity: c.uuidv4(), offset: 1, count: msgs.length, from, oldHighest, skip: offKeys(),
        chapter: { n: n + 1, title: opts.newName, prev: finished },
    });
    await writeChatFile(opts.newName, meta, [intro, ...msgs]);
    await openCharacterChat(opts.newName);
    updateMenu();
    toastr.success(`Chapter ${n + 1} is open, carrying ${msgs.length} message${msgs.length === 1 ? '' : 's'} (old #${from}–${to}).`, 'Chapters');
}

// ------------------------------------------------------------- the dialog
async function openDialog() {
    if (busy) return toastr.info('A chapter move is already running.', 'Chapters');
    const c = ctx(), s = cfg();
    if (c.groupId) return toastr.warning('Chapters works in one-on-one chats only.', 'Chapters');
    if (this_chid === undefined || !getCurrentChatId()) return toastr.warning('Open a chat first.', 'Chapters');
    if (chat.length < 2) return toastr.warning('This chat is too short to start a new chapter from.', 'Chapters');

    const oldId = getCurrentChatId();
    const n = Number(chat_metadata.chapters?.n) || C.numberIn(oldId) || 1;
    if (chat_metadata.chapters?.next) {
        const go = await c.Popup.show.confirm('This chapter already continues', `It was continued in "${esc(chat_metadata.chapters.next)}". Start another next chapter from here anyway?`);
        if (!go) return;
    }
    const oldSuggest = C.suggestOldName(oldId, n);
    const mb = hasMemoryBooks();
    const html = `<div class="chapters-dialog">
        <h3><i class="fa-solid fa-book-open"></i> Next chapter</h3>
        <label class="chp-field"><span>Name the chapter you're finishing</span><input class="text_pole" id="chp_old" value="${esc(oldSuggest)}"></label>
        <label class="chp-field"><span>Name the new chapter</span><input class="text_pole" id="chp_new" value="${esc(C.suggestNewName(oldSuggest, n))}"></label>
        <p class="chp-what">Writes a recap into the milestone lorebook, renames this chat, and opens the new one with the same lorebook, Author's Note, tracker and memory carried over.</p>
        <details class="chp-more"><summary>More options</summary>
            <label class="chp-field chp-row"><span>Messages to copy over word for word</span><input class="text_pole" id="chp_keep" type="number" min="1" max="20" value="${esc(s.keep)}"></label>
            <label class="chp-field"><span>Model for the recap</span><select class="text_pole" id="chp_profile"><option value="">The one selected now</option>${profiles().map((p) => `<option value="${esc(p.id)}" ${p.id === s.profile ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
            <label class="checkbox_label"><input type="checkbox" id="chp_mem" ${mb && s.memories ? 'checked' : ''} ${mb ? '' : 'disabled'}><span>Save unsaved messages in Memory Books first${mb ? '' : ' (Memory Books is off)'}</span></label>
            <label class="checkbox_label"><input type="checkbox" id="chp_review" ${s.review ? 'checked' : ''}><span>Let me read and edit the recap before it's saved</span></label>
        </details>
    </div>`;
    let picked = null;
    const popup = new c.Popup(html, c.POPUP_TYPE.CONFIRM, '', {
        okButton: 'Start next chapter', cancelButton: 'Cancel', wide: false,
        onOpen: (p) => {
            const $d = $(p.dlg), $old = $d.find('#chp_old'), $new = $d.find('#chp_new');
            let touched = false;
            $new.on('input', () => { touched = true; });
            $old.on('input', () => { if (!touched) $new.val(C.suggestNewName(String($old.val()), n)); });
            setTimeout(() => $old.trigger('focus').trigger('select'), 50);
        },
        onClosing: async (p) => {
            if (p.result !== c.POPUP_RESULT.AFFIRMATIVE) return true;
            const $d = $(p.dlg);
            const oldName = C.cleanName($d.find('#chp_old').val()), newName = C.cleanName($d.find('#chp_new').val());
            if (!oldName || !newName) { toastr.warning('Both chapters need a name.', 'Chapters'); return false; }
            if (oldName.toLowerCase() === newName.toLowerCase()) { toastr.warning('The two chapters need different names.', 'Chapters'); return false; }
            if (oldName.toLowerCase() !== oldId.toLowerCase() && await fileExists(oldName)) { toastr.warning(`There's already a chat called "${oldName}".`, 'Chapters'); return false; }
            if (await fileExists(newName)) { toastr.warning(`There's already a chat called "${newName}".`, 'Chapters'); return false; }
            picked = {
                oldName, newName,
                keep: Number($d.find('#chp_keep').val()) || 4,
                profile: String($d.find('#chp_profile').val() || ''),
                memories: $d.find('#chp_mem').prop('checked'),
                review: $d.find('#chp_review').prop('checked'),
            };
            return true;
        },
    });
    await popup.show();
    if (!picked) return;
    Object.assign(s, { keep: picked.keep, profile: picked.profile, memories: mb ? picked.memories : s.memories, review: picked.review });
    save();

    busy = true;
    try {
        await nextChapter(picked);
    } catch (e) {
        console.error(LOG, e);
        // a popup, so it can't slip by like a toast
        await c.Popup.show.text('Next chapter stopped', esc(e?.message || String(e)));
    } finally {
        busy = false;
    }
}

// ------------------------------------------------------------- moving between chapters
async function goTo(which) {
    const name = chat_metadata.chapters?.[which];
    if (!name) return toastr.info(`This chat has no ${which === 'prev' ? 'previous' : 'next'} chapter.`, 'Chapters');
    if (!(await fileExists(name))) return toastr.warning(`Couldn't find the chat "${name}". It may have been renamed.`, 'Chapters');
    await openCharacterChat(name);
}

function updateMenu() {
    const ch = chat_metadata?.chapters || {};
    $('#chapters_prev').toggle(!!ch.prev).attr('title', ch.prev || '');
    $('#chapters_next_open').toggle(!!ch.next).attr('title', ch.next || '');
}

jQuery(() => {
    const c = ctx();
    cfg();
    const item = (id, icon, label, fn) => $(`<div id="${id}" class="list-group-item flex-container flexGap5 interactable" tabindex="0"><div class="fa-solid ${icon} extensionsMenuExtensionButton"></div><span>${label}</span></div>`).on('click', fn);
    $('#extensionsMenu').append(
        item('chapters_start', 'fa-book-open', 'Next chapter…', () => openDialog()),
        item('chapters_prev', 'fa-backward-step', 'Previous chapter', () => goTo('prev')).hide(),
        item('chapters_next_open', 'fa-forward-step', 'Go to next chapter', () => goTo('next')).hide(),
    );
    c.eventSource.on(c.eventTypes.CHAT_CHANGED, () => updateMenu());
    c.SlashCommandParser.addCommandObject(c.SlashCommand.fromProps({
        name: 'chapter',
        callback: async (_a, v) => {
            const w = String(v || '').trim().toLowerCase();
            if (w === 'prev' || w === 'previous') await goTo('prev');
            else if (w === 'next') await goTo('next');
            else await openDialog();
            return '';
        },
        unnamedArgumentList: [c.SlashCommandArgument.fromProps({ description: 'prev or next to open that chapter; empty to start a new one', typeList: [c.ARGUMENT_TYPE.STRING], isRequired: false })],
        helpString: 'Starts the next chapter of this chat (/chapter), or opens the previous or next one (/chapter prev, /chapter next).',
    }));
    updateMenu();
});
