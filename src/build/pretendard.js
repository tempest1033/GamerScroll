'use strict';

// Pretendard web font, dynamic subset: a page downloads only the woff2 chunks for the characters it uses.
// The versioned folder changes only when the package does, so long-cached /assets/ files never go stale.
const PRETENDARD_DIR = `pretendard-${require('pretendard/package.json').version}`;
const PRETENDARD_CSS_HREF = `/assets/${PRETENDARD_DIR}/pretendard.css`;

module.exports = { PRETENDARD_DIR, PRETENDARD_CSS_HREF };
