/**
 * WhatsApp guided-chat prompt tables (wave AG8): en/ha/yo/ig/pcm. The
 * router and service resolve every farmer-facing string through waT() so
 * the whole conversation runs in the farmer's language (per-phone KV
 * override, else the account's preferredLanguage, else English).
 *
 * PROVENANCE (AGRONOMY_TRANSLATION_REVIEW='pending_native_review_v1', same
 * doctrine as the wave AG2/AG6 dictionaries): machine-assisted drafts —
 * ship behind the review flag, replace with native-speaker copy when the
 * review lands. Placeholders use {name} form and are interpolated by
 * waRender.
 */

export type WaLanguageCode = 'en' | 'ha' | 'yo' | 'ig' | 'pcm';

export const WA_LANGUAGE_OPTIONS: { code: WaLanguageCode; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'ha', label: 'Hausa' },
  { code: 'yo', label: 'Yorùbá' },
  { code: 'ig', label: 'Igbo' },
  { code: 'pcm', label: 'Naijá' }
];

export type WaPromptKey =
  | 'menu'
  | 'cancelled'
  | 'invalid_choice'
  | 'opt_out_done'
  | 'opt_in_done'
  | 'opted_out_notice'
  | 'ask_crop_sell'
  | 'invalid_crop'
  | 'ask_quantity'
  | 'invalid_quantity'
  | 'ask_price'
  | 'invalid_price'
  | 'ask_lga'
  | 'invalid_lga'
  | 'listing_confirm'
  | 'listing_yes_no'
  | 'ask_crop_advice'
  | 'ask_state_advice'
  | 'invalid_state'
  | 'price_pick'
  | 'price_market_pick'
  | 'price_unavailable'
  | 'orders_none'
  | 'orders_header'
  | 'not_registered'
  | 'weather_ask_state'
  | 'language_menu'
  | 'language_set'
  | 'pest_prompt'
  | 'pest_awaiting_photo'
  | 'pest_not_photo'
  | 'action_failed'
  | 'confirm_unknown'
  | 'confirm_wrong_phone'
  | 'confirm_ok'
  | 'weather_line'
  | 'listing_created'
  | 'advisory_header'
  | 'advisory_none'
  | 'pest_result_header'
  | 'enrol_done'
  | 'enrol_duplicate'
  | 'money_ask_code'
  | 'money_code_sent'
  | 'money_wrong_code'
  | 'money_locked'
  | 'money_code_expired'
  | 'money_balances_header'
  | 'money_wallet_line'
  | 'money_wallet_none'
  | 'money_vouchers_line'
  | 'money_savings_line'
  | 'money_loans_line'
  | 'money_partial'
  | 'money_unavailable';

