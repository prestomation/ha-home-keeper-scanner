// All that a companion needs for the scan screens.

export { CompareView, type CompareOptions, type Difference } from './compare';
export { PhoneReader, type PhoneReaderHost } from './phone';
export { ScanScreen } from './screen';
export { ScanSettings, readAgainQuestion, usedNow, type ScanSettingsHost, type ScanSettingsState, type ScanWith } from './settings';
export { PAGE_CLASS, scanStyles } from './style';
export { loadTexts, texts } from './text';
export type * from './types';
