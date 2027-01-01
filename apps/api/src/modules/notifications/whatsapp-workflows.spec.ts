import { describe, expect, it } from 'vitest';
import { routeWaMessage, WA_MENU, type WaFlow } from './whatsapp-workflows.js';

function run(messages: string[]) {
  let flow: WaFlow | undefined;
  return messages.map((message) => {
    const turn = routeWaMessage(flow, message);
    flow = turn.flow;
    return turn;
  });
}

describe('WhatsApp workflow router', () => {
  it('shows the menu for an unstructured first message', () => {
    const [turn] = run(['hello there']);
    expect(turn.reply).toBe(WA_MENU);
    expect(turn.flow).toBeUndefined();
  });

  it('resets to the menu on MENU even mid-flow', () => {
    const turns = run(['1', 'menu']);
    expect(turns[1].reply).toBe(WA_MENU);
    expect(turns[1].flow).toBeUndefined();
  });

  it('cancels an in-progress flow on CANCEL', () => {
    const turns = run(['1', 'cancel']);
    expect(turns[1].reply).toContain('Cancelled');
    expect(turns[1].flow).toBeUndefined();
  });

  describe('marketplace listing flow', () => {
    it('collects crop, quantity, price and LGA, then emits create_listing on YES', () => {
      const turns = run(['1', 'Maize', '500', '250000', 'Dala', 'YES']);
      expect(turns[0].reply).toContain('What crop');
      expect(turns[1].reply).toContain('How many kg of Maize');
      expect(turns[2].reply).toContain('total price in NGN for 500 kg of Maize');
      expect(turns[3].reply).toContain('Which LGA');
      expect(turns[4].reply).toContain('500 kg Maize for NGN 250,000 in Dala LGA');
      const final = turns[5];
      expect(final.action).toEqual({
        type: 'create_listing',
        crop: 'Maize',
        quantityKg: 500,
        priceNaira: 250000,
        lga: 'Dala'
      });
      expect(final.flow).toBeUndefined();
    });

    it('accepts comma-formatted amounts', () => {
      const turns = run(['listing', 'Rice', '1,000', '2,500,000', 'Kano Municipal', 'yes']);
      expect(turns[5].action).toEqual({
        type: 'create_listing',
        crop: 'Rice',
        quantityKg: 1000,
        priceNaira: 2500000,
        lga: 'Kano Municipal'
      });
    });

    it('rejects an invalid crop name and stays on the crop step', () => {
      const turns = run(['1', '123']);
      expect(turns[1].reply).toContain('crop name');
      expect(turns[1].flow).toMatchObject({ kind: 'listing', step: 'crop' });
    });

    it('rejects a non-numeric quantity and stays on the quantity step', () => {
      const turns = run(['1', 'Maize', 'plenty']);
      expect(turns[2].reply).toContain('quantity in kg');
      expect(turns[2].flow).toMatchObject({ step: 'quantity' });
    });

    it('rejects a non-numeric price and stays on the price step', () => {
      const turns = run(['1', 'Maize', '500', 'free']);
      expect(turns[3].reply).toContain('price in NGN');
      expect(turns[3].flow).toMatchObject({ step: 'price' });
    });

    it('rejects an LGA over 60 chars and stays on the lga step', () => {
      const turns = run(['1', 'Maize', '500', '250000', `A${'a'.repeat(60)}`]);
      expect(turns[4].reply).toContain('LGA name');
      expect(turns[4].flow).toMatchObject({ step: 'lga' });
    });

    it('rejects a non-letter LGA and stays on the lga step', () => {
      const turns = run(['1', 'Maize', '500', '250000', '1234']);
      expect(turns[4].reply).toContain('LGA name');
      expect(turns[4].flow).toMatchObject({ step: 'lga' });
    });

    it('cancels cleanly on NO at the confirmation step', () => {
      const turns = run(['1', 'Maize', '500', '250000', 'Dala', 'NO']);
      expect(turns[5].reply).toContain('Cancelled');
      expect(turns[5].action).toBeUndefined();
      expect(turns[5].flow).toBeUndefined();
    });

    it('re-prompts on an invalid confirmation answer', () => {
      const turns = run(['1', 'Maize', '500', '250000', 'Dala', 'maybe']);
      expect(turns[5].reply).toContain('Reply YES to publish or NO to cancel');
      expect(turns[5].flow).toMatchObject({ step: 'confirm' });
    });

    it('collects the LGA for confirm-state flows serialised before the step shipped', () => {
      const legacy: WaFlow = {
        kind: 'listing',
        step: 'confirm',
        crop: 'Maize',
        quantityKg: 500,
        priceNaira: 250000
      };
      const turn = routeWaMessage(legacy, 'YES');
      expect(turn.action).toBeUndefined();
      expect(turn.flow).toMatchObject({ step: 'lga' });
      expect(turn.reply).toContain('Which LGA');
    });
  });

  describe('crop advisory flow', () => {
    it('collects crop and state, then emits advisory_request', () => {
      const turns = run(['2', 'Rice', 'Kano']);
      expect(turns[0].reply).toContain('Which crop');
      expect(turns[1].reply).toContain('Which state is your Rice farm in');
      expect(turns[2].action).toEqual({ type: 'advisory_request', crop: 'Rice', state: 'Kano' });
      expect(turns[2].flow).toBeUndefined();
    });

    it('rejects an invalid state and stays on the state step', () => {
      const turns = run(['advisory', 'Rice', '42']);
      expect(turns[2].flow).toMatchObject({ kind: 'advisory', step: 'state' });
    });
  });

  describe('tap-to-confirm actions', () => {
    it('emits confirm_action for CONFIRM <code> outside a flow', () => {
      const [turn] = run(['CONFIRM ab-123']);
      expect(turn.action).toEqual({ type: 'confirm_action', code: 'ab-123' });
    });

    it('does not hijack CONFIRM while a flow is active', () => {
      const turns = run(['1', 'CONFIRM ab-123']);
      // Inside the listing flow the text is treated as a (invalid) crop answer.
      expect(turns[1].action).toBeUndefined();
      expect(turns[1].flow).toMatchObject({ kind: 'listing' });
    });
  });

  describe('wave AG8: STOP/START (Meta policy)', () => {
    it('emits opt_out on STOP and clears any flow', () => {
      const turns = run(['1', 'STOP']);
      expect(turns[1].action).toEqual({ type: 'opt_out' });
      expect(turns[1].flow).toBeUndefined();
      expect(turns[1].reply).toContain('stopped');
    });

    it('emits opt_in on START variants', () => {
      for (const text of ['START', 'unstop', 'subscribe']) {
        const [turn] = run([text]);
        expect(turn.action).toEqual({ type: 'opt_in' });
      }
    });

    it('emits opt_out on unsubscribe synonyms', () => {
      for (const text of ['stopall', 'unsubscribe']) {
        const [turn] = run([text]);
        expect(turn.action).toEqual({ type: 'opt_out' });
      }
    });
  });

  describe('wave AG8: market price flow', () => {
    it('starts with the price_menu action so the service injects commodities', () => {
      const [turn] = run(['3']);
      expect(turn.action).toEqual({ type: 'price_menu' });
      expect(turn.flow).toMatchObject({ kind: 'price', step: 'commodity' });
    });

    it('validates the numeric commodity pick against the injected list', () => {
      const flow: WaFlow = { kind: 'price', step: 'commodity', commodities: ['Maize', 'Rice'] };
      const bad = routeWaMessage(flow, '9');
      expect(bad.reply).toContain('menu number');
      expect(bad.flow).toMatchObject({ step: 'commodity' });
      const good = routeWaMessage(flow, '2');
      expect(good.action).toEqual({ type: 'price_markets', commodity: 'Rice' });
      expect(good.flow).toMatchObject({ kind: 'price', step: 'market', commodity: 'Rice' });
    });

    it('emits price_quote after the market pick', () => {
      const flow: WaFlow = {
        kind: 'price',
        step: 'market',
        commodity: 'Maize',
        markets: ['Dawanau', 'Bodija']
      };
      const turn = routeWaMessage(flow, '2');
      expect(turn.action).toEqual({ type: 'price_quote', commodity: 'Maize', market: 'Bodija' });
      expect(turn.flow).toBeUndefined();
    });

    it('re-prompts when no choices were injected yet', () => {
      const flow: WaFlow = { kind: 'price', step: 'commodity' };
      const turn = routeWaMessage(flow, '1');
      expect(turn.reply).toContain('menu number');
      expect(turn.flow).toMatchObject({ step: 'commodity' });
    });
  });

  describe('wave AG8: orders, weather, language and pest entries', () => {
    it('emits orders_status on menu 4', () => {
      const [turn] = run(['4']);
      expect(turn.action).toEqual({ type: 'orders_status' });
      expect(turn.flow).toBeUndefined();
    });

    it('collects the state then emits weather_now', () => {
      const turns = run(['5', 'Kano']);
      expect(turns[0].flow).toMatchObject({ kind: 'weather', step: 'state' });
      expect(turns[1].action).toEqual({ type: 'weather_now', state: 'Kano' });
      expect(turns[1].flow).toBeUndefined();
    });

    it('re-prompts the weather state on a non-letter answer', () => {
      const turns = run(['5', '42']);
      expect(turns[1].flow).toMatchObject({ kind: 'weather', step: 'state' });
      expect(turns[1].action).toBeUndefined();
    });

    it('emits set_language with the picked code', () => {
      const turns = run(['0', '4']);
      expect(turns[0].flow).toMatchObject({ kind: 'language', step: 'pick' });
      expect(turns[1].action).toEqual({ type: 'set_language', lang: 'ig' });
      expect(turns[1].flow).toBeUndefined();
    });

    it('enters the pest flow on 6 and re-prompts on text', () => {
      const turns = run(['6', 'not a photo']);
      expect(turns[0].flow).toMatchObject({ kind: 'pest', step: 'await_photo' });
      expect(turns[1].flow).toMatchObject({ kind: 'pest', step: 'await_photo' });
      expect(turns[1].reply).toContain('not a photo');
    });
  });

  describe('wave AG9: my money', () => {
    it('emits money_request on menu 7 without opening a flow (service gates it)', () => {
      const [turn] = run(['7']);
      expect(turn.action).toEqual({ type: 'money_request' });
      expect(turn.flow).toBeUndefined();
    });

    it('accepts the money keyword', () => {
      const [turn] = run(['money']);
      expect(turn.action).toEqual({ type: 'money_request' });
    });

    it('emits money_verify for a 6-digit code and keeps the flow for retries', () => {
      const flow: WaFlow = { kind: 'money', step: 'await_code' };
      const turn = routeWaMessage(flow, '482910');
      expect(turn.action).toEqual({ type: 'money_verify', code: '482910' });
      expect(turn.flow).toMatchObject({ kind: 'money', step: 'await_code' });
    });

    it('re-prompts on a non-code answer inside the money flow', () => {
      // ("hello" would be caught by the global menu reset — it wins in every
      // flow — so the non-code probe must avoid the global keywords.)
      const flow: WaFlow = { kind: 'money', step: 'await_code' };
      const turn = routeWaMessage(flow, 'banana');
      expect(turn.action).toBeUndefined();
      expect(turn.flow).toMatchObject({ kind: 'money' });
      expect(turn.reply).toContain('6-digit code');
    });
  });

  describe('wave AG8: localisation', () => {
    it('renders the menu in the sender language', () => {
      const [hausa] = [routeWaMessage(undefined, 'MENU', 'ha')];
      expect(hausa.reply).toContain('Barka da zuwa');
      const [pidgin] = [routeWaMessage(undefined, 'MENU', 'pcm')];
      expect(pidgin.reply).toContain('Answer with number');
    });

    it('falls back to English for unknown languages', () => {
      const turn = routeWaMessage(undefined, 'MENU', 'zz');
      expect(turn.reply).toBe(WA_MENU);
    });

    it('keeps the listing prompts in the sender language', () => {
      const turn = routeWaMessage(undefined, '1', 'yo');
      expect(turn.reply).toContain('Ogbin wo lo n ta');
    });
  });
});
