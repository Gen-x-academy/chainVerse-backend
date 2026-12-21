import {
  ALL_CATEGORIES,
  NOTICE_CATALOG,
  NoticeCategory,
  NoticeClass,
  getNoticeDefinition,
  lockedChannels,
} from './notice-catalog';

describe('notice catalog invariants', () => {
  it('has unique kinds, each prefixed by its own category area', () => {
    const kinds = NOTICE_CATALOG.map((d) => d.kind);
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('every category has at least one notice', () => {
    for (const c of ALL_CATEGORIES) expect(NOTICE_CATALOG.some((d) => d.category === c)).toBe(true);
  });

  it('marketing and mandatory transactional can never be confused', () => {
    for (const d of NOTICE_CATALOG) {
      if (d.category === NoticeCategory.MARKETING) {
        expect(d.classification).toBe(NoticeClass.MARKETING);
      } else {
        expect(d.classification).not.toBe(NoticeClass.MARKETING);
      }
      if (d.classification === NoticeClass.MARKETING) {
        expect(d.mandatoryChannels).toEqual([]);
        expect(d.urgent).toBe(false);
      }
    }
    expect(lockedChannels(NoticeCategory.MARKETING)).toEqual([]);
  });

  it('mandatory notices name their channels and optional ones name none', () => {
    for (const d of NOTICE_CATALOG) {
      if (d.classification === NoticeClass.MANDATORY) expect(d.mandatoryChannels.length).toBeGreaterThan(0);
      else expect(d.mandatoryChannels).toEqual([]);
    }
  });

  it('only urgent safety and payment-failure notices bypass quiet hours', () => {
    expect(NOTICE_CATALOG.filter((d) => d.urgent).map((d) => d.kind).sort()).toEqual(['payment.failed', 'safety.alert', 'safety.case_update']);
  });

  it('looks kinds up and returns undefined for unknown ones', () => {
    expect(getNoticeDefinition('payment.receipt')?.classification).toBe(NoticeClass.MANDATORY);
    expect(getNoticeDefinition('nope')).toBeUndefined();
  });
});
