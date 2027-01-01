import { describe, expect, it } from 'vitest';
import {
  capResponse,
  handleUssdTurn,
  initialUssdState,
  resolveCourseCode,
  supportedLanguages,
  USSD_MAX_RESPONSE_CHARS,
  type UssdEffect,
  type UssdMenuData,
  type UssdSessionState,
  type UssdTurn
} from './menu-engine.js';

const DATA: UssdMenuData = {
  prices: [
    { crop: 'Maize', market: 'Dawanau', state: 'Kano', priceNgn: 45000, observedAt: '2025-06-01T09:00:00.000Z' },
    { crop: 'Rice', market: 'Mile 12', state: 'Lagos', priceNgn: 78000, observedAt: '2025-06-02T09:00:00.000Z' },
    { crop: 'Sorghum', market: 'Bodija', state: 'Oyo', priceNgn: 38500, observedAt: '2025-06-03T09:00:00.000Z' }
  ],
  opportunities: [
    { id: 'opp-1', title: 'BOI Youth Agri Grant', type: 'grant', deadline: '2025-07-01' },
    { id: 'opp-2', title: 'NIRSAL Input Credit', type: 'loan', deadline: '2025-08-01' },
    { id: 'opp-3', title: 'Extension Officer Role', type: 'job', deadline: '2025-09-01' },
    { id: 'opp-4', title: 'Hidden Fourth', type: 'grant', deadline: '2025-10-01' }
  ],
  courses: [
    { id: 'course-agronomy101', title: 'Agronomy Basics' },
    { id: 'course-poultry201', title: 'Poultry Management' }
  ]
};

const EMPTY: UssdMenuData = { prices: [], opportunities: [], courses: [] };

/** Runs a sequence of inputs through the engine, returning every turn. */
function run(inputs: string[], data: UssdMenuData = DATA): UssdTurn[] {
  const turns: UssdTurn[] = [];
  let state: UssdSessionState = initialUssdState();
  for (const input of inputs) {
    const turn = handleUssdTurn(state, input, data);
    turns.push(turn);
    state = turn.state;
  }
  return turns;
}

