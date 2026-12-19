/**
 * The languages Whisper transcribes, as the Whisper language code OpenWaggle stores in the
 * `voiceLanguage` setting and passes to transformers.js, with the English name the setting shows.
 * The codes are Whisper's own (`jw` for Javanese, `no` for Norwegian), the list transformers.js
 * checks a `language` option against (`WHISPER_LANGUAGES` in its `common_whisper.js`).
 */
export const WHISPER_LANGUAGES = [
  ['en', 'English'],
  ['zh', 'Chinese'],
  ['de', 'German'],
  ['es', 'Spanish'],
  ['ru', 'Russian'],
  ['ko', 'Korean'],
  ['fr', 'French'],
  ['ja', 'Japanese'],
  ['pt', 'Portuguese'],
  ['tr', 'Turkish'],
  ['pl', 'Polish'],
  ['ca', 'Catalan'],
  ['nl', 'Dutch'],
  ['ar', 'Arabic'],
  ['sv', 'Swedish'],
  ['it', 'Italian'],
  ['id', 'Indonesian'],
  ['hi', 'Hindi'],
  ['fi', 'Finnish'],
  ['vi', 'Vietnamese'],
  ['he', 'Hebrew'],
  ['uk', 'Ukrainian'],
  ['el', 'Greek'],
  ['ms', 'Malay'],
  ['cs', 'Czech'],
  ['ro', 'Romanian'],
  ['da', 'Danish'],
  ['hu', 'Hungarian'],
  ['ta', 'Tamil'],
  ['no', 'Norwegian'],
  ['th', 'Thai'],
  ['ur', 'Urdu'],
  ['hr', 'Croatian'],
  ['bg', 'Bulgarian'],
  ['lt', 'Lithuanian'],
  ['la', 'Latin'],
  ['mi', 'Maori'],
  ['ml', 'Malayalam'],
  ['cy', 'Welsh'],
  ['sk', 'Slovak'],
  ['te', 'Telugu'],
  ['fa', 'Persian'],
  ['lv', 'Latvian'],
  ['bn', 'Bengali'],
  ['sr', 'Serbian'],
  ['az', 'Azerbaijani'],
  ['sl', 'Slovenian'],
  ['kn', 'Kannada'],
  ['et', 'Estonian'],
  ['mk', 'Macedonian'],
  ['br', 'Breton'],
  ['eu', 'Basque'],
  ['is', 'Icelandic'],
  ['hy', 'Armenian'],
  ['ne', 'Nepali'],
  ['mn', 'Mongolian'],
  ['bs', 'Bosnian'],
  ['kk', 'Kazakh'],
  ['sq', 'Albanian'],
  ['sw', 'Swahili'],
  ['gl', 'Galician'],
  ['mr', 'Marathi'],
  ['pa', 'Punjabi'],
  ['si', 'Sinhala'],
  ['km', 'Khmer'],
  ['sn', 'Shona'],
  ['yo', 'Yoruba'],
  ['so', 'Somali'],
  ['af', 'Afrikaans'],
  ['oc', 'Occitan'],
  ['ka', 'Georgian'],
  ['be', 'Belarusian'],
  ['tg', 'Tajik'],
  ['sd', 'Sindhi'],
  ['gu', 'Gujarati'],
  ['am', 'Amharic'],
  ['yi', 'Yiddish'],
  ['lo', 'Lao'],
  ['uz', 'Uzbek'],
  ['fo', 'Faroese'],
  ['ht', 'Haitian Creole'],
  ['ps', 'Pashto'],
  ['tk', 'Turkmen'],
  ['nn', 'Norwegian Nynorsk'],
  ['mt', 'Maltese'],
  ['sa', 'Sanskrit'],
  ['lb', 'Luxembourgish'],
  ['my', 'Burmese'],
  ['bo', 'Tibetan'],
  ['tl', 'Tagalog'],
  ['mg', 'Malagasy'],
  ['as', 'Assamese'],
  ['tt', 'Tatar'],
  ['haw', 'Hawaiian'],
  ['ln', 'Lingala'],
  ['ha', 'Hausa'],
  ['ba', 'Bashkir'],
  ['jw', 'Javanese'],
  ['su', 'Sundanese'],
] as const

export type WhisperLanguageCode = (typeof WHISPER_LANGUAGES)[number][0]

export const WHISPER_LANGUAGE_CODES = WHISPER_LANGUAGES.map(([code]) => code)

/** The voice language when the operating system's language is not one Whisper supports. */
export const FALLBACK_VOICE_LANGUAGE: WhisperLanguageCode = 'en'

const WHISPER_LANGUAGE_CODE_SET: ReadonlySet<string> = new Set(WHISPER_LANGUAGE_CODES)

export function isWhisperLanguageCode(value: string): value is WhisperLanguageCode {
  return WHISPER_LANGUAGE_CODE_SET.has(value)
}

/**
 * BCP 47 language subtags that name a Whisper language under another code: Bokmål is Whisper's
 * Norwegian, Filipino its Tagalog, and `jv`, `iw`, `in` and `ji` are Javanese, Hebrew, Indonesian
 * and Yiddish (the last three are the deprecated codes some systems still report).
 */
const LOCALE_LANGUAGE_ALIASES: Readonly<Record<string, WhisperLanguageCode>> = {
  nb: 'no',
  fil: 'tl',
  jv: 'jw',
  iw: 'he',
  in: 'id',
  ji: 'yi',
}

/**
 * The Whisper language of a BCP 47 tag such as `de-DE`, `pt_BR` or `zh-Hans-CN`: its language
 * subtag, when Whisper supports it, otherwise `null`.
 */
function whisperLanguageFromLocale(tag: string) {
  const language = tag.trim().toLowerCase().split(/[-_]/)[0] ?? ''
  const code = LOCALE_LANGUAGE_ALIASES[language] ?? language
  return isWhisperLanguageCode(code) ? code : null
}

/**
 * The default voice language: the operating system's language (the first of its preferred
 * languages) when Whisper supports it, otherwise English.
 */
export function defaultVoiceLanguage(systemLanguages: readonly string[]) {
  const first = systemLanguages[0]
  return (first === undefined ? null : whisperLanguageFromLocale(first)) ?? FALLBACK_VOICE_LANGUAGE
}
