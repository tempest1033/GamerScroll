// Shared request guards for parser-time top ads and the deferred ad runtime.
const adRequestBootstrap = `
(function() {
  if (window.__gsAdRequests) return;
  var MANUAL_AD_SELECTOR = 'ins.adsbygoogle[data-ad-slot]';
  function isManualSlot(ad) {
    return !!(ad && ad.matches && ad.matches(MANUAL_AD_SELECTOR) && ad.closest && ad.closest('.ad-card'));
  }
  function isHidden(ad) {
    if (!ad) return true;
    var node = ad;
    while (node && node !== document.body) {
      var cs = window.getComputedStyle ? getComputedStyle(node) : null;
      if (cs && cs.display === 'none') return true;
      if (node.offsetParent === null && (!cs || cs.position !== 'fixed')) return true;
      node = node.parentElement;
    }
    return false;
  }
  function visibleAds(ads) {
    var visible = [];
    for (var i = 0; i < ads.length; i++) {
      var ad = ads[i];
      if (!isManualSlot(ad)) continue;
      if (isHidden(ad)) {
        // AdSense consumes the first unprocessed ins in DOM order, even if hidden.
        if (!ad.getAttribute('data-gs-ad-pushed') &&
            !ad.getAttribute('data-adsbygoogle-status') && ad.parentNode) {
          ad.parentNode.removeChild(ad);
        }
      } else {
        visible.push(ad);
      }
    }
    return visible;
  }
  function push(ad) {
    if (!isManualSlot(ad) || document.body.classList.contains('ads-disabled')) return false;
    if (ad.getAttribute('data-gs-ad-pushed') === '1') return true;
    if (ad.getAttribute('data-adsbygoogle-status') || ad.getAttribute('data-ad-status')) {
      ad.setAttribute('data-gs-ad-pushed', '1');
      return true;
    }
    if (isHidden(ad)) return false;
    var rect = ad.getBoundingClientRect();
    if (rect.width <= 0) return false;
    ad.setAttribute('data-gs-ad-pushed', '1');
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
      return true;
    } catch (e) {
      ad.removeAttribute('data-gs-ad-pushed');
      return false;
    }
  }
  window.__gsAdRequests = { isHidden: isHidden, isManualSlot: isManualSlot, visibleAds: visibleAds, push: push };
})();`;

const earlyTopAdScript = `<script>
${adRequestBootstrap}
(function() {
  if (window.__gsEarlyTopAdRequested || document.body.classList.contains('ads-disabled')) return;
  var ads = window.__gsAdRequests.visibleAds(document.querySelectorAll('.ad-card ins.adsbygoogle[data-ad-slot]'));
  var ad = ads[0];
  if (!ad || !ad.closest('.ad-card-responsive-home, .ad-card-mobile-top')) return;
  if (window.__gsAdRequests.push(ad)) {
    window.__gsEarlyTopAdRequested = true;
    if (window.performance && performance.mark) performance.mark('gs-top-ad-request');
  }
})();
</script>`;

module.exports = { adRequestBootstrap, earlyTopAdScript };
