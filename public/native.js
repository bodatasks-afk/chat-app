/* جسر الكاباسيتور: بيشتغل بس جوه تطبيق أندرويد، وعلى الويب مبيعملش حاجة */
(function () {
  var C = window.Capacitor;
  if (!C || typeof C.isNativePlatform !== 'function' || !C.isNativePlatform()) return;
  var P = C.Plugins || {};
  var isAndroid = C.getPlatform && C.getPlatform() === 'android';

  function safe(fn) { try { return fn(); } catch (e) { } }

  /* شريط الحالة */
  safe(function () {
    if (!P.StatusBar) return;
    P.StatusBar.setStyle({ style: 'DARK' });
    P.StatusBar.setBackgroundColor({ color: '#0B0F2E' });
    P.StatusBar.setOverlaysWebView({ overlay: false });
  });

  /* الكيبورد */
  safe(function () {
    if (!P.Keyboard) return;
    P.Keyboard.setResizeMode({ mode: 'body' });
    P.Keyboard.addListener('keyboardWillShow', function () { document.body.classList.add('kb-open'); });
    P.Keyboard.addListener('keyboardWillHide', function () { document.body.classList.remove('kb-open'); });
  });

  /* زرار الرجوع */
  safe(function () {
    if (!P.App) return;
    P.App.addListener('backButton', function () {
      var sheet = document.getElementById('sheet');
      var modal = document.getElementById('modal');
      if (modal && !modal.classList.contains('hidden')) { modal.classList.add('hidden'); return; }
      if (sheet && !sheet.classList.contains('hidden')) { sheet.classList.add('hidden'); return; }
      if (history.length > 1) history.back();
      else P.App.exitApp();
    });
  });

  /* الشبكة: بنحوّل أحداث كاباسيتور لنفس أحداث المتصفح اللي التطبيق بيسمعها */
  safe(function () {
    if (!P.Network) return;
    P.Network.addListener('networkStatusChange', function (st) {
      window.dispatchEvent(new Event(st.connected ? 'online' : 'offline'));
    });
  });

  /* اهتزاز خفيف عند الإرسال */
  window.__nativeHaptic = function (kind) {
    safe(function () {
      if (!P.Haptics) return;
      if (kind === 'heavy') P.Haptics.impact({ style: 'HEAVY' });
      else P.Haptics.impact({ style: 'LIGHT' });
    });
  };

  /* مشاركة */
  window.__nativeShare = function (opts) {
    return new Promise(function (resolve) {
      safe(function () {
        if (!P.Share) return resolve(false);
        P.Share.share(opts).then(function () { resolve(true); }).catch(function () { resolve(false); });
      });
    });
  };

  /* كاميرا/معرض */
  window.__nativePickPhoto = function (source) {
    return new Promise(function (resolve) {
      safe(function () {
        if (!P.Camera) return resolve(null);
        P.Camera.getPhoto({ quality: 80, resultType: 'dataUrl', source: source === 'camera' ? 'CAMERA' : 'PHOTOS' })
          .then(function (photo) {
            var bin = atob(photo.dataUrl.split(',')[1]);
            var arr = new Uint8Array(bin.length);
            for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
            resolve(new File([arr], 'photo-' + Date.now() + '.jpeg', { type: 'image/jpeg' }));
          }).catch(function () { resolve(null); });
      });
    });
  };

  document.documentElement.classList.add('is-native');
  if (isAndroid) document.documentElement.classList.add('is-android');
})();
