import { buildNotificationText } from './notification-texts';

// A heads-up names the jobs coming up, in the app's own words for each language; a
// notification with something due sizes the job in counts instead.
describe('maintenance_due text', () => {
  const chain = {
    componentKey: 'component.chain',
    componentName: 'Chain',
    actionKey: 'action.chainReplacement',
    actionName: 'Chain replacement',
    percentage: 72,
  };

  it('names what is coming up, translated', () => {
    const text = buildNotificationText('maintenance_due', 'cs', {
      bikeName: 'Canyon Strive',
      level: 'warning',
      soonCount: 1,
      crossed: [chain],
    });

    expect(text.title).toBe('Blíží se servis');
    expect(text.body).toBe('Canyon Strive · Řetěz – Výměna řetězu 72 %');
  });

  it('names a part the owner typed as typed', () => {
    const text = buildNotificationText('maintenance_due', 'en', {
      bikeName: 'Canyon Strive',
      level: 'warning',
      soonCount: 1,
      crossed: [
        {
          componentKey: null,
          componentName: 'Mudguard',
          actionKey: 'action.chainReplacement',
          actionName: 'x',
          percentage: 70,
        },
      ],
    });

    expect(text.title).toBe('Service coming up');
    expect(text.body).toBe('Canyon Strive · Mudguard – Chain replacement 70 %');
  });

  // One label is long enough that a second is cut mid-word in a collapsed push, and the
  // worst is the one being acted on first anyway.
  it('names the worst and counts the rest', () => {
    const text = buildNotificationText('maintenance_due', 'en', {
      bikeName: 'Canyon Strive',
      level: 'warning',
      soonCount: 3,
      crossed: [
        chain,
        { componentKey: null, componentName: 'Mudguard', actionKey: null, actionName: 'Wash', percentage: 71 },
        { componentKey: null, componentName: 'Saddle', actionKey: null, actionName: 'Check', percentage: 70 },
      ],
    });

    expect(text.body).toBe('Canyon Strive · Chain – Chain replacement 72 % +2 more');
  });

  // Past due the headline and the counts stop moving, so the percentage is the only part
  // of the push that says anything new - which is the whole reason it is named there.
  it('names the job and its percentage once it is past due', () => {
    const text = buildNotificationText('maintenance_due', 'en', {
      bikeName: 'Canyon Strive',
      level: 'overdue',
      overdueCount: 1,
      crossed: [{ ...chain, percentage: 120 }],
    });

    expect(text.title).toBe('Service overdue');
    expect(text.body).toBe('Canyon Strive · Chain – Chain replacement 120 %');
  });

  // Czech counts the tail differently past four, which is the one place the word changes.
  it('counts the rest in Czech', () => {
    const many = Array.from({ length: 6 }, (_, index) => ({ ...chain, percentage: 80 - index }));
    const text = buildNotificationText('maintenance_due', 'cs', { bikeName: 'Canyon Strive', crossed: many });

    expect(text.body).toBe('Canyon Strive · Řetěz – Výměna řetězu 80 % +5 dalších');
  });

  // Every notification the app sends now names what moved, so the counts are what a
  // payload stored before that renders as.
  it('falls back to the counts for a payload that names nothing', () => {
    const text = buildNotificationText('maintenance_due', 'en', {
      bikeName: 'Canyon Strive',
      level: 'overdue',
      soonCount: 1,
      dueCount: 0,
      overdueCount: 1,
    });

    expect(text.title).toBe('Service overdue');
    expect(text.body).toBe('Canyon Strive · 1 soon, 1 overdue');
  });
});

