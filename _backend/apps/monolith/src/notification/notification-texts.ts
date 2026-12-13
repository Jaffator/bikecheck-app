import { NotificationType } from './notification-types.config';
import { CATALOGUE_NAMES } from './catalogue-names.generated';
import { DEFAULT_TIME_ZONE } from '../service-tracking/plan-reminder';

// The languages the app ships translations for. Anything else — including a
// user who never picked one — falls back to English.
export type NotificationLanguage = 'cs' | 'en';

const FALLBACK_LANGUAGE: NotificationLanguage = 'en';

export function resolveLanguage(language: string | null): NotificationLanguage {
  return language === 'cs' || language === 'en' ? language : FALLBACK_LANGUAGE;
}

// What a notification carries besides its type: the facts its text is built
// from, and the ids its route is filled in from. Every field is optional
// because a payload only holds what its own type needs, and a notification
// created before a field existed must still render.
//
// The id fields are what NOTIFICATION_CONFIG's route placeholders are named
// after — ':bikeId' is filled from bikeId — so a placeholder with no field
// here can never be filled, and the route is dropped rather than sent broken.
export interface NotificationTextPayload {
  // Route placeholders.
  bikeId?: number;
  activityId?: string;
  gearId?: string;
  // The service wizard's ids for the job a plan reminder opens.
  groupId?: number;
  actionId?: number;
  componentMountedId?: number;
  // Text values.
  bikeName?: string;
  km?: number;
  // Metres climbed. Named for what it is rather than for the column it came from, like
  // every other field here.
  elevationM?: number;
  gearName?: string;
  // How many Tracked Actions on the bike are coming up, due, and past due. Where the bike
  // stands, not only what just moved - the line has to size the job, and an action
  // announced last week is still an action waiting.
  soonCount?: number;
  dueCount?: number;
  overdueCount?: number;
  // The worst band the bike stands in, which is what the headline and the icon read.
  level?: 'warning' | 'critical' | 'overdue';
  // The Tracked Actions that crossed a band in this evaluation - the news itself, named.
  crossed?: CrossedAction[];
  // The Tracked Actions planned for today, worst first.
  planned?: CrossedAction[];
  // The other party of a follow, as the app names people. Absent when they have none.
  handle?: string;
  personName?: string;
  // Billing: when Pro ends (ISO instant), how many bikes locked, how many waiting rides an unlock assigned.
  endsAt?: string;
  bikeCount?: number;
  rideCount?: number;
}

// One Tracked Action that just crossed: the part and the job, each as a catalogue key with
// the raw name behind it for a type the owner named themselves, and how far along it is.
export interface CrossedAction {
  componentKey: string | null;
  componentName: string;
  actionKey: string | null;
  actionName: string;
  percentage: number;
  // The service wizard link's ids (ADR 0030); absent on notifications created before they were added.
  componentMountedId?: number;
  actionId?: number;
  groupId?: number;
}

// Both halves are written from the payload, because a maintenance reminder's headline
// turns on whether anything is past due and not only on how much.
interface NotificationText {
  title: (payload: NotificationTextPayload) => string;
  body: (payload: NotificationTextPayload) => string;
}

type NotificationTexts = Record<NotificationLanguage, NotificationText>;