describe('USSD menu engine', () => {
  it('opens with the main menu on empty input', () => {
    const [turn] = run(['']);
    expect(turn.end).toBe(false);
    expect(turn.response).toContain('CON ');
    expect(turn.response).toContain('1 Register');
    expect(turn.response).toContain('2 Market prices');
    expect(turn.response).toContain('3 Opportunities');
    expect(turn.response).toContain('4 Course enrolment');
    expect(turn.response).toContain('0 Language');
  });

  it('keeps every response within the 182-char turnaround limit', () => {
    const longData: UssdMenuData = {
      ...DATA,
      opportunities: [
        { id: 'o1', title: 'X'.repeat(120), type: 'grant', deadline: '2025-07-01' },
        { id: 'o2', title: 'Y'.repeat(120), type: 'loan', deadline: '2025-08-01' },
        { id: 'o3', title: 'Z'.repeat(120), type: 'job', deadline: '2025-09-01' }
      ]
    };
    for (const turn of run(['', '1', '2', '3', '4', '0'], longData)) {
      // The 182-char turnaround budget includes the CON/END prefix.
      expect(turn.response.length).toBeLessThanOrEqual(USSD_MAX_RESPONSE_CHARS);
    }
  });

  it('rejects invalid main-menu input and re-shows the menu', () => {
    const [, turn] = run(['', '9']);
    expect(turn.end).toBe(false);
    expect(turn.response).toContain('Invalid choice.');
    expect(turn.response).toContain('1 Register');
  });

  describe('registration flow (main → 1)', () => {
    it('collects name, state and role, then emits a register effect', () => {
      const turns = run(['', '1', 'Amina Bello', 'Kano', '1']);
      expect(turns[1].response).toContain('Enter your full name');
      expect(turns[2].response).toContain('Enter your state');
      expect(turns[3].response).toContain('Select role');
      const final = turns[4];
      expect(final.end).toBe(true);
      expect(final.response).toContain('END Registration complete');
      expect(final.effect).toEqual({
        type: 'register',
        fullName: 'Amina Bello',
        state: 'Kano',
        role: 'farmer'
      } satisfies UssdEffect);
      expect(final.state.menu).toBe('main');
    });

    it('maps each numbered role deterministically', () => {
      const roles = ['farmer', 'student', 'buyer', 'supplier'];
      roles.forEach((expected, i) => {
        const turns = run(['', '1', 'Amina Bello', 'Kano', String(i + 1)]);
        expect(turns[4].effect).toMatchObject({ role: expected });
      });
    });

    it('rejects an invalid name and stays on the name step', () => {
      const turns = run(['', '1', '123']);
      expect(turns[2].response).toContain('Invalid name');
      expect(turns[2].state.menu).toBe('register_name');
    });

    it('rejects an invalid state and stays on the state step', () => {
      const turns = run(['', '1', 'Amina Bello', '!!']);
      expect(turns[3].response).toContain('Invalid state');
      expect(turns[3].state.menu).toBe('register_state');
    });

    it('rejects an out-of-range role and stays on the role step', () => {
      const turns = run(['', '1', 'Amina Bello', 'Kano', '9']);
      expect(turns[4].response).toContain('Invalid role');
      expect(turns[4].state.menu).toBe('register_role');
      expect(turns[4].effect).toBeUndefined();
    });
  });

  describe('price check flow (main → 2)', () => {
    it('lists crops and returns the latest price for the selection', () => {
      const turns = run(['', '2', '1']);
      expect(turns[1].response).toContain('Select crop:');
      expect(turns[1].response).toContain('1 Maize');
      expect(turns[1].response).toContain('2 Rice');
      const final = turns[2];
      expect(final.end).toBe(true);
      expect(final.response).toContain('Maize: NGN 45,000');
      expect(final.response).toContain('Dawanau (Kano)');
      expect(final.response).toContain('2025-06-01');
    });

    it('rejects an out-of-range crop selection and re-lists', () => {
      const turns = run(['', '2', '9']);
      expect(turns[2].end).toBe(false);
      expect(turns[2].response).toContain('Invalid crop');
      expect(turns[2].response).toContain('1 Maize');
    });

    it('ends cleanly when no prices are available', () => {
      const turns = run(['', '2'], EMPTY);
      expect(turns[1].end).toBe(true);
      expect(turns[1].response).toContain('No market prices');
    });
  });

  describe('opportunities flow (main → 3)', () => {
    it('shows only the first three open opportunities, numbered', () => {
      const turns = run(['', '3']);
      const final = turns[1];
      expect(final.end).toBe(true);
      expect(final.response).toContain('1 BOI Youth Agri Grant');
      expect(final.response).toContain('2 NIRSAL Input Credit');
      expect(final.response).toContain('3 Extension Officer Role');
      expect(final.response).not.toContain('Hidden Fourth');
    });

    it('ends cleanly when nothing is open', () => {
      const turns = run(['', '3'], EMPTY);
      expect(turns[1].response).toContain('No open opportunities');
    });
  });

  describe('course enrolment flow (main → 4)', () => {
    it('confirms enrolment after a valid course code', () => {
      const turns = run(['', '4', 'agronomy101', '1']);
      expect(turns[1].response).toContain('Enter the course code');
      expect(turns[2].response).toContain('Agronomy Basics');
      expect(turns[2].response).toContain('1 Yes');
      const final = turns[3];
      expect(final.end).toBe(true);
      expect(final.response).toContain('Enrolment confirmed');
      expect(final.effect).toEqual({
        type: 'enrol',
        courseId: 'course-agronomy101',
        courseTitle: 'Agronomy Basics'
      } satisfies UssdEffect);
    });

    it('cancels enrolment on No', () => {
      const turns = run(['', '4', 'poultry201', '2']);
      expect(turns[3].end).toBe(true);
      expect(turns[3].response).toContain('Enrolment cancelled');
      expect(turns[3].effect).toBeUndefined();
    });

    it('re-prompts on an unknown course code', () => {
      const turns = run(['', '4', 'nosuchcourse']);
      expect(turns[2].response).toContain('Course not found');
      expect(turns[2].state.menu).toBe('course_code');
    });

    it('re-prompts on an invalid confirmation answer', () => {
      const turns = run(['', '4', 'agronomy101', '7']);
      expect(turns[3].response).toContain('Reply 1 for Yes or 2 for No');
      expect(turns[3].state.menu).toBe('course_confirm');
    });

    it('ends cleanly when the catalogue is empty', () => {
      const turns = run(['', '4'], EMPTY);
      expect(turns[1].response).toContain('No courses are open');
    });
  });

  describe('language menu (main → 0, wave AG6)', () => {
    it('offers all five languages and confirms the English selection', () => {
      const turns = run(['', '0', '1']);
      expect(turns[1].response).toContain('Language:');
      expect(turns[1].response).toContain('5 Naijá');
      expect(turns[2].end).toBe(true);
      expect(turns[2].response).toContain('Language set to English');
      expect(supportedLanguages()).toEqual(['en', 'ha', 'yo', 'ig', 'pcm']);
    });

    it('switches the session to Hausa and answers in Hausa afterwards', () => {
      const turns = run(['', '0', '2', '']);
      expect(turns[2].end).toBe(true);
      expect(turns[2].response).toContain('An saita harshe zuwa Hausa');
      expect(turns[2].state.language).toBe('ha');
      expect(turns[3].response).toContain('Barka da zuwa AgricPlatform');
      expect(turns[3].response).toContain('7 Kuɗi na');
    });

    it('switches the session to Pidgin and answers in Pidgin afterwards', () => {
      const turns = run(['', '0', '5', '']);
      expect(turns[2].response).toContain('Language don set to Naijá');
      expect(turns[2].state.language).toBe('pcm');
      expect(turns[3].response).toContain('7 My money');
    });
  });

  describe('navigation helpers', () => {
    it('returns to the main menu from any sub-menu on 0', () => {
      const turns = run(['', '1', 'Amina Bello', '0']);
      expect(turns[3].response).toContain('1 Register');
      expect(turns[3].state.menu).toBe('main');
      expect(turns[3].state.draft).toEqual({});
    });

    it('resets to the main menu on empty input mid-flow (provider redial)', () => {
      const turns = run(['', '1', '']);
      expect(turns[2].state.menu).toBe('main');
    });
  });

  describe('pure helpers', () => {
    it('capResponse truncates on a word boundary under the limit', () => {
      const body = 'word '.repeat(60).trim();
      const capped = capResponse(body);
      expect(capped.length).toBeLessThanOrEqual(USSD_MAX_RESPONSE_CHARS - 1);
      expect(body.startsWith(capped)).toBe(true);
    });

    it('resolveCourseCode matches id, id suffix and 1-based index', () => {
      expect(resolveCourseCode('course-agronomy101', DATA.courses)?.id).toBe('course-agronomy101');
      expect(resolveCourseCode('AGRONOMY101', DATA.courses)?.id).toBe('course-agronomy101');
      expect(resolveCourseCode('2', DATA.courses)?.id).toBe('course-poultry201');
      expect(resolveCourseCode('99', DATA.courses)).toBeUndefined();
      expect(resolveCourseCode('', DATA.courses)).toBeUndefined();
    });
  });
});

