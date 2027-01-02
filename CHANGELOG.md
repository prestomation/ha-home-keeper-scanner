# Changelog

## 0.1.0b4

### Fixed

- **Photos from programs.** Only an admin who is a person can store a scan photo. An add-on or the Supervisor cannot.

## 0.1.0b3

### Added

- **Title search.** A companion can look for the record of a title before you confirm the scan. The row says that it waits.
- **Photos read on your phone.** Your phone can read the stored photos of an item again, with no camera and no AI.
- **Ukrainian.** The scan screens have 17 languages.

### Changed

- **Scan that you left.** A companion can keep the scan screen while you are on another page, so a photo that is not saved stays.
- **Names of settings.** Each setting and switch has a name that says what it is, such as "Scan method" and "Automatic pictures".

### Fixed

- **Stop after another result.** You can stop the AI on a scan that your phone read in the meantime. Before, the next scans waited for that AI.
- **New photo of the back.** The newest photo of the back stays, also if an older one is saved late or after "Try again".
- **Text reader with no answer.** The screen says after 2 minutes that the text reader stopped. Before, it waited with no end.
- **Back of a case.** A scan no longer waits 60 seconds for a second photo of the back that you cancelled.
- **Old note.** "No title was found." goes away when a second reading finds a title.
- **Size of small photos.** The settings no longer show 0 MB when there is a photo.
- **Words of the screens.** Corrected texts in Chinese, Czech, Polish, Portuguese and Russian.

## 0.1.0b2

### Added

- **Text reader.** The camera, the barcode reader, a text reader for the browser with no cloud, and a call to an AI entity of Home Assistant.
- **Scan screens.** The camera with a frame for the spine that you mean, an automatic picture that you can remove, a list of results, a comparison, a summary and the settings, in 16 languages.
- **Scan photos.** The photos are stored in your home behind the login of Home Assistant, in a small size and with no metadata.
- **Phone test page.** A page that shows if the scan works on your phone, with no Home Assistant. No picture leaves it.

## 0.1.0b1

### Added

- **Scan rules.** The rules to find a title in the text of a cover, to choose the reader, to keep a slow AI in a queue, and to compare a new reading with an item.
- **Checked copies.** A companion takes a fixed version, and a test there fails if a file changes.
