/** UTF-16 ranges produced and validated by the native suggestion engine. */
export type Suggestion = {
  start: number;
  end: number;
  original: string;
  replacement: string;
};
