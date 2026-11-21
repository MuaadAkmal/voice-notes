import { describe, expect, it } from 'vitest';
import { ExportFormatError, parseSavedCollections, parseSavedPosts, shortcodeFromUrl } from '../../../src/shared/reels/export';
import { item, itemEn } from './fixtures';

describe('parseSavedPosts', () => {
  it('reads link, caption, hashtags and owner by shape, in any label language', () => {
    const json = [
      item({ code: 'AAA', caption: 'Exercises for all pains❤️ #gym', tags: ['gym', 'fitness'], username: 'coach_k', name: 'Coach K', ts: 1795173627 }),
      itemEn({ code: 'BBB', caption: 'Piano 🎹', tags: [], username: 'kfir', name: 'Kfir Bar', ts: 1795000000 }),
    ];
    expect(parseSavedPosts(json)).toEqual([
      { shortcode: 'AAA', url: 'https://www.instagram.com/reel/AAA/', creator: 'coach_k', creatorName: 'Coach K', caption: 'Exercises for all pains❤️ #gym', hashtags: ['gym', 'fitness'], savedAt: 1795173627000 },
      { shortcode: 'BBB', url: 'https://www.instagram.com/reel/BBB/', creator: 'kfir', creatorName: 'Kfir Bar', caption: 'Piano 🎹', hashtags: [], savedAt: 1795000000000 },
    ]);
  });

  it('accepts /p/ links, a missing owner and an empty caption', () => {
    const [r] = parseSavedPosts([item({ code: 'CCC', kind: 'p', noOwner: true })]);
    expect(r).toMatchObject({ shortcode: 'CCC', url: 'https://www.instagram.com/p/CCC/', creator: '', creatorName: '', caption: '' });
  });

  it('keeps the first of duplicate shortcodes', () => {
    const out = parseSavedPosts([item({ code: 'AAA', caption: 'first' }), item({ code: 'AAA', caption: 'second' })]);
    expect(out.map((r) => r.caption)).toEqual(['first']);
  });

  it('skips items without a link', () => {
    expect(parseSavedPosts([item({ code: 'X', noLink: true }), item({ code: 'DDD' })]).map((r) => r.shortcode)).toEqual(['DDD']);
  });

  it('throws ExportFormatError when no item has a link', () => {
    expect(() => parseSavedPosts([item({ code: 'X', noLink: true })])).toThrow(ExportFormatError);
    expect(() => parseSavedPosts([])).toThrow(ExportFormatError);
  });

  it('throws ExportFormatError for a non-array', () => {
    expect(() => parseSavedPosts({ saved_saved_media: [] })).toThrow(ExportFormatError);
  });
});

describe('shortcodeFromUrl', () => {
  it('reads /reel/ and /p/ links only', () => {
    expect(shortcodeFromUrl('https://www.instagram.com/reel/De7CMi-D5oU/')).toBe('De7CMi-D5oU');
    expect(shortcodeFromUrl('https://www.instagram.com/p/Dc_9p4/?igsh=x')).toBe('Dc_9p4');
    expect(shortcodeFromUrl('https://www.instagram.com/kfirbarpiano/')).toBeNull();
    expect(shortcodeFromUrl('https://example.com/reel/AAA/')).toBeNull();
  });
});

describe('parseSavedCollections', () => {
  it('returns an empty map for junk', () => {
    expect(parseSavedCollections({ x: 1 }).size).toBe(0);
    expect(parseSavedCollections(null).size).toBe(0);
  });

  it('maps shortcodes to the collection header before them', () => {
    const json = {
      saved_saved_collections: [
        { string_map_data: { Name: { value: 'Gym stuff' } } },
        { string_map_data: { Name: { value: 'coach_k', href: 'https://www.instagram.com/reel/AAA/' } } },
        { string_map_data: { Name: { value: 'Football' } } },
        { string_map_data: { Name: { value: 'x', href: 'https://www.instagram.com/reel/AAA/' } } },
        { string_map_data: { Name: { value: 'y', href: 'https://www.instagram.com/p/BBB/' } } },
      ],
    };
    expect(parseSavedCollections(json)).toEqual(new Map([['AAA', ['Gym stuff', 'Football']], ['BBB', ['Football']]]));
  });
});