describe('USSD planting-window pulse node (Stage 27, innovation 4)', () => {
  const PULSE_DATA: UssdMenuData = {
    ...DATA,
    plantingPulse: {
      available: true,
      text: 'AgricPlatform: Plant maize on plot North field between 2 Jun and 16 Jun. Rain onset expected 2 Jun (23mm over 3 days).'
    }
  };

  it('main menu advertises option 5', () => {
    const [turn] = run([''], PULSE_DATA);
    expect(turn.response).toContain('5 Planting window');
  });

  it('renders the pre-rendered advisory and ends the session', () => {
    const [, turn] = run(['', '5'], PULSE_DATA);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Plant maize on plot North field');
    expect(turn.response.length).toBeLessThanOrEqual(4 + USSD_MAX_RESPONSE_CHARS);
  });

  it('answers honestly when the advisory is unavailable (never fabricates)', () => {
    const [, turn] = run(['', '5'], {
      ...DATA,
      plantingPulse: { available: false, reason: 'weather driver is stub/unconfigured' }
    });
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('unavailable');
  });

  it('points unsubscribed farmers at subscription instead of a window', () => {
    const [, turn] = run(['', '5'], {
      ...DATA,
      plantingPulse: { available: false, reason: 'no_active_subscription' }
    });
    expect(turn.response).toContain('No planting advisory subscription');
  });

  it('answers unavailable when the pulse feature supplies no data (flag off)', () => {
    const [, turn] = run(['', '5'], DATA);
    expect(turn.response).toContain('unavailable');
  });
});


