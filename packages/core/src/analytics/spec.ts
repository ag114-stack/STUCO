// Shapes used by the analytics event catalogue (events.ts) and the type-level mapping from a
// catalogue entry to its TypeScript property object.
//
// Source: docs/architecture/analytics-events.md §1 (naming, sources), §3 (event tables),
// §10 (typed catalogue in packages/core).

/**
 * Where an event is sent from. Source: analytics-events.md §1 "Sources".
 * - `C`  sent from the app or web client (only once PostHog is initialised after opt-in).
 * - `S`  sent from an Edge Function after the RPC succeeds (posthog-node).
 * - `S∅` personless system event: `distinct_id = "system"`, `$process_person_profile: false`.
 */
export type EventSource = "C" | "S" | "S∅";

/** Property value types used in the §3 tables (`str`→string, `num`→number, `bool`→boolean). */
export type PropType = "string" | "int" | "number" | "boolean" | "uuid" | "enum" | "string[]" | "uuid[]";

/**
 * How a property's type was resolved when the Markdown did not spell it out in full:
 * - `global`         untyped shorthand prop typed from the §2 global property table (`city_slug`).
 * - `group`          untyped shorthand prop typed from the next typed prop in the same cell
 *                    (`offer_id`, `business_id`, `branch_id:uuid`). Base type only: never the
 *                    enum values or `|null`.
 * - `distance_bands` enum values taken from the §3.3 "Distance bands" note and §10 `DistanceBand`.
 * - `naming_rule`    dormant §3.17 prop with no type in the doc, typed from the §1 naming rules
 *                    and the same-named typed prop elsewhere in §3 (see the comment on each).
 */
export type PropResolution = "global" | "group" | "distance_bands" | "naming_rule";

export interface PropSpec {
  readonly type: PropType;
  /** Closed enum values. Absent on an enum means "open": any lower snake_case token. */
  readonly values?: readonly string[];
  /** `|null` in the doc. Nullable properties are also optional; everything else is required. */
  readonly nullable?: boolean;
  /** Single `=example` written after an enum: an example, not a closed list. */
  readonly example?: string;
  readonly via?: PropResolution;
}

export interface EventSpec {
  /** `null` where the dictionary does not say (only some dormant §3.17 events). */
  readonly src: EventSource | null;
  /** Section of docs/architecture/analytics-events.md the event is defined in. */
  readonly section: string;
  readonly props: Readonly<Record<string, PropSpec>>;
  /** Marked *new* in the dictionary (Stage C). */
  readonly isNew?: boolean;
  /** §3.17 P2 events: defined now, dormant behind flags. */
  readonly dormant?: boolean;
}

/** TypeScript value type for one property spec (before nullability). */
export type PropValue<P extends PropSpec> = P extends {
  readonly type: "enum";
  readonly values: readonly (infer V)[];
}
  ? V
  : P extends { readonly type: "enum" | "string" | "uuid" }
    ? string
    : P extends { readonly type: "int" | "number" }
      ? number
      : P extends { readonly type: "boolean" }
        ? boolean
        : P extends { readonly type: "string[]" | "uuid[]" }
          ? readonly string[]
          : never;

type NullableKeys<Props> = {
  [K in keyof Props]: Props[K] extends { readonly nullable: true } ? K : never;
}[keyof Props];

type RequiredKeys<Props> = Exclude<keyof Props, NullableKeys<Props>>;

type Simplify<T> = { [K in keyof T]: T[K] } & {};

/** Property object for a catalogue `props` record: required unless `nullable`. */
export type PropsOf<Props extends Readonly<Record<string, PropSpec>>> = Simplify<
  { [K in RequiredKeys<Props>]: PropValue<Props[K]> } & {
    [K in NullableKeys<Props>]?: PropValue<Props[K]> | null;
  }
>;
