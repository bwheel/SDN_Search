// Display words for the search UI, shared by the page build and the browser.
// Type-only imports: nothing here may pull zod or the scorer into a bundle.

import type { EntityKind, NameType } from "../../lib/schema.ts";
import type { ScoreLabel } from "../../lib/score.ts";
import type { Match } from "../engine.ts";

export const KIND_LABELS: Record<EntityKind, string> = {
  person: "Person",
  organization: "Organization",
  vessel: "Vessel",
  aircraft: "Aircraft",
};

export const SCORE_LABELS: Record<ScoreLabel, string> = {
  strong: "Strong",
  possible: "Possible",
  weak: "Weak",
};

const NAME_LABELS: Record<NameType, string> = {
  primary: "name",
  aka: "alias (a.k.a.)",
  fka: "former name (f.k.a.)",
  nka: "new name (n.k.a.)",
};

/**
 * What matched, in words: "name", "weak alias (a.k.a.)", "ID number
 * (Passport)", "address", "remarks", plus "via transliteration" when the match
 * went through a conversion between scripts.
 */
export function matchLabel(
  match: Pick<Match, "field" | "nameType" | "weak" | "transliterated" | "idType">,
): string {
  let label: string;
  switch (match.field) {
    case "name": {
      const type = NAME_LABELS[match.nameType ?? "primary"];
      label = match.weak ? `weak ${type === "name" ? "alias" : type}` : type;
      break;
    }
    case "identifier":
      label = match.idType ? `ID number (${match.idType})` : "ID number";
      break;
    case "address":
      label = "address";
      break;
    case "remarks":
      label = "remarks";
      break;
  }
  return match.transliterated ? `${label}, via transliteration` : label;
}
