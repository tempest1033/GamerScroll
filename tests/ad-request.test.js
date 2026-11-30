'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { adRequestBootstrap } = require('../src/templates/components/ad-request');

function makeNode({ tag = 'INS', classes = [], attrs = {}, style = {}, offsetParent = {}, rect = { width: 300, height: 250 }, parent = null } = {}) {
  const attrMap = new Map(Object.entries(attrs));
  const classSet = new Set(classes);
  const node = {
    tagName: tag,
    classList: { has: (c) => classSet.has(c), contains: (c) => classSet.has(c) },
    parentNode: parent,
    parentElement: parent,
    offsetParent,
    style,
    removed: false,
    getAttribute: (k) => (attrMap.has(k) ? attrMap.get(k) : null),
    setAttribute: (k, v) => attrMap.set(k, String(v)),
    removeAttribute: (k) => attrMap.delete(k),
    getBoundingClientRect: () => rect,
    matches: (sel) => {
      if (sel === 'ins.adsbygoogle[data-ad-slot]') {
        return node.tagName === 'INS' && node.classList.has('adsbygoogle') && attrMap.has('data-ad-slot');
      }
      if (sel === '.ad-card') return node.classList.has('ad-card');
      return false;
    },
    closest: (sel) => {
      let cur = node;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
  };
  return node;
}

function makeParent(classes = []) {
  const p = makeNode({ tag: 'DIV', classes, offsetParent: {} });
  p.removeChild = (child) => {
    child.removed = true;
    child.parentNode = null;
    child.parentElement = null;
  };
  return p;
}

test('__gsAdRequests leaves Google-owned fixed side rails and fullscreen rewarded ads untouched while cleaning hidden manual slots', () => {
  const body = makeParent(['page-home']);
  const visibleCard = makeParent(['ad-card', 'ad-card-responsive-home']);
  visibleCard.parentElement = body;
  visibleCard.parentNode = body;
  const hiddenCard = makeParent(['ad-card', 'ad-card-mobile-top']);
  hiddenCard.parentElement = body;
  hiddenCard.parentNode = body;
  hiddenCard.offsetParent = null;
  hiddenCard.style = { display: 'none', position: 'relative' };

  const sideRail = makeNode({
    classes: ['adsbygoogle', 'adsbygoogle-noablate'],
    style: { display: 'block', position: 'fixed' },
    offsetParent: null,
    rect: { width: 160, height: 604 },
    parent: body
  });
  const rewardedOverlay = makeNode({
    classes: ['adsbygoogle', 'adsbygoogle-noablate'],
    style: { display: 'block', position: 'fixed' },
    offsetParent: null,
    rect: { width: 1920, height: 1080 },
    parent: body
  });
  const hiddenManual = makeNode({
    classes: ['adsbygoogle'],
    attrs: { 'data-ad-slot': '5825162341' },
    style: { display: 'block', position: 'relative' },
    offsetParent: null,
    rect: { width: 0, height: 0 },
    parent: hiddenCard
  });
  const visibleManual = makeNode({
    classes: ['adsbygoogle'],
    attrs: { 'data-ad-slot': '6527917656' },
    style: { display: 'block', position: 'relative' },
    offsetParent: visibleCard,
    rect: { width: 970, height: 250 },
    parent: visibleCard
  });

  const pushed = [];
  const win = {
    adsbygoogle: { push: (x) => pushed.push(x) },
    getComputedStyle: (el) => el.style || { display: 'block', position: 'static' },
    document: { body }
  };
  win.window = win;
  vm.runInNewContext(adRequestBootstrap, win);

  const visible = win.__gsAdRequests.visibleAds([sideRail, rewardedOverlay, hiddenManual, visibleManual]);
  assert.equal(visible.length, 1);
  assert.strictEqual(visible[0], visibleManual);
  assert.equal(sideRail.removed, false, 'side rail must not be removed');
  assert.equal(rewardedOverlay.removed, false, 'rewarded fullscreen container must not be removed');
  assert.equal(hiddenManual.removed, true, 'hidden publisher manual slot is cleaned up');
  assert.equal(win.__gsAdRequests.push(sideRail), false, 'push rejects Google-owned side rail');
  assert.equal(win.__gsAdRequests.push(rewardedOverlay), false, 'push rejects Google-owned rewarded ad');
  assert.equal(win.__gsAdRequests.push(visibleManual), true, 'push accepts visible publisher manual slot');
  assert.equal(pushed.length, 1);
});
