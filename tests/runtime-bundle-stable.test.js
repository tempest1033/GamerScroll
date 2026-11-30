'use strict';
// A data deploy changes the search index, never the runtime bundle: a bundle that embedded the index version got a new
// ?v= URL on every deploy, and crawlers spent their visits re-downloading the same script.
const test = require('node:test');
const assert = require('node:assert/strict');
const layout = require('../src/templates/layout');

test('the runtime bundle is the same for any search index version, which the page carries instead', () => {
  layout.setSearchIndexVersion('aaaa1111');
  const first = layout.buildLayoutRuntimeBundle();
  const firstPage = layout.wrapWithLayout('<h1>x</h1>', { currentPage: 'rankings' });
  layout.setSearchIndexVersion('bbbb2222');
  const second = layout.buildLayoutRuntimeBundle();
  const secondPage = layout.wrapWithLayout('<h1>x</h1>', { currentPage: 'rankings' });

  assert.equal(second, first);
  assert.match(firstPage, /<html[^>]* data-si="aaaa1111"/);
  assert.match(secondPage, /<html[^>]* data-si="bbbb2222"/);
});