// Push notifications are rendered by the OS while the app is not running, so
// their text cannot be translated on the client the way the in-app list would
// be — it has to be written in the user's language here, at creation time.
// A notification therefore keeps the language it was created in; switching
// language later changes new notifications only.
const TEXTS: Record<NotificationType, NotificationTexts> = {
  strava_activity_saved: {
    cs: {
      title: () => 'Nová jízda',
      body: (payload) => rideBody(payload, 'km', 'Jízda byla přidána'),
    },
    en: {
      title: () => 'New ride',
      body: (payload) => rideBody(payload, 'km', 'Ride added'),
    },
  },
  strava_activity_unassigned: {
    cs: {
      title: () => 'Nová jízda čeká na kolo',
      body: (payload) => unassignedBody(payload, 'km', 'Vyber, ke kterému kolu jízda patří.'),
    },
    en: {
      title: () => 'New ride needs a bike',
      body: (payload) => unassignedBody(payload, 'km', 'Pick the bike this ride belongs to.'),
    },
  },
  maintenance_due: {
    cs: {
      // 70 says a job is on the horizon; 95 asks the owner to order the part; 100 and every
      // ten above it tell them how far past due they are riding. The worst band names the
      // notification; the body names the job that moved.
      title: (payload) => MAINTENANCE_TITLES.cs[payload.level ?? 'critical'],
      body: (payload) =>
        maintenanceBody(payload, 'cs', {
          soon: 'brzy',
          due: 'k servisu',
          overdue: 'po termínu',
          more: (count) => `+${count} ${count < 5 ? 'další' : 'dalších'}`,
          named: (bike) => `Kolo ${bike} potřebuje servis.`,
          fallback: 'Kolo potřebuje servis.',
        }),
    },
    en: {
      title: (payload) => MAINTENANCE_TITLES.en[payload.level ?? 'critical'],
      body: (payload) =>
        maintenanceBody(payload, 'en', {
          soon: 'soon',
          due: 'due',
          overdue: 'overdue',
          more: (count) => `+${count} more`,
          named: (bike) => `${bike} needs a service.`,
          fallback: 'A bike needs a service.',
        }),
    },
  },
  service_planned: {
    cs: {
      title: () => 'Dnes máš naplánovaný servis',
      body: (payload) => plannedBody(payload, 'cs', (count) => `+${count} ${count < 5 ? 'další' : 'dalších'}`),
    },
    en: {
      title: () => 'Service planned for today',
      body: (payload) => plannedBody(payload, 'en', (count) => `+${count} more`),
    },
  },
  achievement_unlocked: {
    cs: {
      title: () => 'Nový úspěch',
      body: () => 'Odemkl jsi nový úspěch.',
    },
    en: {
      title: () => 'Achievement unlocked',
      body: () => 'You unlocked a new achievement.',
    },
  },
  new_follower: {
    cs: {
      title: () => 'Nový sledující',
      body: (payload) => `${personLabel(payload, 'Někdo')} teď sleduje tvoji garáž.`,
    },
    en: {
      title: () => 'New follower',
      body: (payload) => `${personLabel(payload, 'Someone')} now follows your garage.`,
    },
  },
  follow_request: {
    cs: {
      title: () => 'Nová žádost o sledování',
      body: (payload) => `${personLabel(payload, 'Někdo')} chce sledovat tvoji garáž.`,
    },
    en: {
      title: () => 'New follow request',
      body: (payload) => `${personLabel(payload, 'Someone')} wants to follow your garage.`,
    },
  },
  follow_accepted: {
    cs: {
      title: () => 'Žádost přijata',
      body: (payload) => `Garáž${garageLabel(payload)} je pro tebe otevřená.`,
    },
    en: {
      title: () => 'Request accepted',
      body: (payload) => `The garage${garageLabel(payload, ' of')} is open to you.`,
    },
  },
  strava_disconnected: {
    cs: {
      title: () => 'Strava odpojena',
      body: () => 'Data ze Stravy byla smazána. Najeté km a opotřebení dílů zůstávají.',
    },
    en: {
      title: () => 'Strava disconnected',
      body: () => 'Your Strava data was deleted. Distance and part wear stay.',
    },
  },
  pro_key_ending: {
    cs: {
      title: () => 'Pro z klíče brzy končí',
      // The Czech date ends on its own full stop, so it closes the sentence.
      body: (payload) => `Pro z klíče končí ${dayLabel(payload, 'cs')} Pak se další kola zamknou.`,
    },
    en: {
      title: () => 'Pro from your key ends soon',
      body: (payload) => `Pro from your key ends on ${dayLabel(payload, 'en')}. Then your other bikes lock.`,
    },
  },
  pro_payment_failed: {
    cs: {
      title: () => 'Platba se nezdařila',
      body: (payload) => `Aktualizuj kartu. Pro poběží do ${dayLabel(payload, 'cs')}`,
    },
    en: {
      title: () => 'Payment failed',
      body: (payload) => `Update your card. Pro keeps running until ${dayLabel(payload, 'en')}.`,
    },
  },
  pro_bikes_locked: {
    cs: {
      title: () => 'Pro skončilo',
      body: (payload) => `${czechCount(payload.bikeCount ?? 0, LOCKED_BIKES_CS)}. Nic se nesmazalo.`,
    },
    en: {
      title: () => 'Pro ended',
      body: (payload) => {
        const count = payload.bikeCount ?? 0;
        return `${count} ${count === 1 ? 'bike is' : 'bikes are'} locked. Nothing was deleted.`;
      },
    },
  },
  pro_bikes_unlocked: {
    cs: {
      title: () => 'Kola odemčena',
      body: (payload) =>
        withRides('Kola zase jedou s tebou.', payload, (count) => czechCount(count, ASSIGNED_RIDES_CS)),
    },
    en: {
      title: () => 'Bikes unlocked',
      body: (payload) =>
        withRides('Your bikes are back.', payload, (count) =>
          count === 1 ? '1 waiting ride was assigned' : `${count} waiting rides were assigned`,
        ),
    },
  },
  ai_answer_ready: {
    cs: { title: () => 'Odpověď je hotová', body: () => 'Mrkni do chatu.' },
    en: { title: () => 'Your answer is ready', body: () => 'Take a look in the chat.' },
  },
};

