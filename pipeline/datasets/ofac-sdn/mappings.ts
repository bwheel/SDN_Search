// OFAC Enhanced XML vocabulary → common schema. Labels on the left are OFAC's
// reference values as they appear in SDN_ENHANCED.XML.

import type { EntityKind, NamePartType, NameType } from "../../../src/lib/schema.ts";

export const ENTITY_KIND: Record<string, EntityKind> = {
  Individual: "person",
  Entity: "organization",
  Vessel: "vessel",
  Aircraft: "aircraft",
};

export const ALIAS_TYPE: Record<string, Exclude<NameType, "primary">> = {
  "A.K.A.": "aka",
  "F.K.A.": "fka",
  "N.K.A.": "nka",
};

/** OFAC script names → ISO 15924. */
export const SCRIPT: Record<string, string> = {
  Latin: "Latn",
  Cyrillic: "Cyrl",
  Arabic: "Arab",
  Armenian: "Armn",
  "Chinese Simplified": "Hans",
  "Chinese Traditional": "Hant",
  Georgian: "Geor",
  Greek: "Grek",
  Hangul: "Hang",
  Hebrew: "Hebr",
  Japanese: "Jpan",
  Korean: "Kore",
};

/** Name part types. Whole-name parts (Entity/Vessel/Aircraft Name) map to null: not kept as parts. */
export const NAME_PART: Record<string, NamePartType | null> = {
  "First Name": "given",
  "Middle Name": "middle",
  "Last Name": "family",
  "Maiden Name": "maiden",
  Patronymic: "patronymic",
  Matronymic: "matronymic",
  Nickname: "nickname",
  "Entity Name": null,
  "Vessel Name": null,
  "Aircraft Name": null,
};

export type AddressField = "street" | "city" | "region" | "postalCode";

export const ADDRESS_PART: Record<string, AddressField> = {
  ADDRESS1: "street",
  ADDRESS2: "street",
  ADDRESS3: "street",
  CITY: "city",
  "STATE/PROVINCE": "region",
  REGION: "region",
  "POSTAL CODE": "postalCode",
};

/** Country labels that mean "no country". */
export const NO_COUNTRY = new Set(["undetermined", "unknown", "none identified"]);

/**
 * How a feature is mapped:
 * - "fact": a fact with the given display type;
 * - "identifier": an identifier (exact-lookup ID such as a wallet or MSN);
 * - country: also add the value's country to the entity's `countries`
 *   ("ref" from the feature's valueRefId, "text" by parsing the value).
 */
export type FeatureMapping = {
  as: "fact" | "identifier";
  type: string;
  country?: "ref" | "text";
};

const fact = (type: string, country?: "ref" | "text"): FeatureMapping =>
  country ? { as: "fact", type, country } : { as: "fact", type };
const id = (type: string): FeatureMapping => ({ as: "identifier", type });

