/* ============================================================
   Splash — تحكم بسيط
   Splash.show({ name, tagline, brand, minDuration })  → Promise
   Splash.hide()                                       → Promise
   الاستخدام التلقائي: <div id="app-splash" data-name="..." data-brand="#4C7BF3">
   ============================================================ */
(function (w, d) {
  var MIN = 1600;

  function q(sel, root) { return (root || d).querySelector(sel); }

  var TPL =
    '<div class="splash__stage">' +
      '<div class="splash__glow"></div>' +
      '<div class="splash__ripple"></div><div class="splash__ripple"></div><div class="splash__ripple"></div>' +
      '<div class="splash__goo">' +
        '<div class="splash__blob"><i class="splash__tail"></i>' +
          '<span class="splash__dots"><i></i><i></i><i></i></span>' +
        '</div>' +
        '<div class="splash__drop"></div>' +
      '</div>' +
    '</div>' +
    '<div class="splash__text"><div class="splash__name"></div><div class="splash__tag"></div></div>' +
    '<div class="splash__bar"><i></i></div>' +
    '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>' +
      '<filter id="splash-goo"><feGaussianBlur in="SourceGraphic" stdDeviation="11" result="b"/>' +
      '<feColorMatrix in="b" mode="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 20 -8" result="g"/>' +
      '<feBlend in="SourceGraphic" in2="g"/></filter></defs></svg>';

  function build(opts) {
    opts = opts || {};
    var el = q('#app-splash');
    if (!el) {
      el = d.createElement('div');
      el.id = 'app-splash';
      el.className = 'splash';
      d.body.appendChild(el);
    }
    if (!el.querySelector('.splash__stage')) el.innerHTML = TPL;
    var name = opts.name || el.getAttribute('data-name') || 'اسم التطبيق';
    var tag = opts.tagline || el.getAttribute('data-tagline') || 'رسايلك كلها في مكان واحد';
    var brand = opts.brand || el.getAttribute('data-brand');
    q('.splash__name', el).textContent = name;
    q('.splash__tag', el).textContent = tag;
    if (brand) el.style.setProperty('--splash-brand', brand);
    if (opts.minDuration) MIN = opts.minDuration;
    return el;
  }

  var startedAt = 0, current = null, done = null;

  function show(opts) {
    current = build(opts);
    current.classList.remove('is-hiding');
    current.style.display = '';
    // إعادة تشغيل الأنيميشن لو اتنده أكتر من مرة
    var clones = current.querySelectorAll('.splash__drop,.splash__blob,.splash__tail,.splash__dots i,.splash__name,.splash__tag,.splash__bar i,.splash__glow,.splash__ripple');
    Array.prototype.forEach.call(clones, function (n) {
      n.style.animation = 'none';
      void n.offsetWidth;
      n.style.animation = '';
    });
    startedAt = Date.now();
    done = new Promise(function (res) { current.__resolve = res; });
    return done;
  }

  function hide() {
    if (!current) return Promise.resolve();
    var wait = Math.max(0, MIN - (Date.now() - startedAt));
    return new Promise(function (res) {
      setTimeout(function () {
        current.classList.add('is-hiding');
        setTimeout(function () {
          if (current && current.parentNode) current.parentNode.removeChild(current);
          current = null;
          if (done && current && current.__resolve) current.__resolve();
          res();
        }, 280);
      }, wait);
    });
  }

  w.Splash = { show: show, hide: hide };

  // تشغيل تلقائي لو العنصر موجود في الصفحة
  d.addEventListener('DOMContentLoaded', function () {
    if (q('#app-splash')) { show({}); }
  });
})(window, document);