type CzechForms = [one: string, few: string, many: string];

const LOCKED_BIKES_CS: CzechForms = ['{n} kolo je zamčené', '{n} kola jsou zamčená', '{n} kol je zamčeno'];
const ASSIGNED_RIDES_CS: CzechForms = [
  'Přiřazena {n} čekající jízda',
  'Přiřazeny {n} čekající jízdy',
  'Přiřazeno {n} čekajících jízd',
];

// 1, 2-4, 5 and up: the three Czech forms a whole count takes.
function czechCount(count: number, forms: CzechForms): string {
  const form = count === 1 ? forms[0] : count >= 2 && count <= 4 ? forms[1] : forms[2];
  return form.replace('{n}', String(count));
}

// No rides waited: the line ends with the unlock alone rather than a zero.
function withRides(lead: string, payload: NotificationTextPayload, ridesLabel: (count: number) => string): string {
  const count = payload.rideCount ?? 0;
  return count === 0 ? lead : `${lead} ${ridesLabel(count)}.`;
}

// The day Pro ends as the rider's calendar shows it; the account has no zone, so Prague, as the AI month.
function dayLabel(payload: NotificationTextPayload, language: NotificationLanguage): string {
  if (payload.endsAt === undefined) return '';
  const format =
    language === 'cs'
      ? new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', timeZone: DEFAULT_TIME_ZONE })
      : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: DEFAULT_TIME_ZONE });
  return format.format(new Date(payload.endsAt));
}

// "Jarda Novák (@jaffa)", or whichever half is known: a follower without a profile has no
// handle, an account without a name reads as its handle alone.
function personLabel(payload: NotificationTextPayload, anonymous: string): string {
  const handle = payload.handle ? `@${payload.handle}` : null;
  if (payload.personName) return handle ? `${payload.personName} (${handle})` : payload.personName;
  return handle ?? anonymous;
}

// " @jaffa (Jarda Novák)": the address first, since it is what the reader will open. The
// lead ("of") comes only with a label - nothing at all rather than a stray word.
function garageLabel(payload: NotificationTextPayload, lead = ''): string {
  const handle = payload.handle ? `@${payload.handle}` : null;
  const owner = payload.personName ?? null;
  const label = handle && owner ? `${handle} (${owner})` : (handle ?? owner);
  return label === null ? '' : `${lead} ${label}`;
}

// "42 km · 620 m ↑ · Canyon Grail" — whichever parts the payload actually carries, so a
// ride saved without a distance still reads as a sentence rather than a stray
// separator.
function rideBody(payload: NotificationTextPayload, unit: string, fallback: string): string {
  const parts: string[] = [];
  if (payload.km !== undefined) parts.push(`${payload.km} ${unit}`);
  const climb = climbed(payload);
  if (climb !== null) parts.push(climb);
  if (payload.bikeName) parts.push(payload.bikeName);
  return parts.length > 0 ? parts.join(' · ') : fallback;
}

// "620 m ↑", or nothing at all: a flat ride and a ride whose climb was never recorded
// both read better without the figure than with a zero.
function climbed(payload: NotificationTextPayload): string | null {
  if (!payload.elevationM) return null;
  return `${payload.elevationM} m ↑`;
}