// A new follower is named as the app names people: name and @handle when both are known,
// whichever one is when not - a follower who never made a profile has no handle.
describe('new_follower text', () => {
  it('names the follower with name and handle, in Czech', () => {
    const text = buildNotificationText('new_follower', 'cs', { personName: 'Jarda Novák', handle: 'jaffa' });

    expect(text.title).toBe('Nový sledující');
    expect(text.body).toBe('Jarda Novák (@jaffa) teď sleduje tvoji garáž.');
  });

  it('names the follower with name and handle, in English', () => {
    const text = buildNotificationText('new_follower', 'en', { personName: 'Jarda Novák', handle: 'jaffa' });

    expect(text.title).toBe('New follower');
    expect(text.body).toBe('Jarda Novák (@jaffa) now follows your garage.');
  });

  it('falls back to @handle when the follower has no name', () => {
    expect(buildNotificationText('new_follower', 'cs', { handle: 'jaffa' }).body).toBe('@jaffa teď sleduje tvoji garáž.');
    expect(buildNotificationText('new_follower', 'en', { handle: 'jaffa' }).body).toBe('@jaffa now follows your garage.');
  });

  it('drops the parenthesis when the follower has no handle', () => {
    expect(buildNotificationText('new_follower', 'cs', { personName: 'Jarda Novák' }).body).toBe(
      'Jarda Novák teď sleduje tvoji garáž.',
    );
    expect(buildNotificationText('new_follower', 'en', { personName: 'Jarda Novák' }).body).toBe(
      'Jarda Novák now follows your garage.',
    );
  });

  it('still reads as a sentence with neither', () => {
    expect(buildNotificationText('new_follower', 'cs', {}).body).toBe('Někdo teď sleduje tvoji garáž.');
    expect(buildNotificationText('new_follower', 'en', {}).body).toBe('Someone now follows your garage.');
  });
});

// A Follow Request names the asker the same way; without a handle the parenthesis goes and
// the sentence still reads whole.
describe('follow_request text', () => {
  it('names the asker with name and handle, in Czech', () => {
    const text = buildNotificationText('follow_request', 'cs', { personName: 'Jarda Novák', handle: 'jaffa' });

    expect(text.title).toBe('Nová žádost o sledování');
    expect(text.body).toBe('Jarda Novák (@jaffa) chce sledovat tvoji garáž.');
  });

  it('names the asker with name and handle, in English', () => {
    const text = buildNotificationText('follow_request', 'en', { personName: 'Jarda Novák', handle: 'jaffa' });

    expect(text.title).toBe('New follow request');
    expect(text.body).toBe('Jarda Novák (@jaffa) wants to follow your garage.');
  });

  it('drops the parenthesis when the asker has no handle', () => {
    expect(buildNotificationText('follow_request', 'cs', { personName: 'Jarda Novák' }).body).toBe(
      'Jarda Novák chce sledovat tvoji garáž.',
    );
    expect(buildNotificationText('follow_request', 'en', { personName: 'Jarda Novák' }).body).toBe(
      'Jarda Novák wants to follow your garage.',
    );
  });

  it('falls back to @handle when the asker has no name', () => {
    expect(buildNotificationText('follow_request', 'cs', { handle: 'jaffa' }).body).toBe(
      '@jaffa chce sledovat tvoji garáž.',
    );
    expect(buildNotificationText('follow_request', 'en', { handle: 'jaffa' }).body).toBe(
      '@jaffa wants to follow your garage.',
    );
  });

  it('still reads as a sentence with neither', () => {
    expect(buildNotificationText('follow_request', 'cs', {}).body).toBe('Někdo chce sledovat tvoji garáž.');
    expect(buildNotificationText('follow_request', 'en', {}).body).toBe('Someone wants to follow your garage.');
  });
});

// An accepted request names the garage that opened by its address first - the address is
// what the requester will open - with the owner's name beside it when the account has one.
describe('follow_accepted text', () => {
  it('names the garage by handle and owner, in Czech', () => {
    const text = buildNotificationText('follow_accepted', 'cs', { handle: 'jaffa', personName: 'Jarda Novák' });

    expect(text.title).toBe('Žádost přijata');
    expect(text.body).toBe('Garáž @jaffa (Jarda Novák) je pro tebe otevřená.');
  });

  it('names the garage by handle and owner, in English', () => {
    const text = buildNotificationText('follow_accepted', 'en', { handle: 'jaffa', personName: 'Jarda Novák' });

    expect(text.title).toBe('Request accepted');
    expect(text.body).toBe('The garage of @jaffa (Jarda Novák) is open to you.');
  });

  it('drops the parenthesis when the owner has no name', () => {
    expect(buildNotificationText('follow_accepted', 'cs', { handle: 'jaffa' }).body).toBe(
      'Garáž @jaffa je pro tebe otevřená.',
    );
    expect(buildNotificationText('follow_accepted', 'en', { handle: 'jaffa' }).body).toBe(
      'The garage of @jaffa is open to you.',
    );
  });

  it('still reads as a sentence with neither', () => {
    expect(buildNotificationText('follow_accepted', 'cs', {}).body).toBe('Garáž je pro tebe otevřená.');
    expect(buildNotificationText('follow_accepted', 'en', {}).body).toBe('The garage is open to you.');
  });
});

