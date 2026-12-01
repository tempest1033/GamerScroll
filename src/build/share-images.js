'use strict';

// PNG files of the monthly pages' share pictures (their og:image; src/templates/helpers/rank-card.js renderRankShareSvg).
// sharp draws SVG text with the fonts fontconfig finds: in the build workflow, the Noto Sans CJK families of fonts-noto-cjk.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

// jobs: [{ file, svg }]
async function writeShareImages(jobs) {
  await Promise.all(jobs.map(async ({ file, svg }) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await sharp(Buffer.from(svg)).png().toFile(file);
  }));
}

module.exports = { writeShareImages };