const en: Record<WaPromptKey, string> = {
  menu: `Welcome to AgricPlatform. Reply with a number:
1 Sell produce
2 Crop advisory
3 Market prices
4 My orders
5 Weather
6 Pest photo check
7 My money
0 Language
STOP to stop messages`,
  cancelled: 'Cancelled. Reply MENU for options.',
  invalid_choice: 'Reply with a menu number, or MENU for options.',
  opt_out_done: 'You have stopped AgricPlatform WhatsApp messages. Reply START any time to receive them again.',
  opt_in_done: 'Welcome back! AgricPlatform messages are on again. Reply MENU for options.',
  opted_out_notice: 'Messages are stopped for this number. Reply START to turn them on again.',
  ask_crop_sell: 'What crop are you selling? (e.g. Maize)',
  invalid_crop: 'Please enter a crop name (letters only, e.g. Maize):',
  ask_quantity: 'How many kg of {crop} are you selling?',
  invalid_quantity: 'Enter the quantity in kg (numbers only, e.g. 500):',
  ask_price: 'What is the total price in NGN for {quantity} kg of {crop}?',
  invalid_price: 'Enter the total price in NGN (numbers only, e.g. 250000):',
  ask_lga: 'Which LGA is this {crop} sold from? (e.g. Dala, Kano Municipal)',
  invalid_lga: 'Enter the LGA name (letters only, up to 60 chars, e.g. Dala):',
  listing_confirm: 'Listing: {quantity} kg {crop} for NGN {price} in {lga} LGA.',
  listing_yes_no: 'Reply YES to publish or NO to cancel.',
  ask_crop_advice: 'Which crop do you need advisory for? (e.g. Rice)',
  ask_state_advice: 'Which state is your {crop} farm in? (e.g. Kano)',
  invalid_state: 'Please enter a state name (letters only, e.g. Kano):',
  price_pick: 'Price check — reply with a crop number:',
  price_market_pick: 'Select market — reply with a number:',
  price_unavailable: 'Price unavailable right now. Please try again later.',
  orders_none: 'You have no orders yet. Reply MENU for options.',
  orders_header: 'Your latest orders:',
  not_registered: 'We could not match this phone number to an account. Register first (app or USSD), then retry.',
  weather_ask_state: 'Which state? (e.g. Kano)',
  language_menu: `Language:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
  language_set: 'Language set to {language}.',
  pest_prompt: 'Send a clear photo of the affected leaf or crop now (one photo).',
  pest_awaiting_photo: 'Waiting for your photo. Send it now, or reply CANCEL.',
  pest_not_photo: 'That was not a photo. Send a photo of the leaf, or reply CANCEL.',
  action_failed: 'Sorry, that did not go through. Please try again or reply MENU.',
  confirm_unknown: 'Unknown or expired confirmation code.',
  confirm_wrong_phone: 'This confirmation code belongs to a different phone number.',
  confirm_ok: 'Confirmed. Thank you!',
  weather_line: 'Weather: {temperature}C, {outlook}',
  listing_created: 'Listing published ({id}). Buyers can now find your {crop}. Reply MENU for more.',
  advisory_header: 'Advisory for {crop} ({state}):',
  advisory_none: 'No advisories published yet for this crop/state.',
  pest_result_header: 'Pest photo check (advisory only):',
  enrol_done: 'Enrolment confirmed for course {courseId}.',
  enrol_duplicate: 'You are already enrolled in this course.',
  money_ask_code: 'Enter the 6-digit code we sent by SMS, or reply CANCEL.',
  money_code_sent: 'We sent a 6-digit code to your phone by SMS (expires in 10 minutes). Reply with the code.',
  money_wrong_code: 'Wrong code. Try again, or reply CANCEL. (Max 3 tries)',
  money_locked: 'Too many wrong codes. Reply 7 to request a new code.',
  money_code_expired: 'That code expired. Reply 7 to request a new code.',
  money_balances_header: 'Your money:',
  money_wallet_line: '• Wallet: NGN {amount}',
  money_wallet_none: '• Wallet: no wallet account yet',
  money_vouchers_line: '• Vouchers: {count} ready — NGN {amount} left',
  money_savings_line: '• Savings: NGN {amount}',
  money_loans_line: '• Active loans: {count}',
  money_partial: 'Note: some balances are unavailable right now.',
  money_unavailable: 'Money view is unavailable right now. Please try again later.'
};

/**
 * Hausa (machine-assisted draft — pending native-speaker review).
 */
const ha: Record<WaPromptKey, string> = {
  menu: `Barka da zuwa AgricPlatform. Amsa da lamba:
1 Sayar da amfanin gona
2 Shawara kan shuka
3 Farashin kasuwa
4 Ododorina (orders)
5 Yanayi
6 Binciken hoton kwari
7 Kuɗina
0 Harshe
STOP don tsayar da saƙonni`,
  cancelled: 'An fasa. Amsa MENU don zaɓuɓɓuka.',
  invalid_choice: 'Amsa da lambar menu, ko MENU don zaɓuɓɓuka.',
  opt_out_done: 'An tsayar da saƙonnin WhatsApp na AgricPlatform. Amsa START a duk lokacin da kuka so a ci gaba.',
  opt_in_done: 'Barka da dawowa! An kunna saƙonnin AgricPlatform. Amsa MENU don zaɓuɓɓuka.',
  opted_out_notice: 'An tsayar da saƙonni ga wannan lamba. Amsa START don kunna su.',
  ask_crop_sell: 'Wane shuka kake sayarwa? (misali Masara)',
  invalid_crop: 'Shigar da sunan shuka (haruffa kawai, misali Masara):',
  ask_quantity: 'Kilogram nawa na {crop} kake sayarwa?',
  invalid_quantity: 'Shigar da adadin a kg (lambar kawai, misali 500):',
  ask_price: 'Menene jimlar farashi a NGN na {quantity} kg na {crop}?',
  invalid_price: 'Shigar da jimlar farashi a NGN (lambar kawai, misali 250000):',
  ask_lga: 'Wace karamar hukuma (LGA) ake sayar da wannan {crop}? (misali Dala)',
  invalid_lga: 'Shigar da sunan LGA (haruffa kawai, har haruffa 60, misali Dala):',
  listing_confirm: 'Talla: {quantity} kg {crop} da NGN {price} a LGA {lga}.',
  listing_yes_no: 'Amsa YES don wallafawa ko NO don fasa.',
  ask_crop_advice: 'Wace shuka kake buƙatar shawara a kai? (misali Shinkafa)',
  ask_state_advice: 'Wace jiha gonarku ta {crop} take? (misali Kano)',
  invalid_state: 'Shigar da sunan jiha (haruffa kawai, misali Kano):',
  price_pick: 'Binciken farashi — amsa da lambar shuka:',
  price_market_pick: 'Zaɓi kasuwa — amsa da lamba:',
  price_unavailable: 'Farashi bai samu yanzu ba. Sake gwadawa an jima.',
  orders_none: 'Ba ku da oda tukuna. Amsa MENU don zaɓuɓɓuka.',
  orders_header: 'Ododinku na baya-bayan nan:',
  not_registered: 'Ba mu iya daidaita wannan lamba da asusu ba. Yi rajista da farko (app ko USSD), saan nan sake gwadawa.',
  weather_ask_state: 'Wace jiha? (misali Kano)',
  language_menu: `Harshe:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
  language_set: 'An saita harshe zuwa {language}.',
  pest_prompt: 'Aika hoton ganyen ko shukar da cuta ta shafa yanzu (hoto ɗaya).',
  pest_awaiting_photo: 'Muna jiran hotonku. Aika shi yanzu, ko amsa CANCEL.',
  pest_not_photo: 'Wannan ba hoto ba ne. Aika hoton ganye, ko amsa CANCEL.',
  action_failed: 'Yi haƙuri, ba yi nasara ba. Sake gwadawa ko amsa MENU.',
  confirm_unknown: 'Lambar tabbatarwa ba a san ta ba ko ta ƙare.',
  confirm_wrong_phone: 'Wannan lambar tabbatarwa na wata lamba ce.',
  confirm_ok: 'An tabbat. Na gode!',
  weather_line: 'Yanayi: {temperature}C, {outlook}',
  listing_created: 'An wallafa talla ({id}). Masu saye zasu ga {crop} naka. Amsa MENU don ƙari.',
  advisory_header: 'Shawara kan {crop} ({state}):',
  advisory_none: 'Babu shawara da aka wallafa tukuna ga wannan shuka/jiha.',
  pest_result_header: 'Binciken hoton kwari (shawara kawai):',
  enrol_done: 'An tabbatar da rajista ga kwas {courseId}.',
  enrol_duplicate: 'Kun riga kun yi rajista a wannan kwas.',
  money_ask_code: 'Shigar da lambar digit 6 da muka aika ta SMS, ko amsa CANCEL.',
  money_code_sent: 'Mun aika lambar digit 6 zuwa wayarku ta SMS (ta ƙare a minti 10). Amsa da lambar.',
  money_wrong_code: 'Lambar ba daidai ba. Sake gwadawa, ko amsa CANCEL. (Sau 3 kawai)',
  money_locked: 'Kun yi kuskure sau da yawa. Amsa 7 don neman sabuwar lamba.',
  money_code_expired: 'Wannan lambar ta ƙare. Amsa 7 don neman sabuwa.',
  money_balances_header: 'Kuɗin ku:',
  money_wallet_line: '• Wallet: NGN {amount}',
  money_wallet_none: '• Wallet: babu asusun wallet tukuna',
  money_vouchers_line: '• Vouchers: {count} a shirye — NGN {amount} ya rage',
  money_savings_line: '• Ajiya: NGN {amount}',
  money_loans_line: '• Bashin da ake biya: {count}',
  money_partial: 'Lura: wasu balances ba sa samuwa yanzu.',
  money_unavailable: 'Bayanan kuɗi ba sa samuwa yanzu. Sake gwadawa an jima.'
};

