import { expect, it } from 'vitest';
import { reelPageBody, reelPageTitle } from '../../../src/shared/reels/page';

it('titles the page with the caption’s first line, hashtags left out', () => {
  expect(reelPageTitle({ caption: 'Easy pasta in 10 minutes #food #quick\nmore text', creator: 'chef' })).toBe('Easy pasta in 10 minutes');
  expect(reelPageTitle({ caption: '#food #quick\n\nThe real first line', creator: 'chef' })).toBe('The real first line');
});

it('cuts a long first line at a word, and falls back to who posted it', () => {
  const long = 'This is a very long caption line that keeps going well past the sixty characters a title should have';
  const title = reelPageTitle({ caption: long, creator: '' });
  expect(title.length).toBeLessThanOrEqual(61);
  expect(title.endsWith('…')).toBe(true);
  expect(long.startsWith(title.slice(0, -1))).toBe(true);
  expect(reelPageTitle({ caption: '#only #tags', creator: 'chef' })).toBe('Reel by @chef');
  expect(reelPageTitle({ caption: '', creator: '' })).toBe('Saved reel');
});

it('lays out who posted it, the link, the caption quoted and the transcript', () => {
  const body = reelPageBody({
    url: 'https://www.instagram.com/reel/AAA01/',
    creator: 'chef',
    creatorName: 'The Chef',
    caption: 'Easy pasta\nSave it',
    transcript: 'Boil the water first.',
  });
  expect(body).toBe(
    '[@chef](https://www.instagram.com/chef/) · The Chef\n\n[Open on Instagram](https://www.instagram.com/reel/AAA01/)\n\n' +
      '> Easy pasta\n> Save it\n\n## Transcript\n\nBoil the water first.\n',
  );
});

it('says when nothing was said, and leaves the transcript out when there is none', () => {
  const base = { url: 'https://www.instagram.com/reel/AAA01/', creator: '', creatorName: '', caption: '' };
  expect(reelPageBody({ ...base, transcript: '' })).toBe('[Open on Instagram](https://www.instagram.com/reel/AAA01/)\n\n## Transcript\n\n_No speech._\n');
  expect(reelPageBody({ ...base, transcript: null })).toBe('[Open on Instagram](https://www.instagram.com/reel/AAA01/)\n');
});
