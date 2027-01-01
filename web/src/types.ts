// The shared types of the scan kit.

/** A line of text that was read, in the frame in which it reads from left to right. */
export interface TextLine {
  text: string;
  /** How sure the reading is, from 0 to 1. */
  conf: number;
  /** The center. */
  x: number;
  y: number;
  /** The size. `h` is the height of the text. */
  w: number;
  h: number;
  /** 0 for level text, 90 for text that reads down and -90 for text that reads up. */
  turn?: number;
}

/** A possible title, with its score. */
export interface Candidate {
  text: string;
  score: number;
}

/** A rotated box. `t` is the angle in radians, from -45 to 45 degrees. */
export interface Box {
  cx: number;
  cy: number;
  w: number;
  h: number;
  t: number;
}

/** A part of a picture. `x` and `y` are its corner at the top left. */
export interface Cut {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The part of an item that the camera sees. */
export type Side = 'cover' | 'spine' | 'back';