/**
 * Yorùbá (machine-assisted draft — pending native-speaker review).
 */
const yo: Record<WaPromptKey, string> = {
  menu: `Kaabo si AgricPlatform. Dahun pẹlu nọ́mbà:
1 Ta ọgbin
2 Imọran lori ọgbin
3 Owo ọja
4 Awọn ibere mi (orders)
5 Oju ojo
6 Ayẹwo fọto kokoro
7 Owo mi
0 Èdè
STOP lati da awọn ifiranṣẹ duro`,
  cancelled: 'A fagilee. Dahun MENU fun awọn aṣayan.',
  invalid_choice: 'Dahun pẹlu nọ́mbà menu, tabi MENU fun awọn aṣayan.',
  opt_out_done: 'O ti da awọn ifiranṣẹ WhatsApp AgricPlatform duro. Dahun START nigbakugba lati tun gba wọn.',
  opt_in_done: 'Kaabo pada! Awọn ifiranṣẹ AgricPlatform ti pada wa. Dahun MENU fun awọn aṣayan.',
  opted_out_notice: 'A ti da awọn ifiranṣẹ duro fun nọ́mbà yii. Dahun START lati tan wọn.',
  ask_crop_sell: 'Ogbin wo lo n ta? (apẹẹrẹ Agbado)',
  invalid_crop: 'Tẹ orukọ ọgbin sii (awọn lẹta nikan, apẹẹrẹ Agbado):',
  ask_quantity: 'Kilogram melo ni {crop} ti o n ta?',
  invalid_quantity: 'Tẹ iye sii ni kg (nọ́mbà nikan, apẹẹrẹ 500):',
  ask_price: 'Kini lapapọ owo ni NGN fun {quantity} kg {crop}?',
  invalid_price: 'Tẹ lapapọ owo ni NGN (nọ́mbà nikan, apẹẹrẹ 250000):',
  ask_lga: 'Ní LGA wo ni a n ta {crop} yii? (apẹẹrẹ Dala)',
  invalid_lga: 'Tẹ orukọ LGA sii (awọn lẹta nikan, to lẹta 60, apẹẹrẹ Dala):',
  listing_confirm: 'Tita: {quantity} kg {crop} fun NGN {price} ni LGA {lga}.',
  listing_yes_no: 'Dahun YES lati gbe jade tabi NO lati fagilee.',
  ask_crop_advice: 'Ogbin wo lo nilo imọran fun? (apẹẹrẹ Iresi)',
  ask_state_advice: 'Ní ipinlẹ wo ni oko {crop} rẹ wa? (apẹẹrẹ Kano)',
  invalid_state: 'Tẹ orukọ ipinlẹ sii (awọn lẹta nikan, apẹẹrẹ Kano):',
  price_pick: 'Ayẹwo owo — dahun pẹlu nọ́mbà ọgbin:',
  price_market_pick: 'Yan ọja — dahun pẹlu nọ́mbà:',
  price_unavailable: 'Owo ko wa bayi. Jọwọ gbiyanju lẹẹkansi.',
  orders_none: 'Ko ni ibere kankan sibẹ. Dahun MENU fun awọn aṣayan.',
  orders_header: 'Awọn ibere rẹ tuntun:',
  not_registered: 'A ko le ba nọ́mbà yii mu pẹlu akaunti kankan. Forukọsilẹ ni ṣaaju (app tabi USSD), lẹyinna gbiyanju.',
  weather_ask_state: 'Ipinlẹ wo? (apẹẹrẹ Kano)',
  language_menu: `Èdè:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
  language_set: 'A ti yan èdè si {language}.',
  pest_prompt: 'Firanṣẹ fọto ewe tabi ọgbin ti kokoro ba jẹ ni kedere bayi (fọto kan).',
  pest_awaiting_photo: 'A n duro de fọto rẹ. Firanṣẹ bayi, tabi dahun CANCEL.',
  pest_not_photo: 'Eyi kii ṣe fọto. Firanṣẹ fọto ewe, tabi dahun CANCEL.',
  action_failed: 'Ma binu, ko ṣaṣeyọri. Gbiyanju lẹẹkansi tabi dahun MENU.',
  confirm_unknown: 'A ko mọ koodu ijeri na tabi o ti pari.',
  confirm_wrong_phone: 'Koodu ijeri yii jẹ ti nọ́mbà miiran.',
  confirm_ok: 'A ti jerase. E ṣeun!',
  weather_line: 'Oju ojo: {temperature}C, {outlook}',
  listing_created: 'A ti gbe tita jade ({id}). Awọn onra yoo ri {crop} rẹ. Dahun MENU fun diẹ sii.',
  advisory_header: 'Imọran fun {crop} ({state}):',
  advisory_none: 'Ko si imọran ti a gbe jade fun ọgbin/ipinlẹ yii sibẹ.',
  pest_result_header: 'Ayẹwo fọto kokoro (imọran nikan):',
  enrol_done: 'A ti jerase iforukọsilẹ fun kọọṣi {courseId}.',
  enrol_duplicate: 'O ti forukọsilẹ fun kọọṣi yii tẹlẹ.',
  money_ask_code: 'Tẹ koodu dígítì 6 tí a firanṣẹ nipasẹ SMS sii, tabi dahun CANCEL.',
  money_code_sent: 'A ti firanṣẹ koodu dígítì 6 si nọ́mbà rẹ nipasẹ SMS (ó parí ní ìṣẹ́jú 10). Dahun pẹlu koodu na.',
  money_wrong_code: 'Koodu tí ó ṣì. Gbiyanju lẹẹkansi, tabi dahun CANCEL. (Ìgbà 3 nikan)',
  money_locked: 'Ọ̀pọ̀ àṣìṣe jù lọ. Dahun 7 láti beere koodu tuntun.',
  money_code_expired: 'Koodu yẹn ti parí. Dahun 7 láti beere tuntun.',
  money_balances_header: 'Owo rẹ:',
  money_wallet_line: '• Wallet: NGN {amount}',
  money_wallet_none: '• Wallet: ko si akaunti wallet sibẹ',
  money_vouchers_line: '• Vouchers: {count} ṣetan — NGN {amount} ṣẹ̀ṣẹ̀',
  money_savings_line: '• Ifowopamọ: NGN {amount}',
  money_loans_line: '• Awọn gbese tuntun: {count}',
  money_partial: 'Àkíyèsí: diẹ ninu awọn balances ko wa bayi.',
  money_unavailable: 'Owo ko wa bayi. Jọwọ gbiyanju lẹẹkansi.'
};

/**
 * Igbo (machine-assisted draft — pending native-speaker review).
 */
const ig: Record<WaPromptKey, string> = {
  menu: `Nnọọ na AgricPlatform. Zaa site na nọmba:
1 Ree ihe ubi
2 Ndụmọdụ maka ihe ubi
3 Ọnụ ahịa ahịa
4 Ọtụtụ ihe m zụrụ (orders)
5 Ihu igwe
6 Nlele foto ahụhụ
7 Ego m
0 Asụsụ
STOP iji kwụsị ozi`,
  cancelled: 'Akagbuola. Zaa MENU maka nhọrọ.',
  invalid_choice: 'Zaa site na nọmba menu, ma ọ bụ MENU maka nhọrọ.',
  opt_out_done: 'E kwụsịla ozi WhatsApp AgricPlatform. Zaa START oge ọ bụla iji malite ịnata ha ọzọ.',
  opt_in_done: 'Nnọọ ọzọ! Emeghewo ozi AgricPlatform ọzọ. Zaa MENU maka nhọrọ.',
  opted_out_notice: 'A kwụsịla ozi maka nọmba a. Zaa START iji meghee ha ọzọ.',
  ask_crop_sell: 'Kedu ihe ubi ị chọrọ ire? (dka Oka)',
  invalid_crop: 'Tinye aha ihe ubi (mkpụrụedemede naanị, dka Oka):',
  ask_quantity: 'Kilogram ole nke {crop} ka ị chọrọ ire?',
  invalid_quantity: 'Tinye ọnụọgụgụ na kg (nọmba naanị, dka 500):',
  ask_price: 'Kedu ngụkọta ọnụahịa na NGN maka {quantity} kg {crop}?',
  invalid_price: 'Tinye ngụkọta ọnụahịa na NGN (nọmba naanị, dka 250000):',
  ask_lga: 'Kedu LGA ebe a na-ere {crop} a? (dka Dala)',
  invalid_lga: 'Tinye aha LGA (mkpụrụedemede naanị, ruo mkpụrụedemede 60, dka Dala):',
  listing_confirm: 'Ire: {quantity} kg {crop} na NGN {price} na LGA {lga}.',
  listing_yes_no: 'Zaa YES iji bipụta ma ọ bụ NO iji kagbuo.',
  ask_crop_advice: 'Kedu ihe ubi ị chọrọ ndụmọdụ maka? (dka Osikapa)',
  ask_state_advice: 'Kedu steeti ebe ubi {crop} gị dị? (dka Kano)',
  invalid_state: 'Tinye aha steeti (mkpụrụedemede naanị, dka Kano):',
  price_pick: 'Nlele ọnụahịa — zaa site na nọmba ihe ubi:',
  price_market_pick: 'Họrọ ahịa — zaa site na nọmba:',
  price_unavailable: 'Ọnụahịa adịghị ugbu a. Biko nwaa ọzọ mgbe echi.',
  orders_none: 'Ị nwebeghị ihe ị zụrụ. Zaa MENU maka nhọrọ.',
  orders_header: 'Ihe ị zụrụ na nso nso a:',
  not_registered: 'Anyị enweghị ike ịchọta nọmba a na akaụntụ ọ bụla. Debanye aha mbụ (app ma ọ bụ USSD), wee nwaa ọzọ.',
  weather_ask_state: 'Kedu steeti? (dka Kano)',
  language_menu: `Asụsụ:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
  language_set: 'Ahọpụtala asụsụ {language}.',
  pest_prompt: 'Ziga foto akwụkwọ ma ọ bụ ihe ubi ahụhụ metụtara ugbu a (foto otu).',
  pest_awaiting_photo: 'Anyị na-eche foto gị. Ziga ya ugbu a, ma ọ bụ zaa CANCEL.',
  pest_not_photo: 'Nke ahụ abụghị foto. Ziga foto akwụkwọ, ma ọ bụ zaa CANCEL.',
  action_failed: 'Ndo, ọ gaghị. Nwaa ọzọ ma ọ bụ zaa MENU.',
  confirm_unknown: 'A maghị koodu nkwenye a ma ọ bụ o gụsịrị.',
  confirm_wrong_phone: 'Koodu nkwenye a bụ nke nọmba ọzọ.',
  confirm_ok: 'Ekwerela. Daalụ!',
  weather_line: 'Ihu igwe: {temperature}C, {outlook}',
  listing_created: 'E bipụtala ire ({id}). Ndị ọzụzụ ga-ahụ {crop} gị. Zaa MENU maka ọzọ.',
  advisory_header: 'Ndụmọdụ maka {crop} ({state}):',
  advisory_none: 'Enwebeghị ndụmọdụ e bipụtara maka ihe ubi/steeti a.',
  pest_result_header: 'Nlele foto ahụhụ (ndụmọdụ naanị):',
  enrol_done: 'Ekwerela ndebanye aha maka kọọsị {courseId}.',
  enrol_duplicate: 'Ị debanyela aha na kọọsị a.',
  money_ask_code: 'Tinye koodu nọmba 6 anyị zigara site na SMS, ma ọ bụ zaa CANCEL.',
  money_code_sent: 'Anyị ezigala koodu nọmba 6 na ekwentị gị site na SMS (ọ gụsịrị nkeji 10). Zaa koodu ahụ.',
  money_wrong_code: 'Koodu ezighi ezi. Nwaa ọzọ, ma ọ bụ zaa CANCEL. (Ugboro 3 naanị)',
  money_locked: 'Ị mehiela nke ukwuu. Zaa 7 iji rịọ koodu ọhụrụ.',
  money_code_expired: 'Koodu ahụ agwụla. Zaa 7 iji rịọ ọhụrụ.',
  money_balances_header: 'Ego gị:',
  money_wallet_line: '• Wallet: NGN {amount}',
  money_wallet_none: '• Wallet: enwebeghị akaụntụ wallet',
  money_vouchers_line: '• Vouchers: {count} dị njikere — NGN {amount} fọdụrụ',
  money_savings_line: '• Nchekwa: NGN {amount}',
  money_loans_line: '• Mgbazinye ndị ka dị: {count}',
  money_partial: 'Rịba ama: ụfọdụ balances adịghị ugbu a.',
  money_unavailable: 'Ego adịghị ugbu a. Biko nwaa ọzọ mgbe echi.'
};

