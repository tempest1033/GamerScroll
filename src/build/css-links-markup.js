'use strict';

// css-links.js(정적 빌드)와 css-links-lite.js(Workers 번들)가 함께 쓰므로 의존성이 없어야 한다.
const escapeAttr = value => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

// 전체 CSS 파일은 첫 화면을 인라인 CSS로 그린 뒤, 광고 스크립트와 대역폭을 나눠 쓰지 않도록
// 페이지 load 또는 첫 조작(터치·키 입력·포커스) 중 먼저 오는 때에 받는다.
// 각 인라인 CSS 바로 뒤에 넣어 지금과 같은 캐스케이드 순서를 지킨다.
// deferred-css-pending(전환 효과 잠금)은 CSS가 다 오거나 3.2초가 지나면 푼다.
// 인라인 CSS와 한 묶음으로 출력해, 다시 생성되지 않은 docs 페이지도 CSS 링크 재작성 때 로더를 함께 받는다.
const deferredCssLoaderScript = `<script data-css-loader>
    (function() {
      var root = document.documentElement;
      var started = false;
      function unlock() { root.classList.remove('deferred-css-pending'); }
      setTimeout(unlock, 3200);
      function start() {
        if (started) return;
        started = true;
        var styles = document.querySelectorAll('style[data-layout-css]');
        var pending = styles.length;
        if (!pending) return unlock();
        [].forEach.call(styles, function(style) {
          var link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = style.getAttribute('data-layout-css');
          link.onload = link.onerror = function() { if (--pending === 0) unlock(); };
          style.parentNode.insertBefore(link, style.nextSibling);
        });
      }
      window.addEventListener('load', start);
      ['pointerdown', 'keydown', 'focusin'].forEach(function(type) {
        window.addEventListener(type, start, { capture: true, once: true, passive: true });
      });
    })();
  </script>`;

// cssFor(file): 그 파일 대신 인라인할 페이지 CSS, 없으면(null·undefined) 일반 stylesheet 링크로 낸다.
function renderCssMarkup(cssFiles, cssFor) {
  const files = [...new Set(cssFiles.map(file => String(file || '').trim()).filter(Boolean))];
  if (!files.length) files.push('/styles-core.css');
  let inlined = false;
  const links = files.map((file) => {
    const href = escapeAttr(file);
    const link = `<link rel="stylesheet" href="${href}">`;
    const css = cssFor(file);
    if (css == null) return link;
    inlined = true;
    return `<style data-layout-css="${href}">${css}</style>
  <noscript>${link}</noscript>`;
  });
  if (inlined) links.push(deferredCssLoaderScript);
  else if (files.length > 1) links.push(`<script data-css-loader>document.documentElement.classList.remove('deferred-css-pending');</script>`);
  return links.join('\n  ');
}

module.exports = { renderCssMarkup };