describe('USSD price-wire node (Stage 27, innovation 11)', () => {
  const WIRE_DATA: UssdMenuData = {
    ...DATA,
    priceWire: {
      commodities: ['maize', 'rice'],
      markets: {
        maize: ['Dawanau', 'Mile 12'],
        rice: ['Bodija']
      },
      quotes: {
        'maize¦Dawanau': { available: true, text: 'maize: ₦425/kg at Dawanau (12 Jun 2026)' },
        'maize¦Mile 12': { available: true, text: 'maize: ₦470/kg at Mile 12 (12 Jun 2026)' },
        'rice¦Bodija': { available: false }
      }
    }
  };

  it('main menu advertises option 6', () => {
    const [turn] = run([''], WIRE_DATA);
    expect(turn.response).toContain('6 Price check');
  });

  it('traverses commodity → market and renders the naira/kg quote', () => {
    const [, pickCrop, pickMarket] = run(['', '6', '1', '2'], WIRE_DATA);
    expect(pickCrop.response).toContain('Price check');
    expect(pickCrop.response).toContain('1 maize');
    expect(pickMarket.response).toContain('Select market:');
    const [, , , quote] = run(['', '6', '1', '2'], WIRE_DATA);
    expect(quote.end).toBe(true);
    expect(quote.response).toContain('₦470/kg at Mile 12');
    expect(quote.response.length).toBeLessThanOrEqual(4 + USSD_MAX_RESPONSE_CHARS);
  });

  it('answers "price unavailable" honestly when the quote is stale/stub (never fabricates)', () => {
    const [, , , turn] = run(['', '6', '2', '1'], WIRE_DATA);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Price unavailable');
  });

  it('answers unavailable when the wire feature supplies no data (flag off)', () => {
    const [, turn] = run(['', '6'], DATA);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Price unavailable');
  });

  it('re-prompts on an invalid commodity pick', () => {
    const [, , turn] = run(['', '6', '9'], WIRE_DATA);
    expect(turn.end).toBe(false);
    expect(turn.response).toContain('Invalid crop');
  });

  it('navigates back to the main menu on 0 from the commodity pick', () => {
    const [, , turn] = run(['', '6', '0'], WIRE_DATA);
    expect(turn.state.menu).toBe('main');
    expect(turn.response).toContain('1 Register');
  });
});

