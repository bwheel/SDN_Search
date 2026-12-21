// The golden search set (PLAN.md §6): real queries and the OFAC SDN entities
// they must find, against the live snapshot (dataAsOf 2026-12-18).
//
// expect  entities that must score at or above the threshold (recall)
// accept  entities that may also score that high without counting against
//         precision: relatives, subsidiaries, other names that genuinely match
// A query with no `expect` is a negative: nothing on the list should match.
//
// Categories: exact, word-order, partial, typo, translit (Latin spelling
// variants), native (native-script queries), id (exact identifier lookup),
// punctuation, diacritics, vessel-aircraft, address (tier 2), negative.

export type GoldenCategory =
  | "exact"
  | "word-order"
  | "partial"
  | "typo"
  | "translit"
  | "native"
  | "id"
  | "punctuation"
  | "diacritics"
  | "vessel-aircraft"
  | "address"
  | "negative";

export interface GoldenQuery {
  q: string;
  category: GoldenCategory;
  expect: string[];
  accept?: string[];
  note?: string;
}

/** The snapshot the ids below were taken from. */
export const GOLDEN_DATA_AS_OF = "2026-12-18";

const s = (n: number) => `ofac-sdn:${n}`;

// Entities that genuinely match some queries besides the expected one.
/** IRGC branches and units, and people whose remarks or address name the IRGC. */
const IRGC = [
  12055, 10465, 42600, 23475, 12056, 22693, 22692, 12727, 26719, 26720, 12477, 12788, 12066,
].map(s);
/** Groups with "Hizballah" / "Hezbollah" in a name. */
const HEZBOLLAH = [11462, 10411, 4707, 24588, 26446, 23685].map(s);
/** Al-Qa'ida branches, named "Al-Qa'ida in …". */
const AL_QAIDA = [11695, 27318, 8759, 16278, 13041, 6897, 20159].map(s);
/** Putin's daughters and ex-wife, listed with a.k.a. PUTINA. */
const PUTINA = [36420, 36236, 51142].map(s);
/** Members of the Assad family. */
const ASSAD = [29072, 29068, 12725, 41676, 29279, 29280, 29076, 12735].map(s);
/** Members of the Qadhafi family. */
const QADHAFI = [12627, 12628, 12629].map(s);
/** Rotenberg's children, whose patronymic is Arkadyevich. */
const ROTENBERG = [24183, 35313, 35309].map(s);
/** Lukashenka's sons, whose patronymic is Aliaksandravich. */
const LUKASHENKA = [32615, 9797].map(s);
/** Maduro's son and wife. */
const MADURO = [26946, 25079].map(s);

