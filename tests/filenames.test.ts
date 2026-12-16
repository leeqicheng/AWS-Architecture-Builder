import { describe, expect, it } from 'vitest';
import { safeFileName, saveFileName, stripExtension } from '../src/app/filenames.ts';

describe('save file names', () => {
  it('saves under the name the diagram was opened from', () => {
    expect(saveFileName('My Team Diagram.json', 'Untitled')).toBe('My Team Diagram.json');
    expect(saveFileName('payments v2.awsarch.json', 'Untitled')).toBe('payments v2.awsarch.json');
    expect(saveFileName('Legacy.JSON', 'x')).toBe('Legacy.JSON');
  });

  it('keeps the name of a draw.io file or picture, as a diagram file', () => {
    expect(saveFileName('aws-sample.drawio', 'x')).toBe('aws-sample.awsarch.json');
    expect(saveFileName('whiteboard.drawio.png', 'x')).toBe('whiteboard.drawio.awsarch.json');
    expect(saveFileName('scan.jpg', 'x')).toBe('scan.awsarch.json');
  });

  it('uses the diagram name when nothing was opened', () => {
    expect(saveFileName(undefined, 'Payments')).toBe('Payments.awsarch.json');
  });

  it('drops folders and characters Windows does not allow', () => {
    expect(safeFileName('C:\\\\work\\\\a:b?.json')).toBe('ab.json');
    expect(safeFileName('../x/y.json')).toBe('y.json');
  });

  it('strips one extension for exports', () => {
    expect(stripExtension('a.b.awsarch.json')).toBe('a.b');
    expect(stripExtension('My Team Diagram.json')).toBe('My Team Diagram');
    expect(stripExtension('.json')).toBe('diagram');
  });
});
