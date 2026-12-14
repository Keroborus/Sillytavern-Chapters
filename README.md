# Chapters

Long roleplay chats get slow, expensive and forgetful. Chapters turns one long chat into a series: one click writes a "previously" recap, closes the current chat as a finished chapter, and opens the next one where the scene left off, with memory, lore and settings carried over.

## What one click does

1. **Names both chapters.** It suggests names from the current one ("Story - Part 1" → "Story - Part 2"; a chat with no number gets " - Chapter N").
2. **Saves the last scenes in Memory Books** (optional): any messages not yet saved as memories.
3. **Writes the recap** with a model you choose, from the chat's own memory: the previous recap, Summaryception's summaries, Smart Memory, Chronicle, tracker milestones, saved memory titles, the current scene from the tracker, and the last stretch of the chat word for word. You can read and edit it before it's saved.
4. **Puts the recap in the chat's milestone lorebook** as an always-on entry ("Chapter 3 recap · …"). Earlier recaps are switched off, since the new one covers them. If the chat has no lorebook, one is made and bound to it.
5. **Renames the finished chat** and ends it with a "Continued in …" note.
6. **Opens the new chapter** with the last few messages copied over (4 by default) and a note pointing to the recap.

The recap covers where things stand (date, place, the exact last beat), the story so far, the relationships, who knows what, and open threads.

## What carries over

The new chat gets the old chat's settings: the bound lorebook, Author's Note, persona, chat variables, Data Bank files and other extensions' settings. Extensions that count messages are moved onto the new chat's numbering:

| Extension | In the new chapter |
| --- | --- |
| Tracker Enhanced | The copied messages keep their trackers, so the scene state continues |
| Summaryception | Starts clean; the recap stands in for its summaries |
| Smart Memory | Memories, people, arcs and the state ledger come along; the running summary starts fresh |
| Living World | Meters, NPCs, history and follow-ups stay; its reply counter restarts |
| Memory Books | Copied messages already saved as memories aren't saved again |
| Chronicle | Feeds the recap and carries itself over |
| Wardrobe | What everyone has on carries over |
| Tracker milestones | Milestone lines are pinned to the finished chapter, so a swipe in the new one can't remove them |

## Requirements

- SillyTavern with the Connection Manager (for the recap model).
- **One-on-one chats only.** Group chats aren't supported.
- Every integration above is optional; Chapters uses whatever is installed.

## Install

Extensions → Install extension → paste this repository's URL. Or clone it into `public/scripts/extensions/third-party/`.

## Using it

- **Wand menu → Next chapter…**, or `/chapter`.
- **More options** in the dialog: how many messages to copy over (1–20), the model for the recap, saving in Memory Books first, and reviewing the recap before it's saved. Your choices are remembered.
- **Previous chapter** and **Go to next chapter** appear in the wand menu when the open chat has them, or use `/chapter prev` and `/chapter next`.

## If something goes wrong

Chapters stops before changing anything it can't finish, and says what happened in a pop-up:

- The recap is written before anything is renamed or created. If the model fails or returns too little, nothing is changed.
- If Memory Books stops partway, nothing else is changed; run Next chapter again.
- If the rename fails, the recap is already saved in the lorebook and nothing else is changed.

Starting a new chapter from a chat that already continues asks first.

## Notes

- Chapters imports a few functions from SillyTavern's own scripts (`script.js`, `world-info.js`), so a major SillyTavern update could break it.
- The recap is about 900 words by default (`extension_settings.chapters.words`).