describe('My money menu (wave AG6)', () => {
  const MONEY_BASE: NonNullable<UssdMenuData['money']> = {
    available: true,
    registered: true,
    pinConfigured: false,
    pinLocked: false
  };

  function withMoney(money: Partial<NonNullable<UssdMenuData['money']>>): UssdMenuData {
    return { ...DATA, money: { ...MONEY_BASE, ...money } };
  }

  it('answers "unavailable" honestly when the money feature is unwired/flag off', () => {
    const [, turn] = run(['', '7'], DATA);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Money info unavailable');
  });

  it('tells an unregistered phone to register first', () => {
    const [, turn] = run(['', '7'], withMoney({ registered: false }));
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Register first');
  });

  it('starts the PIN set flow for a registered user without a PIN', () => {
    const [, turn] = run(['', '7'], withMoney({}));
    expect(turn.end).toBe(false);
    expect(turn.state.menu).toBe('money_gate');
    expect(turn.response).toContain('Set your 4-digit PIN');
  });

  it('rejects a malformed new PIN and re-prompts', () => {
    const [, , turn] = run(['', '7', '12ab'], withMoney({}));
    expect(turn.state.menu).toBe('money_gate');
    expect(turn.response).toContain('Wrong PIN');
  });

  it('carries a valid new PIN one hop to the confirm step (raw draft in state)', () => {
    const [, , turn] = run(['', '7', '1234'], withMoney({}));
    expect(turn.state.menu).toBe('money_gate_confirm');
    expect(turn.state.moneyPinDraft).toBe('1234');
    expect(turn.response).toContain('Enter the PIN again');
  });

  it('emits money_set_pin when the service confirms the match', () => {
    const data = withMoney({ confirmMatches: true });
    const [open, gate, setTurn] = run(['', '7', '1234'], data);
    void open;
    void gate;
    // The SERVICE sanitises the raw draft into a hash before persisting;
    // the engine test mirrors that hand-off explicitly.
    const confirmState: UssdSessionState = {
      ...setTurn.state,
      moneyPinDraft: undefined,
      moneyPinDraftHash: 'hash-of-1234'
    };
    const confirm = handleUssdTurn(confirmState, '1234', data);
    expect(confirm.end).toBe(true);
    expect(confirm.effect).toEqual({ type: 'money_set_pin' });
    expect(confirm.state.moneyPinDraftHash).toBe('hash-of-1234');
    expect(confirm.response).toContain('PIN saved');
  });

  it('restarts the set flow when the confirmation does not match', () => {
    const data = withMoney({ confirmMatches: false });
    const [, , setTurn] = run(['', '7', '1234'], data);
    const confirm = handleUssdTurn(
      { ...setTurn.state, moneyPinDraft: undefined, moneyPinDraftHash: 'hash-of-1234' },
      '9999',
      data
    );
    expect(confirm.end).toBe(false);
    expect(confirm.state.menu).toBe('money_gate');
    expect(confirm.state.moneyPinDraftHash).toBeUndefined();
    expect(confirm.response).toContain('PINs do not match');
  });

  it('unlocks the money menu on a service-verified PIN', () => {
    const [, , turn] = run(['', '7', '1234'], withMoney({ pinConfigured: true, pinMatches: true }));
    expect(turn.state.menu).toBe('money_menu');
    expect(turn.response).toContain('1 Wallet');
    expect(turn.response).toContain('4 Loans');
  });

  it('re-prompts on a wrong PIN (match computed service-side)', () => {
    const [, , turn] = run(['', '7', '0000'], withMoney({ pinConfigured: true, pinMatches: false }));
    expect(turn.state.menu).toBe('money_gate');
    expect(turn.response).toContain('Wrong PIN');
  });

  it('ends honestly when the PIN is locked', () => {
    const [, turn] = run(['', '7'], withMoney({ pinConfigured: true, pinLocked: true }));
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('PIN locked');
  });

  it('renders the wallet balance after unlock', () => {
    const data = withMoney({ pinConfigured: true, pinMatches: true, walletBalanceKobo: 150_000 });
    const [, , , turn] = run(['', '7', '1234', '1'], data);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Wallet: NGN 1,500');
  });

  it('answers "no wallet yet" honestly when the account is absent', () => {
    const data = withMoney({ pinConfigured: true, pinMatches: true });
    const [, , , turn] = run(['', '7', '1234', '1'], data);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('No wallet yet');
  });

  it('renders redeemable voucher count and remaining value', () => {
    const data = withMoney({
      pinConfigured: true,
      pinMatches: true,
      voucherCount: 2,
      voucherRemainingKobo: 750_000
    });
    const [, , , turn] = run(['', '7', '1234', '2'], data);
    expect(turn.response).toContain('Vouchers: 2 ready, NGN 7,500 left');
  });

  it('renders the savings balance', () => {
    const data = withMoney({ pinConfigured: true, pinMatches: true, savingsBalanceKobo: 25_000 });
    const [, , , turn] = run(['', '7', '1234', '3'], data);
    expect(turn.response).toContain('Savings: NGN 250');
  });

  it('renders the active loan count', () => {
    const data = withMoney({ pinConfigured: true, pinMatches: true, activeLoans: 3 });
    const [, , , turn] = run(['', '7', '1234', '4'], data);
    expect(turn.response).toContain('Loans: 3 active');
  });

  it('answers "unavailable" rather than fabricating when a balance source errored', () => {
    const data = withMoney({ pinConfigured: true, pinMatches: true, balancesError: true });
    const [, , , turn] = run(['', '7', '1234', '1'], data);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Money info unavailable');
  });

  it('serves the money menu in Hausa after a language switch', () => {
    const data = withMoney({ pinConfigured: true, pinMatches: true });
    const turns = run(['', '0', '2', '7', '1234'], data);
    expect(turns[3].response).toContain('PIN ɗin lamba 4');
    expect(turns[4].response).toContain('Kuɗi na:');
  });
});

