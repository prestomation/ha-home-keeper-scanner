# Pure core

The rules of a scan, with no camera, no Home Assistant and no clock.

## Goals

- **G1. It works with no AI.** The phone reads the text, and pure rules find the title.
- **G2. The user sees who reads.** An AI is used when the home has one, never with no sign of it.
- **G3. A slow AI is not a failure.** The user goes on, and the result comes later.
- **G4. No result is lost, no request is sent 2 times, no item is added 2 times.**
- **G5. The user decides.** A reading adds or changes nothing before the user accepts it.
- **G6. The text on a cover is data.** An instruction in it has no effect.

## Non-goals

- To add an item without the user.
- To read the back of a box with no AI. Its largest text is not the title.

## Design

**Choose the reader.** `readers.choose` takes the setting "Scan method", the AI entity that the home
prefers in Home Assistant, and the entity that an admin picked. Automatic uses the preferred
entity if it can be used now. With the setting AI and no entity that can be used, the result has a
`problem` for the screen. A setting that is not known is On this phone, which sends nothing.

**The queue.** `queue.py` is a state machine. A row is 1 scanned item.

| State | Meaning |
|---|---|
| `waiting` | The row goes to the AI when it is its turn |
| `reading` | The AI works on it |
| `ready` | There is a reading, and the user can confirm it |
| `failed` | There is no reading. `note` says why |
| `done` | The item is in the library, and a request is still open |

- 1 request is open at a time, because a model at home often handles only 1. A request still counts
  after the user deletes its row, because the AI still works on it (`Queue.open`).
- A title that the user types is a new reading that is sure. The other fields stay.
- The user can read a row on the phone while the AI works. The answer of the AI then comes as a
  second reading, and the screen does not change by itself. If the row still waits, a title from
  the phone takes it out of the line, and no title leaves it there.
- A row fails only if it has no reading at all. An error on a second try keeps the first reading.
- An answer that comes after the item was added is a proposal for that item.
- A restart of Home Assistant stops the open request. The row keeps its photos and its readings. A
  row that was being read gets the note `scan_stopped`. Only a tap sends it again.
- There is no time limit, so an AI that never answers holds the line. The companion must show the
  open request with a button to stop it, which cancels the call and uses `fail`.
- A row that nobody confirms goes away after 30 days. A row that waits for the AI stays.
- After 3 answers, `estimate` tells about how long a row needs, from the last 9 times of this AI.

**Read again.** `queue.read_again` makes a row for an item of the library. An item has 1 row at
most. If that row still waits, the new photos and the new reader count. `proposal.compare` gives
the fields that differ. A field that the user typed is marked and not selected. `proposal.accept`
refuses a field that changed after the user saw it. Only the fields in `proposal.FIELDS` can
change, so a shelf, a copy, a loan or a note never does.

**Photos.** They stay with the item. `photos.SIZES` has the size for each side. 500 items with a
cover and a spine need about 64 MB, or about 122 MB with the back.

**The form for the AI.** `extract.structure` makes the form from the kinds of the companion.
`extract.instructions` puts the text in the call as 1 JSON value. `extract.clean` takes only known
fields of a limited size from the answer. An unknown kind is empty, so it never changes an item.

**Find the title.** `title.ts` drops lines with only package words, and lines with `www.` or
`.com`. A line that looks like a code, or a word that is also a title ("Home"), gets half the
score. A part such as "Vol. 2" joins the title near it. Lines join if they are near each other,
have about the same size and read in the same direction. A title of 1 Latin letter ("M") is not
found.

**A reading of the phone.** `extract.from_phone` makes the fields from the titles. A title in capital
letters gets normal ones. The phone cannot say how sure it is, so each of its readings has the same
certainty, and comes before the sure ones in the summary. `view.rows` gives the other titles as the
choices of the row, and `view.chosen` gives the title of the one that the user took.

**A new scan.** `queue.scan` adds a row with 1 photo or with a typed title, so each companion has the
same rules. The phone reads if the AI takes only text and there is none. The browser can send a scan
again after the user removed or confirmed it. The queue remembers the ids of the newest 200 rows that
are gone (`Queue.ended`), so that copy makes no row.

**Delete a photo.** `queue.remove`, `queue.expire` and `queue.add_photo` return the files to delete.
They never return a file that another row names, or a photo of a row that is for an item. They do
not know the photos of the items, so the companion compares these itself. `queue.used_files` gives
the files that the rows name.

**A typed title.** `queue.type_title` adds a sure reading. A later answer of an AI, or a later
reading of the phone, keeps that title and adds only the other fields.

**Count a reading.** `frames.FrameGate` gives a text when 2 readings agree. Numbers must be the
same, also as words, so "Season Two" counts after "Season One". "Aliens" after "Alien" looks like
a wrong letter, so the user takes it with the camera button.

**A choice.** Its id has a mark of the whole reading, and not its place, which can change. A tap on an
old screen thus gives the title that the user saw, or the error `scan_changed`.

**Store.** `store.py` turns the queue into JSON for the storage of the companion. It refuses a
queue of a newer format. A damaged row does not stop the others.

## One-way doors

- The fields of the form and of a reading, and the stored form of the queue (`store.FORMAT`).
- The values of the setting: `automatic`, `ai` and `phone`.
- The error keys and the notes, which are translation keys in each companion.
