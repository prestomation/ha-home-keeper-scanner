# Scan screens

The screens that the user sees during a scan. They are the same in each companion.

## Goals

- **G1. The user knows who reads before the first picture.** The label stays in view on each part
  of the screen. A picture for a reader that changed in that moment waits for a tap.
- **G2. Nothing is lost with no question.** A scan that could not be saved stays on the page.
- **G3. A wrong automatic picture costs nothing.** The user can remove it before it goes to the AI.
- **G4. The AI gets 1 item,** and not the other spines on the shelf.
- **G5. The user confirms each item,** in any order and while the camera is open.

## Design

**Parts.** `ScanScreen` has the camera, the list and the summary. `CompareView` has the old and the
new values of an item. `ScanSettings` has the settings for an admin. Each one is a class with an
`element`, so a companion needs no framework. `index.ts` has all that a companion uses.

**Compare.** The kind and its label are selected together, because only an item of the kind "other"
has a label.

**Rules.** `rules.ts` has what the screen does next, with no page and no timer. `step` takes the
state (`Flow`) and an event, and gives the new state, the commands to send and what to tell.
`rowActs` gives the buttons of a row. `ScanScreen` only shows it. The model test in
`rules.test.ts` plays random taps with a slow connection, a locked phone, a second screen and a
new reader. After each step, no photo is lost with no answer of the user. A new rule goes there.

**Data.** A companion gives a `ScanState` and gets a `ScanCommand` for each tap. `view.py` makes the
rows and the reader with the same names as `types.ts`. The screen changes nothing in the library.

**Automatic picture.** `eye.ts` reads the camera picture. When 2 readings agree, it takes a picture.
The same item never counts 2 times in a row, also if its title and its author change places. The
row then has `hold`, and the runner does not send it before this time, which is 5 seconds. The
button needs no second reading and has no hold. A tap just after an automatic picture of the same
item makes no second one. A person can turn the automatic picture off, and the companion keeps this
for each person. The camera takes nothing by itself while the summary, a question or a title field
of a new or a scanned item is open, while the page does not show it, or after `pause(true)`.

**The back.** While the user takes the back, the row waits for 60 seconds at most, so both photos go
in 1 request. If the request is already open, the photo is kept, and the answer has a note and
"Read with AI". Only "Cancel" drops a photo that the camera takes now. After "Done" or the back of
another row, it still goes to its own row. If that row is gone, the screen says it.
If the user removes an unsaved photo of a back, its row stops the wait.

**A lost text reader.** iOS can end the worker and not tell the page. A reading with no answer in 20
seconds counts as lost. The reader starts again 1 time by itself, and then with a button. Photos
work also with no reader.

**A full shelf.** `shelf.ts` finds the strips of text that stand side by side. The screen shows a
frame for each strip, or 1 frame if it finds no text. The spine in the middle counts, or the one
that the user tapped. Only its strip goes in the photo and to the AI.

**Reading again.** "Read on this phone" loads the stored photos and reads them 1 row at a time.

**List.** `list.ts` changes only the rows that are different, and the small text with the time is
apart. So a button keeps the focus and a field keeps its text.

**Texts.** `lang/` has 1 file for each language, and only 1 loads. `esc` makes each text safe,
because a title on a cover is data.

## What a companion must do

- Put `scanStyles` in the page or in the shadow root 1 time, and give the parent of the screen the
  class `PAGE_CLASS`.
- Call `open` when the screen is on the page, and `close` when the user leaves. `close` stops the
  camera.
- Before `close`, look at `unsaved`, also when the user leaves by the sidebar. It is the number of
  scans that are only on this page, and `close` loses them. If it is not 0, ask the user, or keep
  the screen: call `park`, which stops the camera, and call `open` again when `element` is back.
- Set `searching` in a row while you look for the record of its title. The user can then only remove
  the row. Give the search a limit of some seconds.
- To read items again with the phone as the reader, give their rows to a `PhoneReader`. Call its
  `close` when the user leaves. The row still needs the text and the titles from `done`.
- Call `pause(true)` before something comes in front of the screen, and `pause(false)` after it.
- For `add`, make the row with the id of the command. The same id again is the same scan. Put the
  titles of the phone in a first reading, so the row has a result if the AI fails. The row then
  also has "Read with AI" for a second try. If `auto` is true and the reader is an AI, set `hold`
  to now plus `HOLD_SECONDS`.
- Store each photo with `POST /api/<domain>/scan_photos/<id>.jpg?side=<side>` of `files.py` before
  the command. The id is `id` for `add` and `photo_id` for `add_photo`, so the same photo counts 1
  time.
- Give `titles` to `extract.from_phone`, a typed title to `extract.typed_title` and then to
  `queue.type_title`, and the choice of `confirm` to `view.chosen`. An old choice gives the error
  `scan_changed`. A companion with its own list of choices makes its own ids.
- For `confirm`, save the item and the queue in 1 step.
- Set `--hks-top` to the height of a bar that stays at the top of the page, if there is one.
- Check each command for an admin. The screen checks nothing.

## Limits

- **Crop.** In a test with 93 spines side by side, the strip was right for 83%. The name of the
  spine on the screen and the row with the photo show a wrong one.
- **Books with a large author.** Just after a book, another one by the same author can look like the
  same item. Then no automatic picture comes, and the button always works.
- **A new photo of the back.** The user can take a second photo of the back before the first one is
  saved. Then the AI can read the first one. The second one goes out after that, and it takes the
  place of the first one. So the newest photo always stays. If the reader changes before that, the
  second one waits for a tap.
- **The hand-over to another companion.** The row only says where the item belongs.

## One-way doors

- The names in `types.ts`, the keys in `lang/`, and the keys that `view.py` gives. A unit test
  compares them.
