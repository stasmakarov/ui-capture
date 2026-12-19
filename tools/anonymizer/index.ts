export type {
  AnonymizeCandidate,
  ApplyLessonResult,
  CandidateSource,
  CourseDictionary,
  DataCategory,
  DictionaryEntry,
  DictionaryHit,
  DictionarySource,
  FormatHint,
  FormatHintKind,
  ReplaceRule,
  ScanResult,
  ScreenHtmlMap,
  SelectGroupCandidate,
  SelectOptionCandidate,
  SuggestItem,
  Suggestion,
} from './types.ts'
export { DATA_CATEGORIES, DICTIONARY_SOURCES } from './types.ts'

export {
  UNCATEGORIZED_KEY,
  UNCATEGORIZED_TITLE,
  anonymizerDir,
  anonymizerDirFromLessons,
  dataDirFromLessons,
  dictionaryFileMode,
  dictionaryKeyForCourse,
  emptyDictionary,
  findDictionaryEntry,
  parseCourseDictionary,
  readDictionary,
  resolveDictionaryFile,
  sanitizeDictionaryKey,
  upsertDictionaryEntries,
  withDictionaryLock,
  writeDictionary,
} from './dictionary.ts'

export { innWithChecksum, isValidInn, isValidSnils, snilsChecksum, snilsWithChecksum } from './checksum.ts'

export {
  collectTextChunks,
  countOccurrences,
  extractInputCandidates,
  extractSelectGroups,
  findDictionaryHits,
  findFormatHints,
  scanLesson,
} from './detect.ts'

export { generateFake, generatedInnIsValid, generatedSnilsIsValid, suggestReplacements } from './generate.ts'

export {
  applyCase,
  applyReplacementsToLesson,
  prepareRules,
  previewLessonReplacement,
  replaceInHtml,
  replaceInText,
  replaceInUrl,
} from './replace.ts'

export { classifyValue, normalizeText } from './text.ts'