/**
 * Naijá (Nigerian Pidgin, machine-assisted draft — pending native review).
 */
const pcm: Record<WaPromptKey, string> = {
  menu: `Welcome to AgricPlatform. Answer with number:
1 Sell your crop
2 Crop advice
3 Market price
4 My orders
5 Weather
6 Check pest photo
7 My money
0 Langwej
STOP to stop message`,
  cancelled: 'E don cancel. Answer MENU make you see options.',
  invalid_choice: 'Answer with menu number, or MENU make you see options.',
  opt_out_done: 'You don stop AgricPlatform WhatsApp message. Answer START any time make e start again.',
  opt_in_done: 'Welcome back! AgricPlatform message don on again. Answer MENU for options.',
  opted_out_notice: 'Message don stop for dis number. Answer START make e on again.',
  ask_crop_sell: 'Which crop you wan sell? (like Maize)',
  invalid_crop: 'Abeg write crop name (letter only, like Maize):',
  ask_quantity: 'How many kg of {crop} you wan sell?',
  invalid_quantity: 'Write di quantity for kg (number only, like 500):',
  ask_price: 'Wetin be di total price for NGN for {quantity} kg of {crop}?',
  invalid_price: 'Write di total price for NGN (number only, like 250000):',
  ask_lga: 'Which LGA dem dey sell dis {crop}? (like Dala)',
  invalid_lga: 'Write di LGA name (letter only, pass pass 60 letter, like Dala):',
  listing_confirm: 'For sale: {quantity} kg {crop} for NGN {price} for {lga} LGA.',
  listing_yes_no: 'Answer YES make e go out or NO to cancel.',
  ask_crop_advice: 'Which crop you need advice for? (like Rice)',
  ask_state_advice: 'Which state your {crop} farm dey? (like Kano)',
  invalid_state: 'Abeg write state name (letter only, like Kano):',
  price_pick: 'Price check — answer with crop number:',
  price_market_pick: 'Pick market — answer with number:',
  price_unavailable: 'Price no dey now. Abeg try again later.',
  orders_none: 'You never get order yet. Answer MENU for options.',
  orders_header: 'Your latest orders:',
  not_registered: 'We no fit match dis number to any account. Register first (app or USSD), den try again.',
  weather_ask_state: 'Which state? (like Kano)',
  language_menu: `Langwej:
1 English
2 Hausa
3 Yorùbá
4 Igbo
5 Naijá`,
  language_set: 'Langwej don set to {language}.',
  pest_prompt: 'Send clear photo of di leaf or crop wey pest dey worry now (one photo).',
  pest_awaiting_photo: 'We dey wait your photo. Send am now, or answer CANCEL.',
  pest_not_photo: 'Dat one no be photo. Send photo of di leaf, or answer CANCEL.',
  action_failed: 'Sorry, e no work. Try again or answer MENU.',
  confirm_unknown: 'We no know dis confirm code or e don expire.',
  confirm_wrong_phone: 'Dis confirm code na for another number.',
  confirm_ok: 'E don confirm. Thank you!',
  weather_line: 'Weather: {temperature}C, {outlook}',
  listing_created: 'Listing don go out ({id}). Buyers go see your {crop}. Answer MENU for more.',
  advisory_header: 'Advice for {crop} ({state}):',
  advisory_none: 'No advice don come out yet for dis crop/state.',
  pest_result_header: 'Pest photo check (na advice only):',
  enrol_done: 'Enrollment don confirm for course {courseId}.',
  enrol_duplicate: 'You don register for dis course before.',
  money_ask_code: 'Enter di 6-digit code wey we send by SMS, or answer CANCEL.',
  money_code_sent: 'We don send 6-digit code to your phone by SMS (e go expire for 10 minutes). Answer with di code.',
  money_wrong_code: 'Wrong code. Try again, or answer CANCEL. (3 tries max)',
  money_locked: 'You don miss am plenty times. Answer 7 make you collect new code.',
  money_code_expired: 'Dat code don expire. Answer 7 make you collect new one.',
  money_balances_header: 'Your money:',
  money_wallet_line: '• Wallet: NGN {amount}',
  money_wallet_none: '• Wallet: you never get wallet account',
  money_vouchers_line: '• Vouchers: {count} ready — NGN {amount} remain',
  money_savings_line: '• Savings: NGN {amount}',
  money_loans_line: '• Active loans: {count}',
  money_partial: 'Note: some balances no dey now.',
  money_unavailable: 'Money view no dey now. Abeg try again later.'
};

