// A control that only takes you to a list is the list icon, named in its
// tooltip and for screen readers, so the card keeps its width for what it
// shows. The last shot card uses the room to say which bean the shot was.

var LIST_BTNS = [
  { sel: '#carouselCard .cc-actions .list-btn', key: 'profileList', fn: 'openEditPage' },
  { sel: '#beanInfo .bean-edit', key: 'beanChange', fn: 'openBeanModal' },
  { sel: '.ls-acts .list-btn:not(.ls-graph)', key: 'shotLog', fn: 'openShotLog' }
];
function liWait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }

test('the list openers are one list icon, named but not spelled out', function (T) {
  LIST_BTNS.forEach(function (c) {
    var b = T.el(c.sel);
    T.ok(!!b, c.sel + ' exists');
    if (!b) return;
    T.eq(b.textContent.trim(), '', c.key + ': no text');
    T.ok(!!b.querySelector('svg.ico-list'), c.key + ': the list icon');
    T.eq(b.getAttribute('aria-label'), t(c.key), c.key + ': named for screen readers');
    T.eq(b.title, t(c.key), c.key + ': and in its tooltip');
    if (b.offsetParent) T.ok(T.box(b).width >= 35.5 && T.box(b).height >= 35.5, c.key + ': a full touch target');
  });
});

test('each list icon opens its list', function (T) {
  LIST_BTNS.forEach(function (c) {
    var b = T.el(c.sel); if (!b) return;
    var was = window[c.fn], n = 0;
    window[c.fn] = function () { n++; };
    try { b.click(); } finally { window[c.fn] = was; }
    T.eq(n, 1, c.key + ' opens ' + c.fn);
  });
});

test('the names follow the language', function (T) {
  var lang = prefs.lang;
  try {
    ['en', 'ko'].forEach(function (lg) {
      setLang(lg);
      LIST_BTNS.forEach(function (c) {
        var b = T.el(c.sel); if (!b) return;
        T.eq(b.getAttribute('aria-label'), I18N[lg][c.key], lg + ': ' + c.key);
      });
    });
  } finally { setLang(lang); }
});

function withLastShot(ctx, run) {
  var was = api, shot = { id: 'li-shot', timestamp: new Date().toISOString(), createdAt: new Date().toISOString(),
    annotations: {}, workflow: { profile: { title: 'Default/Classic Italian' }, context: ctx } };
  api = function (m, path) {
    if (m === 'GET' && /^\/api\/v1\/shots\?limit=/.test(path)) return Promise.resolve({ items: [shot] });
    if (m === 'GET' && path === '/api/v1/shots/li-shot') return Promise.resolve(shot);
    return Promise.resolve(null);
  };
  loadFree('lastshot');
  loadLastShot();
  function done() { api = was; loadFree('lastshot'); loadLastShot(); }
  return liWait(60).then(run).then(done, function (e) { done(); throw e; });
}

test('the last shot card says which bean it was', function (T) {
  return withLastShot({ coffeeName: 'Esmeralda Geisha', coffeeRoaster: 'Momos', targetDoseWeight: 18, targetYield: 36 }, function () {
    var b = T.el('#lsBean');
    T.ok(!!b && !b.hidden && b.offsetParent !== null, 'a bean line');
    T.eq(T.el('#lsProfile').textContent.indexOf(t('lastShotT')), -1, 'no card title');
    T.ok(b.textContent.indexOf('Esmeralda Geisha') >= 0, 'the coffee: ' + b.textContent);
    T.ok(b.textContent.indexOf('Momos') > b.textContent.indexOf('Esmeralda Geisha'), 'then the roaster');
    T.ok(b.title.indexOf('Esmeralda Geisha') >= 0 && b.title.indexOf('Momos') >= 0, 'whole in the tooltip');
  });
});

test('the profile and the bean are two lines, and the card does not grow', function (T) {
  var plain;
  return withLastShot({ targetDoseWeight: 18, targetYield: 36 }, function () {
    plain = T.box(T.el('.lastshot-card')).height;
    T.eq(T.el('#lsProfile').textContent, 'Classic Italian', 'the profile, without "last shot"');
  }).then(function () {
    return withLastShot({ coffeeName: 'Panama Hacienda La Esmeralda Geisha Washed Lot 7 Mario San Jose', coffeeRoaster: 'A Very Long Roastery Name Coffee Lab' }, function () {
      var b = T.box(T.el('#lsBean')), prof = T.box(T.el('#lsProfile')), card = T.box(T.el('.lastshot-card'));
      T.ok(b.top >= prof.bottom - 1, 'the bean under the profile');
      T.near(b.left, prof.left, 1, 'lined up with it');
      T.atMost(Math.round(b.height), 20, 'one line');
      T.ok(T.box(T.el('.ls-head .ls-acts')).top < prof.bottom, 'the links stay on the profile line');
      T.ok(b.right <= card.right + 1, 'inside the card');
      T.near(card.height, plain, 1, 'the card is as tall as without a bean');
      T.ok(prof.width >= 100, 'the profile keeps room: ' + Math.round(prof.width));
    });
  });
});

test('the graph button is an icon that says what the next press does', function (T) {
  var b = T.el('#lsGraphBtn');
  T.eq(b.getAttribute('aria-label'), t(chartReviewing ? 'backToLive' : 'viewGraph'), 'named');
  T.ok(T.box(b).width >= 35.5, 'a full touch target');
});

test('a shot without a bean has no bean line', function (T) {
  return withLastShot({ targetDoseWeight: 18, targetYield: 36 }, function () {
    T.ok(T.el('#lsBean').hidden, 'hidden');
  });
});
