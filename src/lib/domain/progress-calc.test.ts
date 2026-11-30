import { describe, expect, it } from 'vitest';

import {
  isTestSchool,
  rankSchools,
  ratioPercent,
  schoolProgress,
  type RankingInput,
} from './progress-calc';

const school = (
  schoolName: string,
  lessonsPerClass: number[],
  classCount: number,
  studentCount: number,
  isOwn = false,
): RankingInput => ({ schoolName, lessonsPerClass, classCount, studentCount, isOwn });

describe('rankSchools', () => {
  it('returns an empty list for no schools', () => {
    expect(rankSchools([])).toEqual([]);
  });

  it('ranks by finished lessons first', () => {
    const ranked = rankSchools([school('A', [2], 1, 10), school('B', [5], 1, 10)]);
    expect(ranked.map((r) => [r.rank, r.schoolName])).toEqual([
      [1, 'B'],
      [2, 'A'],
    ]);
  });

  it('breaks lesson ties by class count, then student count', () => {
    const ranked = rankSchools([
      school('A', [3], 2, 50),
      school('B', [3], 3, 10),
      school('C', [3], 2, 80),
    ]);
    expect(ranked.map((r) => r.schoolName)).toEqual(['B', 'C', 'A']);
    expect(ranked.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('gives fully tied schools the same rank (1, 2, 2, 4)', () => {
    const ranked = rankSchools([
      school('D', [1], 1, 5),
      school('B', [4], 1, 5),
      school('C', [4], 1, 5),
      school('A', [9], 1, 5),
    ]);
    expect(ranked.map((r) => [r.rank, r.schoolName])).toEqual([
      [1, 'A'],
      [2, 'B'],
      [2, 'C'],
      [4, 'D'],
    ]);
  });

  it('keeps schools at 0% and ranks them last', () => {
    const ranked = rankSchools([school('Zero', [], 0, 0), school('Started', [1], 1, 3)]);
    expect(ranked.map((r) => [r.rank, r.schoolName, r.percent])).toEqual([
      [1, 'Started', 3],
      [2, 'Zero', 0],
    ]);
  });

  it('removes the test school and keeps the own flag', () => {
    const ranked = rankSchools([
      school('SMAN 10 Samarinda', [10, 10, 10], 3, 90),
      school('Mine', [2], 1, 30, true),
    ]);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ rank: 1, schoolName: 'Mine', isOwn: true, covered: 2 });
  });

  it('uses the same best-3-classes rule as the admin dashboard', () => {
    const [row] = rankSchools([school('A', [10, 10, 10, 10], 4, 100)]);
    expect(row).toMatchObject({ covered: 30, percent: 100, target: 30 });
  });
});

describe('schoolProgress', () => {
  it('is 0% for a school with no classes', () => {
    expect(schoolProgress([])).toEqual({
      covered: 0,
      target: 30,
      percent: 0,
      classesAtTarget: 0,
      achieved: false,
    });
  });

  it('counts lessons across up to 3 classes', () => {
    const p = schoolProgress([4, 2, 0]);
    expect(p.covered).toBe(6);
    expect(p.percent).toBe(20);
    expect(p.achieved).toBe(false);
  });

  it('caps each class at 10 lessons', () => {
    expect(schoolProgress([15]).covered).toBe(10);
  });

  it('uses only the 3 best classes', () => {
    const p = schoolProgress([10, 1, 10, 3, 10]);
    expect(p.covered).toBe(30);
    expect(p.percent).toBe(100);
    expect(p.classesAtTarget).toBe(3);
    expect(p.achieved).toBe(true);
  });

  it('does not reach the target with only 2 complete classes', () => {
    const p = schoolProgress([10, 10]);
    expect(p.covered).toBe(20);
    expect(p.percent).toBe(67);
    expect(p.achieved).toBe(false);
  });

  it('ignores invalid values', () => {
    expect(schoolProgress([-3, Number.NaN, 2.9]).covered).toBe(2);
  });
});

describe('isTestSchool', () => {
  it('matches the test school regardless of case and spacing', () => {
    expect(isTestSchool('SMAN 10 Samarinda')).toBe(true);
    expect(isTestSchool('  sman 10 samarinda ')).toBe(true);
    expect(isTestSchool('SMAN 1 Karawang')).toBe(false);
  });
});

describe('ratioPercent', () => {
  it('returns null when there is nothing to divide by', () => {
    expect(ratioPercent(0, 0)).toBeNull();
  });

  it('rounds the percentage', () => {
    expect(ratioPercent(2, 3)).toBe(67);
  });
});
