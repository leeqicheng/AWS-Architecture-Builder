import { describe, expect, it } from 'vitest';
import { bestPicture } from '../src/app/paste-picture.ts';

const files = (...types: string[]) => types.map((type) => ({ type }));

describe('choosing the picture to paste', () => {
  it('prefers PNG whatever the order offered', () => {
    const offered = files('image/bmp', 'image/jpeg', 'image/png');
    expect(bestPicture(offered)).toEqual({ file: offered[2], name: 'Pasted picture.png' });
  });

  it('names each type by its extension', () => {
    const names = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/bmp'].map((t) => bestPicture(files(t))?.name);
    expect(names).toEqual(['png', 'jpg', 'webp', 'gif', 'bmp'].map((x) => `Pasted picture.${x}`));
  });

  it('ignores files that are not pictures the browser can show', () => {
    expect(bestPicture(files('application/pdf', 'image/x-emf', 'image/tiff', 'text/html'))).toBeNull();
    expect(bestPicture([])).toBeNull();
  });
});
