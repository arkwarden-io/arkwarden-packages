# `@infraweaver-io/crosswalk`

The compliance crosswalk **vocabulary**, declared once.

| Module | What it is |
|---|---|
| `frameworks` | `FRAMEWORKS`, `FRAMEWORK_IDS`, `frameworkById`, `canEmbedControlText`, and the `FrameworkRegistryEntry` / `FrameworkLicence` / `FrameworkTier` types |
| `themes` | `CROSSWALK_THEMES`, `isCrosswalkTheme` — the closed set an authored policy rule may cite |

```ts
import { frameworkById, canEmbedControlText } from "@infraweaver-io/crosswalk/frameworks";
import { isCrosswalkTheme } from "@infraweaver-io/crosswalk/themes";
```

## Why this exists

The registry lived twice — `infraweaver-action/src/mcp/frameworks.ts` and
`infraweaver-ui/src/features/crosswalk/pack.ts` — pinned from both sides by a
committed `contracts/frameworks.json`. That fixture *detected* drift; one
declaration prevents it.

`revision` is the field that made it worth doing. It is the auditor-facing
provenance string naming the instrument revision a mapping was authored against,
so two different values is a compliance defect rather than a cosmetic one — and
it had drifted before.

The themes were a *third* hand-synced pair nobody had written down. Both sides
validate an authored rule's `theme`: the engine against the keys of its
themes → NIST hub, the Cloud against a hand-copied list whose comment admitted it
"mirrors the ENGINE's `THEME_TO_NIST` keys". A theme accepted on one side and
rejected on the other means an org saves a rule the engine will never emit — a
policy that reads as enforced and enforces nothing.

## What is deliberately NOT here

**`reviewed`.** Both repos carry a field by that name and they mean different
things: the engine's is when the registry ENTRY was last checked, the Cloud's is
when that framework's MAPPING was last reviewed. The layers are re-reviewed
independently and legitimately hold different dates, so a shared field would
force a false lockstep. Each side keeps its own — which is also why the old
fixture pinned eight fields and pointedly not this one.

**The control mappings.** The engine ships an indicative starter layer; the Cloud
ships the maintained, dated pack the subscription sells. Different data, different
review cadences — and the maintained pack does not belong in a package the OSS
engine resolves.

**The themes → NIST 800-53 hub.** That is the engine's own crosswalk layer. Only
the theme *vocabulary* is shared; what each theme resolves to is not.

## Adding a framework

Add the entry here, publish, then bump both consumers. Entries with no rows on
one side are normal — several exist only as the engine's indicative narration —
so each consumer selects the ids it actually carries rather than assuming the
whole registry.
