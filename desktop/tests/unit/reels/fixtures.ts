// Hand-made Instagram export items in the verified saved_posts.json shape (see the reels spec). Never real data.

/** Meta writes UTF-8 bytes as Latin-1 escapes; do the same so the parser has to undo it. */
const mojibake = (s: string) => Buffer.from(s, 'utf8').toString('latin1');

type Labels = { caption: string; hashtags: string; owners: string; name: string; username: string; partners: string };
const KANNADA: Labels = {
  caption: 'ಶೀರ್ಷಿಕೆ',
  hashtags: 'ಹ್ಯಾಶ್‌ಟ್ಯಾಗ್‌ಗಳು',
  owners: 'ಮಾಲೀಕರು',
  name: 'ಹೆಸರು',
  username: 'ಬಳಕೆದಾರರ ಹೆಸರು',
  partners: 'ಬ್ರ್ಯಾಂಡ್ ಪಾಲುದಾರರು',
};
const ENGLISH: Labels = { caption: 'Caption', hashtags: 'Hashtags', owners: 'Owners', name: 'Name', username: 'Username', partners: 'Brand partners' };

export type ItemOpts = {
  code: string;
  kind?: 'reel' | 'p';
  caption?: string;
  tags?: string[];
  username?: string;
  name?: string;
  ts?: number;
  noOwner?: boolean;
  noLink?: boolean;
};

function build(o: ItemOpts, l: Labels) {
  const m = (s: string) => mojibake(s);
  const url = `https://www.instagram.com/${o.kind ?? 'reel'}/${o.code}/`;
  const values: unknown[] = [];
  if (!o.noLink) values.push({ label: 'URL', value: url, href: url });
  values.push({ label: m(l.caption), value: m(o.caption ?? '') }, { label: m(l.caption), value: '' });
  values.push({ dict: (o.tags ?? []).map((t) => ({ dict: [{ label: m(l.name), value: m(t) }], title: '' })), title: m(l.hashtags) });
  if (!o.noOwner)
    values.push({
      dict: [
        {
          dict: [
            { label: 'URL', value: 'https://example.com/bio' },
            { label: m(l.name), value: m(o.name ?? '') },
            { label: m(l.username), value: m(o.username ?? '') },
          ],
          title: '',
        },
      ],
      title: m(l.owners),
    });
  values.push({ dict: [], title: m(l.partners) });
  return { timestamp: o.ts ?? 1795000000, media: [], label_values: values };
}

export const item = (o: ItemOpts) => build(o, KANNADA);
export const itemEn = (o: ItemOpts) => build(o, ENGLISH);
