/*
 * The body of the text recognition worker. It is not imported as a module: src/app/ocr.ts puts the
 * verified tesseract.js-core script in front of this text and starts both as one blob: worker, so the
 * worker never loads anything by address. Everything it needs arrives in one message.
 */
/* global TesseractCore */
self.onmessage = async (e) => {
  const { wasm, language, width, height, rgba, pageMode } = e.data;
  try {
    const stage = (status, progress) => self.postMessage({ type: 'progress', status, progress });
    stage('starting', 0);
    const unzipped = new Response(new Blob([language]).stream().pipeThrough(new DecompressionStream('gzip')));
    const model = new Uint8Array(await unzipped.arrayBuffer());
    const core = await TesseractCore({
      wasmBinary: wasm,
      // Tesseract reports 30 to 100 while it reads.
      TesseractProgress: (percent) => stage('reading', Math.min(1, Math.max(0, (percent - 30) / 70))),
      print: () => {},
      printErr: () => {},
    });
    core.FS.writeFile('eng.traineddata', model);
    const api = new core.TessBaseAPI();
    if (api.Init(null, 'eng', 1) === -1) throw new Error('The text recognition data could not be loaded.');
    // Sparse text (11) unless asked: words are scattered over a diagram, not set out in columns.
    api.SetVariable('tessedit_pageseg_mode', String(pageMode || 11));
    api.SetVariable('user_defined_dpi', '96');
    // A grey PGM picture: the simplest format the library reads. Transparent parts count as white.
    const header = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
    const pgm = new Uint8Array(header.length + width * height);
    pgm.set(header);
    for (let i = 0, o = header.length; i < width * height; i++, o++) {
      const a = rgba[4 * i + 3] / 255;
      const grey = 0.299 * rgba[4 * i] + 0.587 * rgba[4 * i + 1] + 0.114 * rgba[4 * i + 2];
      pgm[o] = Math.round(grey * a + 255 * (1 - a));
    }
    core.FS.writeFile('/input', pgm);
    if (api.SetImageFile(1, 0) === 1) throw new Error('The picture could not be read.');
    api.Recognize(null);
    const tsv = api.GetTSVText();
    api.End();
    self.postMessage({ type: 'done', tsv });
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
};