describe('Harvest window readout (wave AG6 I5)', () => {
  const HARVEST_ITEMS: NonNullable<UssdMenuData['harvest']> = {
    available: true,
    items: [
      { crop: 'Maize', readiness: 'ready', daysToWindowStart: 0, earliest: '2027-06-01', latest: '2027-06-16' },
      { crop: 'Sorghum', readiness: 'growing', daysToWindowStart: 42, earliest: '2027-07-27', latest: '2027-08-09' },
      { crop: 'Millet', readiness: 'overdue_risk', daysToWindowStart: -20, earliest: '2027-05-01', latest: '2027-05-14' }
    ]
  };

  function withHarvest(harvest: UssdMenuData['harvest']): UssdMenuData {
    return { ...DATA, harvest };
  }

  it('offers option 8 on the main menu', () => {
    const [turn] = run([''], DATA);
    expect(turn.response).toContain('8 Harvest window');
  });

  it('answers "unavailable" honestly when the harvest feature is unwired', () => {
    const [, turn] = run(['', '8'], DATA);
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Harvest window unavailable now.');
  });

  it('answers honestly when the farmer has no active plantings', () => {
    const [, turn] = run(['', '8'], withHarvest({ available: true, empty: true }));
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('No active plantings yet.');
  });

  it('renders ready, countdown and overdue lines and stays within the char limit', () => {
    const [, turn] = run(['', '8'], withHarvest(HARVEST_ITEMS));
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Harvest window');
    expect(turn.response).toContain('Maize: ready now');
    expect(turn.response).toContain('Sorghum: ready in 42 days');
    expect(turn.response).toContain('Millet: overdue - harvest now');
    expect(turn.response.length).toBeLessThanOrEqual(USSD_MAX_RESPONSE_CHARS);
  });

  it('serves the readout in Hausa after a language switch', () => {
    const turns = run(['', '0', '2', '8'], withHarvest(HARVEST_ITEMS));
    const turn = turns[3];
    expect(turn.end).toBe(true);
    expect(turn.response).toContain('Lokacin girbi');
    expect(turn.response).toContain('Maize: a girbe yanzu');
    expect(turn.response).toContain('Sorghum: kwanaki 42 zuwa girbi');
  });
});
