import test from 'node:test';
import assert from 'node:assert/strict';

import { deadlineWindowOf, expiredDeadlineTimeOf } from '../lib/deadline-expiry.mjs';

const REFERENCE_DATE = '2026-10-01';

test('公式の申込期限を優先し、最後の期限の翌日に終了する', () => {
  const item = { deadline: '対象公演は2027年3月25日まで', applicationDeadlines: ['2026-11-26', '2027-01-14'] };
  assert.equal(expiredDeadlineTimeOf(item, '2027-01-14'), null);
  assert.equal(expiredDeadlineTimeOf(item, '2027-01-15'), Date.UTC(2027, 0, 14));
});

test('締切の表示を切り替える瞬間を日本時間で求める', () => {
  const item = { applicationDeadlines: ['2026-11-30', '2026-12-01'] };
  assert.equal(deadlineWindowOf(item, REFERENCE_DATE).closesAt, Date.parse('2026-12-02T00:00:00+09:00'));
  const noon = { ...item, applicationClosesAt: '2026-12-01T12:00:00+09:00' };
  assert.equal(deadlineWindowOf(noon, REFERENCE_DATE).closesAt, Date.parse(noon.applicationClosesAt));
  assert.equal(deadlineWindowOf({ deadline: '随時募集' }, REFERENCE_DATE), null);
});

test('明示された過去の締切を降格対象にする', () => {
  const actual = expiredDeadlineTimeOf({ deadline: '★受付中（応募締切2026年9月20日）' }, REFERENCE_DATE);
  assert.equal(actual, Date.UTC(2026, 8, 20));
});

test('有効な未来の締切候補があれば降格しない', () => {
  const actual = expiredDeadlineTimeOf({ deadline: '★受付中（一次締切2026年9月20日、最終締切2027年4月1日）' }, REFERENCE_DATE);
  assert.equal(actual, null);
});

test('未来の公演日は過去の締切による降格を妨げない', () => {
  const actual = expiredDeadlineTimeOf({ deadline: '★受付中（2026年9月20日必着。公演2027年4月1日）' }, REFERENCE_DATE);
  assert.equal(actual, Date.UTC(2026, 8, 20));
});

test('募集開始日だけの範囲表記を締切とみなさない', () => {
  const actual = expiredDeadlineTimeOf({ deadline: '★受付中（2026年6月15日〜定員になり次第締切）' }, REFERENCE_DATE);
  assert.equal(actual, null);
});

test('随時募集は日付があっても降格しない', () => {
  const actual = expiredDeadlineTimeOf({ deadline: '★随時参加可（月1回開催、直近は2026年8月15日）' }, REFERENCE_DATE);
  assert.equal(actual, null);
});

const NON_DEADLINE_CONTEXTS = [
  '採用開始', '採用', '着任', '活動開始', '任期', '研修', '合宿',
  '会期', '開催期間', '展示', '発表会', '受賞発表', '結果発表',
];

for (const context of NON_DEADLINE_CONTEXTS) {
  test(`${context}の未来日が過去の締切による降格を妨げない`, () => {
    const actual = expiredDeadlineTimeOf(
      { deadline: `★受付中（応募締切2026年9月20日。${context}2027年4月1日）` },
      REFERENCE_DATE,
    );
    assert.equal(actual, Date.UTC(2026, 8, 20));
  });

  test(`${context}を含んでも明示された未来の応募締切があれば降格しない`, () => {
    const actual = expiredDeadlineTimeOf(
      { deadline: `★受付中（応募締切2026年9月20日。${context}後の応募締切2027年4月1日）` },
      REFERENCE_DATE,
    );
    assert.equal(actual, null);
  });
}

test('締切時刻を単独でも扱い、タイムゾーンの欠落・不正日・中間締切を拒否する', () => {
  const stamp = '2027-01-06T12:00:00+09:00';
  assert.equal(deadlineWindowOf({ applicationClosesAt: stamp }, REFERENCE_DATE).closesAt, Date.parse(stamp));
  for (const value of ['2027-01-06T12:00:00', '2027-02-29T17:00+09:00']) {
    assert.throws(() => deadlineWindowOf({ applicationClosesAt: value }, REFERENCE_DATE));
  }
  assert.throws(() => deadlineWindowOf({ applicationClosesAt: stamp, applicationDeadlines: ['2027-01-08'] }, REFERENCE_DATE));
});

test('現地の締切日の翌日0時を夏時間も含めて求める', () => {
  for (const [zone, date, expected] of [
    ['Europe/Rome', '2027-01-11', '2027-01-11T23:00Z'],
    ['America/Chicago', '2027-01-22', '2027-01-23T06:00Z'],
    ['America/New_York', '2027-03-14', '2027-03-15T04:00Z'],
  ]) {
    const item = { applicationTimeZone: zone, applicationDeadlines: [date] };
    assert.equal(deadlineWindowOf(item, REFERENCE_DATE).closesAt, Date.parse(expected));
  }
});

test('事業や利用の最終日を申請期限と誤認しない', () => {
  for (const deadline of ['2027年3月31日までに実施・終了する事業', '2027年1月31日までの稽古利用', '2027年3月31日までの利用']) {
    assert.equal(deadlineWindowOf({ deadline }, REFERENCE_DATE), null);
  }
});

test('年を省略した締切は確認年に固定し、翌年の再生成で再開しない', () => {
  const closed = { deadline: '★受付中（2026年7月13日〜10月31日必着）', verified: '2026-10-01' };
  assert.equal(expiredDeadlineTimeOf(closed, '2027-01-01'), Date.UTC(2026, 9, 31));
  const winter = { deadline: '2026年12月15日〜1月12日必着', verified: '2026-12-14' };
  assert.equal(expiredDeadlineTimeOf(winter, '2027-01-01'), null);
  assert.equal(expiredDeadlineTimeOf(winter, '2027-01-13'), Date.UTC(2027, 0, 12));
});