export const GOLDEN: GoldenQuery[] = [
  // exact
  { q: "PUTIN, Vladimir Vladimirovich", category: "exact", expect: [s(35096)] },
  { q: "KIM, Jong Un", category: "exact", expect: [s(20157)] },
  { q: "HIZBALLAH", category: "exact", expect: [s(4697)], accept: HEZBOLLAH },
  { q: "BANCO NACIONAL DE CUBA", category: "exact", expect: [s(306)] },
  { q: "ISLAMIC REVOLUTIONARY GUARD CORPS", category: "exact", expect: [s(10391)], accept: IRGC },
  { q: "LAZARUS GROUP", category: "exact", expect: [s(27307)] },
  { q: "HAMAS", category: "exact", expect: [s(4695)], accept: [s(11911), s(16517)] },
  { q: "GARANTEX", category: "exact", expect: [s(36025)] },
  { q: "MADURO MOROS, Nicolas", category: "exact", expect: [s(22790)] },
  { q: "irgc", category: "exact", expect: [s(10391)], accept: IRGC, note: "an a.k.a." },
  // word-order
  { q: "vladimir putin", category: "word-order", expect: [s(35096)] },
  { q: "jong un kim", category: "word-order", expect: [s(20157)] },
  { q: "nicolas maduro moros", category: "word-order", expect: [s(22790)], accept: MADURO },
  { q: "ramzan kadyrov", category: "word-order", expect: [s(23343)] },
  { q: "oleg deripaska", category: "word-order", expect: [s(24283)] },
  { q: "igor sechin", category: "word-order", expect: [s(16692)] },
  { q: "joaquin guzman loera", category: "word-order", expect: [s(6861)] },
  { q: "bashar assad", category: "word-order", expect: [s(12735)], accept: ASSAD },
  { q: "viktor vekselberg", category: "word-order", expect: [s(24306)] },
  { q: "arkady rotenberg", category: "word-order", expect: [s(16669)], accept: ROTENBERG },
  { q: "group lazarus", category: "word-order", expect: [s(27307)] },
  { q: "diosdado cabello rondon", category: "word-order", expect: [s(24424)] },
  // partial
  { q: "putin", category: "partial", expect: [s(35096)], accept: PUTINA },
  { q: "deripaska", category: "partial", expect: [s(24283)] },
  { q: "vekselberg", category: "partial", expect: [s(24306)] },
  { q: "rosneft", category: "partial", expect: [s(17022)], accept: [s(18299), s(51835)] },
  { q: "sberbank of russia", category: "partial", expect: [s(17018)], accept: [s(18715)] },
  { q: "wagner group", category: "partial", expect: [s(22543)] },
  { q: "guzman loera", category: "partial", expect: [s(6861)] },
  {
    q: "vladimir put",
    category: "partial",
    expect: [s(35096)],
    note: "last word still being typed",
  },
  // typo
  { q: "vladmir puttin", category: "typo", expect: [s(35096)] },
  { q: "ramzan kadirov", category: "typo", expect: [s(23343)] },
  { q: "nicholas maduro", category: "typo", expect: [s(22790)], accept: MADURO },
  { q: "hezbolah", category: "typo", expect: [s(4697)], accept: HEZBOLLAH },
  {
    q: "rosnfet",
    category: "typo",
    expect: [s(17022)],
    accept: [s(18299), s(51835)],
    note: "transposed letters",
  },
  { q: "oleg derapaska", category: "typo", expect: [s(24283)] },
  { q: "igor sechn", category: "typo", expect: [s(16692)] },
  { q: "joaquin guzman loiera", category: "typo", expect: [s(6861)], accept: [s(41897)] },
  { q: "lazarus grup", category: "typo", expect: [s(27307)] },
  { q: "banco nacional de kuba", category: "typo", expect: [s(306)] },
  { q: "islamic revolutionery guard corps", category: "typo", expect: [s(10391)], accept: IRGC },
  { q: "viktor vekselburg", category: "typo", expect: [s(24306)] },
  { q: "alishar usmanov", category: "typo", expect: [s(35283)] },
  { q: "qasem solemani", category: "typo", expect: [s(10481)] },
  { q: "kim jung un", category: "typo", expect: [s(20157)] },
  // translit
  { q: "lukashenko alexander", category: "translit", expect: [s(9760)], accept: LUKASHENKA },
  { q: "yevgeny prigozhin", category: "translit", expect: [s(21171)], accept: [s(31672)] },
  { q: "evgeniy prigozhin", category: "translit", expect: [s(21171)], accept: [s(31672)] },
  { q: "muammar gaddafi", category: "translit", expect: [s(12606)], accept: QADHAFI },
  { q: "moammar kadhafi", category: "translit", expect: [s(12606)], accept: QADHAFI },
  { q: "osama bin laden", category: "translit", expect: [s(6365)], accept: [s(6366)] },
  { q: "usama bin ladin", category: "translit", expect: [s(6365)], accept: [s(6366)] },
  { q: "qassem soleimani", category: "translit", expect: [s(10481)], accept: [s(37923), s(47358)] },
  { q: "ghasem soleimani", category: "translit", expect: [s(10481)], accept: [s(37923), s(47358)] },
  { q: "hassan nasrallah", category: "translit", expect: [s(2686)] },
  { q: "ali khamenei", category: "translit", expect: [s(26945)] },
  { q: "gennadiy timchenko", category: "translit", expect: [s(16666)] },
  { q: "arkadiy rotenberg", category: "translit", expect: [s(16669)], accept: ROTENBERG },
  { q: "hezbollah", category: "translit", expect: [s(4697)], accept: HEZBOLLAH },
  { q: "al qaeda", category: "translit", expect: [s(6366)], accept: AL_QAIDA },
  { q: "maher assad", category: "translit", expect: [s(12725)], accept: ASSAD },
  { q: "kim yo jong", category: "translit", expect: [s(21444)] },
  { q: "alexander lukashenka", category: "translit", expect: [s(9760)], accept: LUKASHENKA },
  // native
  { q: "Путин", category: "native", expect: [s(35096)], accept: PUTINA },
  { q: "Владимир Путин", category: "native", expect: [s(35096)] },
  { q: "Лукашенко Александр", category: "native", expect: [s(9760)], accept: LUKASHENKA },
  { q: "Сечин Игорь", category: "native", expect: [s(16692)] },
  {
    q: "Дерипаска Олег",
    category: "native",
    expect: [s(24283)],
    note: "no Cyrillic name on the list: needs the browser transliteration",
  },
  {
    q: "Мадуро",
    category: "native",
    expect: [s(22790)],
    accept: MADURO,
    note: "no Cyrillic name on the list",
  },
  { q: "بشار الأسد", category: "native", expect: [s(12735)], accept: ASSAD },
  { q: "ماهر الأسد", category: "native", expect: [s(12725)], accept: ASSAD },
  { q: "王国英", category: "native", expect: [s(16819)] },
  { q: "丹东至诚金属材料有限公司", category: "native", expect: [s(22603)] },
  { q: "神戸山口組", category: "native", expect: [s(20379)] },
  { q: "竹内照明", category: "native", expect: [s(17788)] },
  { q: "정성화", category: "native", expect: [s(24979)] },
  { q: "로케트공업부", category: "native", expect: [s(26852)] },
  { q: "ივანიშვილი ბიძინა", category: "native", expect: [s(52393)] },
  {
    q: "Βασιλειάδης Χριστόδουλος",
    category: "native",
    expect: [s(42057)],
    accept: [s(42059)],
    note: "lower case with accents and a final sigma; the list writes upper case",
  },
  { q: "ՏԱԿՈ ՍՊԸ", category: "native", expect: [s(38660)] },
  { q: "Иванишвили", category: "native", expect: [s(52393)] },
  { q: "группа вагнера", category: "native", expect: [s(22543)] },
  {
    q: "김정은",
    category: "native",
    expect: [s(20157)],
    note: "Hangul query, Latin-only name: Revised Romanization (gim jeong eun) vs the list's KIM Jong Un",
  },
  // id
  { q: "BTEJIRTH", category: "id", expect: [s(25677)], note: "SWIFT/BIC" },
  { q: "btej-ir-th", category: "id", expect: [s(25677)] },
  {
    q: "3K4rjdh8A5yi6LWvft2rbmyZvqEbPSSSX4",
    category: "id",
    expect: [s(36216)],
    note: "XBT wallet",
  },
  {
    q: "0x97b1043abd9e6fc31681635166d430a458d14f9c",
    category: "id",
    expect: [s(43377)],
    note: "ETH wallet",
  },
  { q: "IMO 9187629", category: "id", expect: [s(15036)] },
  { q: "9187629", category: "id", expect: [s(15036)], note: "IMO number without the prefix" },
  { q: "imo9187629", category: "id", expect: [s(15036)] },
  { q: "024421568", category: "id", expect: [s(26228)], note: "passport" },
  { q: "passport 024421568", category: "id", expect: [s(26228)] },
  { q: "LADI830828HGRRNS08", category: "id", expect: [s(19135)], note: "CURP" },
  { q: "91370125MA3F547335", category: "id", expect: [s(49126)], note: "USCC" },
  { q: "V3GK3", category: "id", expect: [s(51059)], note: "call sign" },
  { q: "314959000", category: "id", expect: [s(51583)], note: "MMSI" },
  { q: "6315230513", category: "id", expect: [s(43268)], note: "tax ID" },
  {
    q: "15906-9812772-1",
    category: "id",
    expect: [s(33954)],
    note: "national ID with dashes the list does not have",
  },
  { q: "1013409297", category: "id", expect: [s(15432)], note: "aircraft MSN" },
  // punctuation
  { q: "al-qaida", category: "punctuation", expect: [s(6366)], accept: AL_QAIDA },
  { q: "al qa'ida", category: "punctuation", expect: [s(6366)], accept: AL_QAIDA },
  { q: "alqaida", category: "punctuation", expect: [s(6366)], accept: AL_QAIDA },
  { q: "kata'ib hizballah", category: "punctuation", expect: [s(11462)] },
  { q: "kataib hizballah", category: "punctuation", expect: [s(11462)] },
  { q: "PRIVATE MILITARY COMPANY 'WAGNER'", category: "punctuation", expect: [s(22543)] },
  { q: "D.E.S. Defense Engineering Solutions", category: "punctuation", expect: [s(40496)] },
  { q: "DES defense engineering solutions ltd", category: "punctuation", expect: [s(40496)] },
  { q: "rosneft trading s.a.", category: "punctuation", expect: [s(18299)] },
  { q: "kobe yamaguchi gumi", category: "punctuation", expect: [s(20379)] },
  {
    q: "dandong zhicheng metallic material co., ltd.",
    category: "punctuation",
    expect: [s(22603)],
  },
  { q: "AL-ASSAD, Bashar", category: "punctuation", expect: [s(12735)], accept: ASSAD },
  { q: "bin-laden, osama", category: "punctuation", expect: [s(6365)], accept: [s(6366)] },
  { q: "((putin))", category: "punctuation", expect: [s(35096)], accept: PUTINA },
  {
    q: '"vladimir putin"',
    category: "punctuation",
    expect: [s(35096)],
    note: "quotes are just text",
  },
  {
    q: "putin*",
    category: "punctuation",
    expect: [s(35096)],
    accept: PUTINA,
    note: "so are wildcards",
  },
  { q: "vladimir+putin", category: "punctuation", expect: [s(35096)] },
  // diacritics
  { q: "Nicolás Maduro Moros", category: "diacritics", expect: [s(22790)], accept: MADURO },
  { q: "Joaquín Guzmán Loera", category: "diacritics", expect: [s(6861)] },
  { q: "Diosdado Cabello Rondón", category: "diacritics", expect: [s(24424)] },
  { q: "Gennadij Timčenko", category: "diacritics", expect: [s(16666)] },
  { q: "Muʿammar al-Qaḏḏāfī", category: "diacritics", expect: [s(12606)], accept: QADHAFI },
  // vessel-aircraft
  { q: "artavil", category: "vessel-aircraft", expect: [s(15036)] },
  { q: "ep-gol", category: "vessel-aircraft", expect: [s(15432)] },
  { q: "EP GOL", category: "vessel-aircraft", expect: [s(15432)] },
  // address
  {
    q: "Haji Mohammed Plaza, Tol Aram Road, Quetta",
    category: "address",
    expect: [s(15580), s(15582)],
  },
  { q: "Pasir Putih Prison", category: "address", expect: [s(21388)] },
  {
    q: "Federation East Tower Presnenskaya Embankment",
    category: "address",
    expect: [s(36025)],
    accept: [s(33151), s(48097)],
  },
  // negative
  { q: "john smith", category: "negative", expect: [] },
  { q: "taylor swift", category: "negative", expect: [] },
  { q: "angela merkel", category: "negative", expect: [] },
  { q: "microsoft corporation", category: "negative", expect: [] },
  { q: "mickey mouse", category: "negative", expect: [] },
  { q: "acme widget company", category: "negative", expect: [] },
  { q: "emmanuel macron", category: "negative", expect: [] },
  { q: "goldman sachs", category: "negative", expect: [] },
  { q: "volkswagen", category: "negative", expect: [] },
  { q: "vladimir pushkin", category: "negative", expect: [] },
  { q: "beyonce knowles", category: "negative", expect: [] },
  { q: "xqzv wkpl", category: "negative", expect: [] },
];