// "Canyon Grail · 2 due, 1 overdue": the bike, then the size of the job, so one line says
// whether this is an errand or an afternoon. A notification written before the counts
// existed carries none, and still has to read as a sentence.
function maintenanceBody(
  payload: NotificationTextPayload,
  language: NotificationLanguage,
  words: {
    soon: string;
    due: string;
    overdue: string;
    more: (count: number) => string;
    named: (bike: string) => string;
    fallback: string;
  },
): string {
  // What just moved, named and sized: past 100 the band moves every ten percent while the
  // headline and the counts stay the same, so the percentage here is the only part of the
  // notification that says anything new.
  //
  // Only the worst is named. The label is long enough that a second one is cut mid-word in
  // a collapsed push, and the worst is the one being acted on first anyway.
  const [worst, ...rest] = payload.crossed ?? [];
  if (worst !== undefined) {
    const job = crossedLabel(worst, language);
    const jobs = rest.length === 0 ? job : `${job} ${words.more(rest.length)}`;
    return payload.bikeName ? `${payload.bikeName} · ${jobs}` : jobs;
  }

  const counts: string[] = [];
  if (payload.soonCount) counts.push(`${payload.soonCount} ${words.soon}`);
  if (payload.dueCount) counts.push(`${payload.dueCount} ${words.due}`);
  if (payload.overdueCount) counts.push(`${payload.overdueCount} ${words.overdue}`);

  if (counts.length === 0) return payload.bikeName ? words.named(payload.bikeName) : words.fallback;
  return payload.bikeName ? `${payload.bikeName} · ${counts.join(', ')}` : counts.join(', ');
}

// "Canyon Strive · Chain – Chain replacement 92 % +1 more": only the worst is named, as in a wear reminder.
function plannedBody(
  payload: NotificationTextPayload,
  language: NotificationLanguage,
  more: (count: number) => string,
): string {
  const [worst, ...rest] = payload.planned ?? [];
  if (worst === undefined) return payload.bikeName ?? '';

  const job = crossedLabel(worst, language);
  const jobs = rest.length === 0 ? job : `${job} ${more(rest.length)}`;
  return payload.bikeName ? `${payload.bikeName} · ${jobs}` : jobs;
}

// No Strava title (policy §6.2): the figures lead and the ask closes the line.
function unassignedBody(payload: NotificationTextPayload, unit: string, ask: string): string {
  const parts: string[] = [];
  if (payload.km !== undefined) parts.push(`${payload.km} ${unit}`);
  const climb = climbed(payload);
  if (climb !== null) parts.push(climb);
  parts.push(ask);
  return parts.join(' · ');
}

// One crossed Tracked Action, written the way the app's cards write it: the part, the job,
// the percentage. A catalogue key is translated; a name the owner typed is shown as typed.
function crossedLabel(action: CrossedAction, language: NotificationLanguage): string {
  const part = catalogueName(action.componentKey, action.componentName, language);
  const job = catalogueName(action.actionKey, action.actionName, language);
  return `${part} – ${job} ${action.percentage} %`;
}

// What the app calls a catalogue entry in this language, from the copy of its locale files
// the server keeps (catalogue-names.generated.ts). Falls back to the raw name.
function catalogueName(key: string | null, fallback: string, language: NotificationLanguage): string {
  if (key === null) return fallback;
  const names: Record<string, string> = CATALOGUE_NAMES[language];
  return names[key] ?? fallback;
}

// The headline per band. A notification sent while nothing is yet due reads as a heads-up,
// not a demand; one with anything past due reads as the demand it is.
const MAINTENANCE_TITLES: Record<'cs' | 'en', Record<NonNullable<NotificationTextPayload['level']>, string>> = {
  cs: { warning: 'Blíží se servis', critical: 'Čas na servis', overdue: 'Servis po termínu' },
  en: { warning: 'Service coming up', critical: 'Service due', overdue: 'Service overdue' },
};

// Builds the stored title and body for a notification in the user's language.
export function buildNotificationText(
  type: NotificationType,
  language: string | null,
  payload: NotificationTextPayload = {},
): { title: string; body: string } {
  const text = TEXTS[type][resolveLanguage(language)];
  return { title: text.title(payload), body: text.body(payload) };
}
