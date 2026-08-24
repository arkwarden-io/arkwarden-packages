/**
 * `@infraweaver-io/crosswalk` — the compliance crosswalk VOCABULARY, shared by
 * the engine and the Cloud.
 *
 * Vocabulary, not mappings. What both sides must agree on is which frameworks
 * exist and what revision each was authored against, and which themes an
 * authored rule may cite. The mapping layers themselves — the engine's
 * indicative starter and the Cloud's maintained pack — stay where they are, on
 * their own review cadences.
 *
 * Prefer the SUBPATH imports, matching the house style in the sibling packages.
 */
export {
  canEmbedControlText,
  FRAMEWORK_IDS,
  FRAMEWORKS,
  type FrameworkLicence,
  type FrameworkRegistryEntry,
  type FrameworkTier,
  frameworkById,
} from "./frameworks.ts";
export { CROSSWALK_THEMES, type CrosswalkTheme, isCrosswalkTheme } from "./themes.ts";