export const WA_PROMPTS: Record<WaLanguageCode, Record<WaPromptKey, string>> = {
  en,
  ha,
  yo,
  ig,
  pcm
};

/**
 * Short labels for the interactive-list main menu (wave AG8): Meta caps
 * row titles at 24 chars and the button at 20 — these are the tap-friendly
 * twins of the numbered text menu. Row ids are WA_MENU_ROW_IDS, so a tap
 * routes exactly like typing the number.
 */
export interface WaMenuLabels {
  /** Label of the button that opens the list (max 20 chars). */
  button: string;
  /** Section header (max 24 chars). */
  section: string;
  /** Row titles (max 24 chars) for menu picks 1..6 then 0. */
  options: string[];
}

/** Row ids matching the numbered text menu picks (1..7, then 0). */
export const WA_MENU_ROW_IDS = ['1', '2', '3', '4', '5', '6', '7', '0'] as const;

export const WA_MENU_LABELS: Record<WaLanguageCode, WaMenuLabels> = {
  en: {
    button: 'Options',
    section: 'Main menu',
    options: ['Sell produce', 'Crop advisory', 'Market prices', 'My orders', 'Weather', 'Pest photo check', 'My money', 'Language']
  },
  ha: {
    button: 'Zaɓuɓɓuka',
    section: 'Babban menu',
    options: ['Sayar da shuka', 'Shawara', 'Farashi', 'Ododona', 'Yanayi', 'Binciken kwari', 'Kuɗina', 'Harshe']
  },
  yo: {
    button: 'Aṣayan',
    section: 'Menu akọkọ',
    options: ['Ta ọgbin', 'Imọran', 'Owo ọja', 'Awọn ibere mi', 'Oju ojo', 'Ayẹwo kokoro', 'Owo mi', 'Èdè']
  },
  ig: {
    button: 'Nhọrọ',
    section: 'Menu isi',
    options: ['Ree ihe ubi', 'Ndụmọdụ', 'Ọnụ ahịa', 'Ihe m zụrụ', 'Ihu igwe', 'Nlele ahụhụ', 'Ego m', 'Asụsụ']
  },
  pcm: {
    button: 'Options',
    section: 'Main menu',
    options: ['Sell crop', 'Crop advice', 'Market price', 'My orders', 'Weather', 'Pest check', 'My money', 'Langwej']
  }
};

/** Menu labels with English fallback for unknown languages. */
export function waMenuLabels(lang: string | undefined): WaMenuLabels {
  return WA_MENU_LABELS[lang as WaLanguageCode] ?? WA_MENU_LABELS.en;
}

/** Prompt lookup with English fallback; unknown languages fall back too. */
export function waT(lang: string | undefined, key: WaPromptKey): string {
  const table = WA_PROMPTS[lang as WaLanguageCode] ?? en;
  return table[key] ?? en[key];
}

/** Interpolates {placeholders} from vars; unknown placeholders stay literal. */
export function waRender(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => vars[name] ?? match);
}

/** Convenience: waT + waRender in one call. */
export function waText(lang: string | undefined, key: WaPromptKey, vars: Record<string, string> = {}): string {
  return waRender(waT(lang, key), vars);
}
