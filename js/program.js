// Doprovodný program — společné pro profil.html a administrace.html.
const GAME_TYPE_LABELS = { rpg: 'RPG', larp: 'Larp' };

// Dny akce. Pro další ročník změnit spolu s EVENT_YEAR
// (js/supabase-config.js). Posun platí pro letní čas v ČR.
const EVENT_DAYS = [
  { key: 'friday', label: 'Pátek', date: '2027-04-09' },
  { key: 'saturday', label: 'Sobota', date: '2027-04-10' },
  { key: 'sunday', label: 'Neděle', date: '2027-04-11' },
];
const EVENT_UTC_OFFSET = '+02:00';

// Den akce + čas („9:00“ i „09:00“) → okamžik. Nezávisí na časovém pásmu
// zařízení.
function eventTime(dayKey, time) {
  const day = EVENT_DAYS.find((d) => d.key === dayKey);
  return new Date(day.date + 'T' + time.padStart(5, '0') + ':00' + EVENT_UTC_OFFSET);
}

// Okamžik → { date: '2027-04-10', time: '14:00' } v českém čase.
function eventDateParts(iso) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Prague', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return { date: parts.year + '-' + parts.month + '-' + parts.day, time: parts.hour + ':' + parts.minute };
}

// „Sobota 14:00–18:00“, bez termínu „čas upřesníme“.
function formatGameTime(game) {
  if (!game.starts_at || !game.ends_at) return 'čas upřesníme';
  const start = eventDateParts(game.starts_at);
  const day = EVENT_DAYS.find((d) => d.date === start.date);
  const label = day ? day.label : start.date.split('-').reverse().map(Number).join('. ');
  return label + ' ' + start.time.replace(/^0/, '') + '–' + eventDateParts(game.ends_at).time.replace(/^0/, '');
}
