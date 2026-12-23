import type { RaidbossData } from 'cactbot/types/data';
import type {
  BaseTrigger, BaseTriggerSet, LooseTriggerSet, NetRegexTrigger,
} from 'cactbot/types/trigger';
import type { RaidbossOptions } from 'cactbot/ui/raidboss/raidboss_options';
import type { Lang } from 'cactbot/resources/languages';

type LocalRegex = Partial<Record<`${'regex' | 'netRegex'}${Capitalize<Lang>}`, RegExp>>;

type Modern<T> = T extends { id: string }
  ? Omit<T, 'id'> & { id?: string } & LocalRegex
  : never;

type Legacy<D extends RaidbossData> =
  Partial<BaseTrigger<D & Record<string, any>, 'None'>> & LocalRegex & {
    type?: never;
    regex?: RegExp;
    netRegex?: RegExp;
  };

type UserSet<S extends object> =
  Omit<Partial<BaseTriggerSet<RaidbossData & S>>, 'triggers'> & {
    initData?: () => S;
    zoneRegex?: LooseTriggerSet['zoneRegex'];
    triggers?: Array<Modern<NetRegexTrigger<RaidbossData & S>> | Legacy<RaidbossData & S>>;
  };

type KnownOptions = {
  [K in keyof RaidbossOptions as string extends K ? never
    : number extends K ? never : K]: RaidbossOptions[K];
};

// Non-global entry points for the editor's field lists.
type Filters = import('cactbot/types/net_props').NetParams;
type Results = import('cactbot/types/net_matches').NetMatches;
type SetKeys = UserSet<{}>;
type TriggerKeys = BaseTrigger<RaidbossData, 'None'> & LocalRegex & {
  type?: string; regex?: RegExp; netRegex?: RegExp;
};
type DataKeys = RaidbossData;
type PartyKeys = RaidbossData['party'];
type Zones = typeof import('cactbot/resources/zone_id').default;

declare global {
  const Options: Omit<KnownOptions, 'Triggers'> & Record<string, unknown> & {
    Triggers: Omit<RaidbossOptions['Triggers'], 'push'> & {
      push<S extends object = {}>(set: UserSet<S>): number;
    };
  };
  const ZoneId: typeof import('cactbot/resources/zone_id').default;
  const Responses: typeof import('cactbot/resources/responses').Responses;
  const Conditions: typeof import('cactbot/resources/conditions').default;
  const NetRegexes: typeof import('cactbot/resources/netregexes').default;
  const Regexes: typeof import('cactbot/resources/regexes').default;
  const Outputs: typeof import('cactbot/resources/outputs').default;
  const Util: typeof import('cactbot/resources/util').default;
  const ContentType: typeof import('cactbot/resources/content_type').default;
  const ZoneInfo: typeof import('cactbot/resources/zone_info').default;
}

