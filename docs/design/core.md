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

**Choose the reader.** `readers.choose` takes the setting "Scan with", the AI entity that the home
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

- 1 request is open at a time, because a model at home often handles only 1.
- The user can read a row on the phone while the AI works. The answer of the AI then comes as a
  second reading, and the screen does not change by itself.
- An answer that comes after the item was added is a proposal for that item.
- A restart of Home Assistant stops the open request. The row keeps its photos and the note
  `scan_stopped`. Only a tap sends it again.
- A row that nobody confirms goes away after 30 days. A row that waits for the AI stays.
- After 3 answers, `estimate` tells about how long a row needs, from the last 9 times of this AI.

**Read again.** `queue.read_again` makes a row for an item of the library. An item has 1 row at
most. `proposal.compare` gives the fields that differ. A field that the user typed is marked and
not selected. `proposal.accept` refuses a field that changed after the user saw it. Only the
fields in `proposal.FIELDS` can change, so a shelf, a copy, a loan or a note never does.

**Photos.** They stay with the item. `photos.SIZES` has the size for each side. 500 items with a
cover and a spine need about 64 MB, or about 122 MB with the back.

**The form for the AI.** `extract.structure` makes the form from the kinds of the companion.
`extract.instructions` puts the text in the call as 1 JSON value. `extract.clean` takes only
known fields of a limited size from the answer.

**Find the title.** `title.ts` drops lines with only package words and web addresses. A line that
looks like a code gets half the score, because some titles look the same ("THX 1138"). It joins lines
that are near each other, have about the same size and read in the same direction.

**Count a reading.** `frames.FrameGate` gives a text when 2 readings agree. Numbers must be the
same, so "Toy Story 3" counts after "Toy Story 2". "Aliens" after "Alien" looks like a wrong
letter, so the user takes it with the camera button.

**Store.** `store.py` turns the queue into JSON for the storage of the companion. It refuses a
queue of a newer format.

## One-way doors

- The fields of the form and of a reading, and the stored form of the queue (`store.FORMAT`).
- The values of the setting: `automatic`, `ai` and `phone`.
- The error keys and the notes, which are translation keys in each companion.
