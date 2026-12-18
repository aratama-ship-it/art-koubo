const DATE_TOKEN_SOURCE = '(?:\\d{4}年\\d{1,2}月\\d{1,2}日|\\d{4}\\/\\d{1,2}\\/\\d{1,2}|\\d{1,2}月\\d{1,2}日|\\d{1,2}\\/\\d{1,2})';
const NEVER_EXPIRE_DEADLINE = /(?:とみられる|二次情報|正確な締切|締切日.*要確認|詳細締切.*未確認|締切明記なし|チケット販売中|種目により異なる|事前申込不要|開催直前まで|使用日の|使用希望日の|公演日の|利用希望日の|本番\d+週間前|順次開始|随時|通年|記載なし|明記なし|締切設定なし|締切なし|特定の締切|までに実施・終了する事業|までの(?:稽古)?利用)/;
const ROLLING_EXAMPLE_DEADLINE = /(?:ローリング|ほぼ毎月).*(?:例:|例：)/;
const EXPLICIT_DEADLINE_CONTEXT = /(?:締切|必着|消印|期限|エントリー期間|作品受付|申込)[^。、（）()]{0,16}$/;
const NON_DEADLINE_CONTEXT = /(?:演奏会|本審査|開催期間|開催|公演|上演|審査|受賞発表|結果発表|発表会|発表|実施|大会|フェス|本番|コンサート|採用開始|採用|着任|活動開始|任期|研修|合宿|会期|展示)[^。、（）()]{0,8}$/;

function referenceParts(referenceDate) {
  const match = String(referenceDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) throw new TypeError('referenceDate must be YYYY-MM-DD');
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function expiryCandidatesOf(deadline, referenceDate, verified) {
  const { year: referenceYear } = referenceParts(referenceDate);
  const text = String(deadline || '').replace(/令和(\d+)年/g, (_, year) => `${2018 + Number(year)}年`);
  if (NEVER_EXPIRE_DEADLINE.test(text) || ROLLING_EXAMPLE_DEADLINE.test(text)) return [];

  // Legacy month/day strings belong to the listing as verified. Rebuilding in
  // January must not advance a closed round by a year. Preserve winter ranges.
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(verified) ? referenceParts(verified) : null;
  const candidates = [];
  const tokenRe = new RegExp(DATE_TOKEN_SOURCE, 'g');
  let match;
  while ((match = tokenRe.exec(text))) {
    const token = match[0];
    let year = referenceYear;
    let month;
    let day;
    let parts = token.match(/^(?:(\d{4})年)?(\d{1,2})月(\d{1,2})日$/);
    if (parts) {
      year = Number(parts[1] || referenceYear);
      month = Number(parts[2]);
      day = Number(parts[3]);
    } else {
      parts = token.match(/^(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})$/);
      if (!parts) continue;
      year = Number(parts[1] || referenceYear);
      month = Number(parts[2]);
      day = Number(parts[3]);
    }

    if (!parts[1] && anchor) {
      year = anchor.year + (month < anchor.month ? 1 : 0);
    }
    const time = Date.UTC(year, month - 1, day);
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    const after = text.slice(match.index + token.length, match.index + token.length + 24);
    let score = 0;
    const hasExplicitDeadlineContext = EXPLICIT_DEADLINE_CONTEXT.test(before);
    if (hasExplicitDeadlineContext) score += 100;
    const closeAt = after.search(/締切|必着|消印|まで/);
    const anotherDateAt = after.search(new RegExp(DATE_TOKEN_SOURCE));
    if (closeAt >= 0 && (anotherDateAt < 0 || closeAt < anotherDateAt)) score += 100;
    if (/〜\s*$/.test(before)) score += 160;
    if (!candidates.length && /^★?(?:受付中|募集中|次回募集)/.test(text)) score += 60;
    if (/^[^。、（）()]{0,6}(?:開催分|実施分|対象)/.test(after)) score -= 200;
    if (!hasExplicitDeadlineContext && NON_DEADLINE_CONTEXT.test(before)) score -= 200;
    if (/^\s*〜/.test(after)) score -= 200;
    candidates.push({ time, score });
  }
  return candidates;
}

// Date-only deadlines last until midnight in the stated local zone (Japan by default).
function endOfDay(day, timeZone) {
  const midnight = day + 86400000;
  if (!timeZone) return midnight - 9 * 3600000;
  const format = new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: 'numeric', day: 'numeric',
    hourCycle: 'h23', hour: 'numeric', minute: 'numeric',
  });
  let instant = midnight;
  // Re-evaluate the offset at the target midnight, including daylight saving changes.
  for (let i = 0; i < 3; i++) {
    const p = Object.fromEntries(format.formatToParts(instant).map(t => [t.type, Number(t.value)]));
    const delta = midnight - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    if (!delta) return instant;
    instant += delta;
  }
  throw new TypeError('Invalid local deadline midnight');
}

export function deadlineWindowOf(item, referenceDate) {
  // An explicit timestamp must be the last application cutoff, never a preliminary round.
  if (item?.applicationClosesAt) {
    const value = item.applicationClosesAt;
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
      throw new TypeError('applicationClosesAt requires a timezone');
    }
    const closesAt = Date.parse(value);
    const deadlineDay = Date.parse(value.slice(0, 10));
    if (!Number.isFinite(closesAt) || new Date(deadlineDay).toISOString().slice(0, 10) !== value.slice(0, 10)) {
      throw new TypeError('invalid applicationClosesAt');
    }
    if (item.applicationDeadlines?.some(day => day > value.slice(0, 10))) {
      throw new TypeError('applicationClosesAt precedes the final application day');
    }
    return { deadlineDay, closesAt };
  }
  const dates = item?.applicationDeadlines;
  let last;
  let protectedThrough;
  if (dates?.length) {
    last = Math.max(...dates.map((date) => Date.parse(date)));
    protectedThrough = last;
  } else {
    const candidates = expiryCandidatesOf(item?.deadline, referenceDate, item?.verified);
    const maxScore = Math.max(...candidates.map((candidate) => candidate.score));
    if (maxScore < 50) return null;
    last = Math.max(...candidates.filter((c) => c.score === maxScore).map((c) => c.time));
    protectedThrough = Math.max(...candidates.filter((c) => c.score >= 0).map((c) => c.time));
  }
  if (!Number.isFinite(protectedThrough)) return null;
  return { deadlineDay: last, closesAt: endOfDay(protectedThrough, item.applicationTimeZone) };
}

export function expiredDeadlineTimeOf(item, referenceDate) {
  const { year, month, day } = referenceParts(referenceDate);
  const now = Date.UTC(year, month - 1, day) - 9 * 3600000;
  const window = deadlineWindowOf(item, referenceDate);
  return window && now >= window.closesAt ? window.deadlineDay : null;
}
