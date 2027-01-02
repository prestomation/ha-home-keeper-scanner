# Camera, text reader and AI call

The parts of the scanner that touch a browser or Home Assistant.

## Goals

- **G1. Nothing leaves the home for the text reader.** All its files come from Home Assistant.
- **G2. Nothing loads before the user opens the scan.**
- **G3. The camera is off when the scan is closed,** in each order of taps.
- **G4. The AI sees a picture only during the call,** and only for a user who may use that AI.

## Design

**Camera.** `camera.ts` gives 1 frame at a time. Each start and each stop has a new number, so a
camera that opens after the user closed the scan goes off at once. `start` also opens the camera
again if its track ended or its picture is frozen. The camera needs HTTPS.

**Barcode.** `barcode.ts` uses the detector of the browser. If there is none, it loads `zxing`.

**Text reader.** `start-ocr.ts` makes a worker, so the camera picture does not stop. The worker
runs PP-OCRv6 tiny with ONNX Runtime, in 1 thread, because Home Assistant does not isolate its
pages. The first scan downloads about 9 MB. After an error of the worker, each question gets the
error at once, and the scan screen makes a new reader. `lines.ts` has the rules for the order of the
lines and for the direction of a spine. `ocr.ts` only draws and runs the models, so the browser
test checks it.

**Files.** `rollup-plugin.mjs` puts the files in the bundle of the companion, each with a hash in
its name and a `.gz` copy. `assets.json` has the SHA-256 of each file, and a different file stops
the build.

**AI call.** `ai.py` calls the service `ai_task.generate_data`. It first checks that the user may
control the entity, because Home Assistant does this only from 2026.11. `ScanPictures` is a media
source that knows a picture only during the call. It has no web address and an empty list. The
scanner gives the AI no tools of Home Assistant. An entity can have tools of its provider, such as
a web search, so the setting tells the admin to choose an entity without them.

`ai.py` asks for each feature and never for a version: the integration `ai_task`, a form, pictures.
With no form, the phone reads. With no pictures, the AI gets the text that the phone read. So the
scanner needs no newer Home Assistant than its companion.

**Runner.** `runner.py` sends the rows of the queue. It saves the queue before each request, so a
crash never sends a row 2 times. If that save fails, the row gets the note `scan_not_saved`, its
request does not go to the AI, and the next change of the queue tries again. 1 save runs at a
time, and a stop does not cut it. A stop by the user cancels the call. `close` saves an answer that
is already there. While Home Assistant stops, its `Store` writes only at the end, so the runner then
logs a save that did not work only for debug.

**On this phone.** A companion saves this setting inside `Runner.phone_only`. From the tap, no row
goes out, also one that waits for its first save: it gets the note `scan_phone_only`. The runner
asks `may_send` after the save. If `read` waits for something else, such as a file, it asks again.

**Tests.** `test_runner_model.py` runs the real runner with random taps, a slow disk, a slow AI and
restarts. `camera-model.test.ts` does the same with the camera.

**Save.** The `Store` of Home Assistant only logs a full disk. `checked_store.py` has a `Store` that
raises, so the runner knows. The companion must use it for the queue.

**Photo files.** `files.py` keeps the photos in a folder of the companion in `.storage`, and has the
HTTP view for them. Both directions need a login, and only an admin can store a photo. The user of a
program, such as an add-on, cannot. The companion decides who can see one. A photo that is too
large, or that has metadata, is written again. The name comes from the browser, so the same photo
sent 2 times is 1 file. `jpeg.py` has the check, with no Home Assistant. `async_sweep` deletes a
file that nothing names after 1 day.

## Limits

- **Time.** The scanner has no time limit. The software of OpenAI, OpenRouter and Anthropic has its
  own limit of 10 minutes, and can then send the request again. Ollama has no limit.
- **Old iPhones.** ONNX Runtime 1.24.1 to 1.30.0 do not start on iOS 16.4 to 17.4, so the version
  is fixed. `pins.json` says what would force an update. A weekly job asks for a look after 1 year,
  or when the iPhone app no longer supports these versions. GitHub can stop a weekly job in a
  repository with no commits, so each CI run also shows the warning.
- **Memory of an iPhone.** iOS can end the worker and not tell the page. The companion must always
  show a way to close the scan.

## One-way doors

- The keys of the notes, whose texts are in `web/src/screen/lang/`. From the AI call:
  `ai_not_chosen`, `ai_gone`, `ai_not_available`, `ai_cannot_read`, `ai_no_pictures`,
  `scan_no_text`, `scan_no_title`, `scan_too_many_pictures`, `scan_ai_not_allowed` and
  `scan_ai_failed`. From the queue: `scan_not_saved`, `scan_new_photo`, `scan_stopped`,
  `scan_no_photos` and `scan_phone_only`. From `readers.py`: also `ai_not_wanted`.
- The keys of the errors, which each companion translates: `scan_gone`, `scan_exists`, `scan_busy`,
  `scan_nothing_to_send` and `scan_already_added`.
- The address `/api/<domain>/scan_photos/<file>`, and the form of the names of the files.
- The results of `Camera.start`: `ok`, `insecure`, `denied`, `busy`, `missing`, `unsupported` and
  `stopped`.
- The module name `scan-kit-files` in the bundle of a companion.