export const FEATURE: Record<string, FeatureMapping> = {
  // People
  Birthdate: fact("Birth date"),
  "Place of Birth": fact("Place of birth"),
  "Nationality Country": fact("Nationality", "ref"),
  "Citizenship Country": fact("Citizenship", "ref"),
  Gender: fact("Gender"),
  // Organizations
  "Organization Established Date": fact("Established"),
  "Organization Type:": fact("Organization type"),
  "Target Type": fact("Target type"),
  // Vessels
  "Vessel Flag": fact("Vessel flag", "text"),
  "Other Vessel Flag": fact("Other vessel flag", "text"),
  "Former Vessel Flag": fact("Former vessel flag"),
  "VESSEL TYPE": fact("Vessel type"),
  "Other Vessel Type": fact("Other vessel type"),
  "Vessel Owner": fact("Vessel owner"),
  "Vessel Tonnage": fact("Tonnage"),
  "Vessel Gross Registered Tonnage": fact("Gross registered tonnage"),
  "Vessel Year of Build": fact("Year of build"),
  "Vessel Call Sign": id("Call sign"),
  "Other Vessel Call Sign": id("Other call sign"),
  // Aircraft
  "Aircraft Model": fact("Aircraft model"),
  "Aircraft Operator": fact("Aircraft operator"),
  "Aircraft Manufacture Date": fact("Manufacture date"),
  "Aircraft Manufacturer's Serial Number (MSN)": id("Aircraft MSN"),
  "Aircraft Construction Number (also called L/N or S/N or F/N)": id(
    "Aircraft construction number",
  ),
  "Aircraft Mode S Transponder Code": id("Mode S transponder code"),
  "Aircraft Tail Number": id("Tail number"),
  "Previous Aircraft Tail Number": id("Previous tail number"),
  "Registration Country": fact("Registration country", "ref"),
  "Nationality of Registration": fact("Nationality of registration", "ref"),
  // Contact
  "Email Address": fact("Email"),
  "Phone Number": fact("Phone"),
  Website: fact("Website"),
  "UN/LOCODE": fact("UN/LOCODE"),
  // Financial identifiers
  "SWIFT/BIC": id("SWIFT/BIC"),
  "BIK (RU)": id("BIK (RU)"),
  "D-U-N-S Number": id("D-U-N-S number"),
  ISIN: id("ISIN"),
  "Equity Ticker": id("Equity ticker"),
  "MICEX Code": id("MICEX code"),
  // Sanctions information
  "Secondary sanctions risk:": fact("Secondary sanctions risk"),
  "Additional Sanctions Information -": fact("Additional sanctions information"),
  "Transactions Prohibited For Persons Owned or Controlled By U.S. Financial Institutions:": fact(
    "Transactions prohibited for persons owned or controlled by U.S. financial institutions",
  ),
  "CAATSA Section 235 Information:": fact("CAATSA Section 235 information"),
  "Executive Order 13662 Directive Determination -": fact(
    "Executive Order 13662 directive determination",
  ),
  "Executive Order 13846 information:": fact("Executive Order 13846 information"),
  "Executive Order 14014 Directive Information:": fact(
    "Executive Order 14014 directive information",
  ),
  "Executive Order 14024 Directive Information": fact(
    "Executive Order 14024 directive information",
  ),
  "Executive Order 14024 Directive Information -": fact(
    "Executive Order 14024 directive information",
  ),
  "Executive Order 14059 information:": fact("Executive Order 14059 information"),
  "Effective Date (EO 14024 Directive 2):": fact("Effective date (EO 14024 Directive 2)"),
  "Effective Date (EO 14024 Directive 3):": fact("Effective date (EO 14024 Directive 3)"),
  "Listing Date (EO 14024 Directive 2):": fact("Listing date (EO 14024 Directive 2)"),
  "Listing Date (EO 14024 Directive 3):": fact("Listing date (EO 14024 Directive 3)"),
  "HKAA Section 6 Information:": fact("HKAA Section 6 information"),
  "IFCA Determination -": fact("IFCA determination"),
  "PAIPA Section 2 Information:": fact("PAIPA Section 2 information"),
  "PEESA Information:": fact("PEESA information"),
  "Additional Program Tags -": fact("Additional program tags"),
};

/** Every "Digital Currency Address - XXX" type is an identifier with the same label. */
const WALLET = /^Digital Currency Address - ([A-Z0-9]+)$/;

/**
 * Mapping for a feature type label. Unknown types become facts with a tidied
 * label and are reported, so a new OFAC feature type never fails a refresh.
 */
export function featureMapping(label: string): { mapping: FeatureMapping; known: boolean } {
  const known = FEATURE[label];
  if (known) return { mapping: known, known: true };
  const wallet = WALLET.exec(label);
  if (wallet) return { mapping: id(`Digital currency address - ${wallet[1]}`), known: true };
  return { mapping: fact(tidyLabel(label)), known: false };
}

/** "Some Label:" / "Some Label -" → "Some Label". */
export function tidyLabel(label: string): string {
  return label.replace(/\s*[:-]\s*$/, "").trim() || label;
}

/** Flag values such as "Mozambique (False)" or "Botswana False" mark false flags. */
export const FALSE_FLAG = /\(?\bfalse\b\)?\s*$/i;