// A plan reminder names the most worn job booked for today and counts the rest.
describe('service_planned text', () => {
  const chain = {
    componentKey: 'component.chain',
    componentName: 'Chain',
    actionKey: 'action.chainReplacement',
    actionName: 'Chain replacement',
    percentage: 92,
  };

  it('names the planned job, translated', () => {
    const text = buildNotificationText('service_planned', 'cs', { bikeName: 'Canyon Strive', planned: [chain] });

    expect(text.title).toBe('Dnes máš naplánovaný servis');
    expect(text.body).toBe('Canyon Strive · Řetěz – Výměna řetězu 92 %');
  });

  it('names the worst and counts the rest', () => {
    const text = buildNotificationText('service_planned', 'en', {
      bikeName: 'Canyon Strive',
      planned: [
        chain,
        { componentKey: null, componentName: 'Mudguard', actionKey: null, actionName: 'Wash', percentage: 40 },
      ],
    });

    expect(text.title).toBe('Service planned for today');
    expect(text.body).toBe('Canyon Strive · Chain – Chain replacement 92 % +1 more');
  });
});

// Billing (#414): dates read in Prague, counts in the language's plural.
describe('billing texts', () => {
  const endsAt = '2026-12-03T10:00:00.000Z';

  it('warns a Key ends, with its date', () => {
    expect(buildNotificationText('pro_key_ending', 'cs', { endsAt }).body).toBe(
      'Pro z klíče končí 3. 12. Pak se další kola zamknou.',
    );
    expect(buildNotificationText('pro_key_ending', 'en', { endsAt }).body).toBe(
      'Pro from your key ends on 3 Dec. Then your other bikes lock.',
    );
  });

  it('reads the date in Prague, not UTC', () => {
    expect(buildNotificationText('pro_key_ending', 'cs', { endsAt: '2026-12-02T23:30:00.000Z' }).body).toContain(
      '3. 12.',
    );
  });

  it('says how long Pro runs after a failed payment', () => {
    expect(buildNotificationText('pro_payment_failed', 'cs', { endsAt }).body).toBe(
      'Aktualizuj kartu. Pro poběží do 3. 12.',
    );
  });

  it('counts the locked bikes in Czech plurals', () => {
    const body = (bikeCount: number): string => buildNotificationText('pro_bikes_locked', 'cs', { bikeCount }).body;
    expect(body(1)).toBe('1 kolo je zamčené. Nic se nesmazalo.');
    expect(body(3)).toBe('3 kola jsou zamčená. Nic se nesmazalo.');
    expect(body(5)).toBe('5 kol je zamčeno. Nic se nesmazalo.');
    expect(buildNotificationText('pro_bikes_locked', 'en', { bikeCount: 1 }).body).toBe(
      '1 bike is locked. Nothing was deleted.',
    );
  });

  it('counts the rides an unlock assigned, and reads without any', () => {
    const body = (rideCount: number): string => buildNotificationText('pro_bikes_unlocked', 'cs', { rideCount }).body;
    expect(body(0)).toBe('Kola zase jedou s tebou.');
    expect(body(1)).toBe('Kola zase jedou s tebou. Přiřazena 1 čekající jízda.');
    expect(body(4)).toBe('Kola zase jedou s tebou. Přiřazeny 4 čekající jízdy.');
    expect(body(7)).toBe('Kola zase jedou s tebou. Přiřazeno 7 čekajících jízd.');
    expect(buildNotificationText('pro_bikes_unlocked', 'en', { rideCount: 2 }).body).toBe(
      'Your bikes are back. 2 waiting rides were assigned.',
    );
  });
});
