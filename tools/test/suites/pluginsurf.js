// A plugin can put a line under the brew temperature and open its own page
// over the dashboard, through the same declarative `skin` answer Streamline
// reads. Auto Flow Calibration 2 uses it for the multiplier, and its status
// changed shape, so the profile editor and the machine calibration pane read
// both the 1.x and the 2.x status.

var PS_ID = 'auto-flow-cal.reaplugin';
function psPlugin(extra) {
  var p = { id: PS_ID, name: 'Auto Flow Calibration', version: '2.0.4', loaded: true,
    api: [{ id: 'status', type: 'http' }, { id: 'skin', type: 'http' }, { id: 'ui', type: 'http' },
          { id: 'changed', type: 'websocket' }] };
  Object.keys(extra || {}).forEach(function (k) { p[k] = extra[k]; });
  return p;
}
function psAnswer(over) {
  var a = { version: 1,
    surfaces: [{ id: 'flow-calibration', kind: 'tile-line', tile: 'temperature', text: '×0.835',
      title: 'Flow calibration', active: true,
      action: { type: 'open', view: 'calibration', presentation: 'overlay', fit: true, closeOnShot: true } }],
    live: { endpoint: 'changed' },
    settingsOpen: { type: 'open', view: 'settings', presentation: 'overlay', fit: true } };
  Object.keys(over || {}).forEach(function (k) { a[k] = over[k]; });
  return a;
}
function afcV2(over) {
  var s = { plugin: { id: PS_ID, version: '2.0.4' }, enabled: true, ready: true, stopped: false,
    calibrationWritesAllowed: true, expectedSerial: 'mock-de1', held: null, pending: null,
    unresolvedIntent: null, recovery: null,
    profile: { key: 'p:x', title: 'Filter 3', mode: 'manual', manualValue: 2, rememberedManual: 2 },
    machines: { 's:mock-de1': { baseline: 1, expected: 2,
      programs: { 'p:{"steps":[],"title":"D-Flow","version":"2"}': { target: 0.9, applied: 0.912 } },
      overrides: { 't:Filter 3': 2 }, manual: { 't:Filter 3': 2 } } } };
  Object.keys(over || {}).forEach(function (k) { s[k] = over[k]; });
  return s;
}
function psWait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }

// A gateway with the given plugin list and answers, put back afterwards.
function withPlugins(plugins, answers, run) {
  var was = { api: api, prof: document.getElementById('tempProf').className,
    stop: document.getElementById('stopCell').hidden, afc: _afc };
  var reads = [];
  api = function (m, path) {
    reads.push(m + ' ' + path);
    if (m === 'GET' && path === '/api/v1/plugins') return Promise.resolve(plugins);
    var sk = /^\/api\/v1\/plugins\/([^/]+)\/(skin|status)$/.exec(path);
    if (m === 'GET' && sk) {
      var a = answers[sk[2] + ':' + decodeURIComponent(sk[1])];
      if (a === undefined || a instanceof Error) return Promise.reject(a || new Error('HTTP 404'));
      return Promise.resolve(a);
    }
    return Promise.resolve(null);
  };
  function done() {
    if (_plOv) closePluginPage();
    psStopLive();
    api = was.api; _afc = was.afc;
    document.getElementById('tempProf').className = was.prof;
    document.getElementById('stopCell').hidden = was.stop;
    _ps.order = []; _ps.by = {}; _ps.meta = {};
    renderPluginTiles();
  }
  return Promise.resolve().then(function () { return run(reads); })
    .then(done, function (e) { done(); throw e; });
}
function freeRow() {
  document.getElementById('stopCell').hidden = true;
  document.getElementById('tempProf').classList.add('off');
}
function cell() { return document.getElementById('plgTempCell'); }

test('the answer keeps a temperature line and drops what does not validate', function (T) {
  var a = parseSkinAnswer({ version: 1, surfaces: [
    { id: 'ok', kind: 'tile-line', tile: 'temperature', text: '×1.000' },
    { id: 'bad id!', kind: 'tile-line', tile: 'dose', text: 'x' },
    { id: 'long', kind: 'tile-hint', tile: 'dose', text: '1234567890123456789012345' },
    { id: 'odd', kind: 'some-future-kind', tile: 'temperature', text: 'x' },
    { id: 'ok', kind: 'tile-hint', tile: 'grind', text: 'dup id' },
    { id: 'second', kind: 'tile-line', tile: 'temperature', text: 'same slot' },
    { id: 'where', kind: 'tile-line', tile: 'nowhere', text: 'x' }] });
  T.eq(a.surfaces.map(function (s) { return s.id; }).join(), 'ok', 'only the valid one');
});

test('an action that does not validate leaves the line, inert', function (T) {
  var a = parseSkinAnswer({ version: 1, surfaces: [
    { id: 'l', kind: 'tile-line', tile: 'temperature', text: 'x', action: { type: 'open', view: 'no spaces' } }] });
  T.eq(a.surfaces.length, 1, 'the line stays');
  T.eq(a.surfaces[0].action, null, 'without an action');
});

test('an answer that is not version 1 is not read', function (T) {
  T.eq(parseSkinAnswer({ version: 2, surfaces: [] }), null, 'version 2');
  T.eq(parseSkinAnswer(null), null, 'nothing');
});

test('the line shows in the free third place of the temperature row', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function () {
    freeRow();
    return loadPluginSurfaces().then(function () {
      T.eq(cell().hidden, false, 'shown');
      T.eq(document.getElementById('plgTempV').textContent, '×0.835', 'the text');
      T.ok(cell().classList.contains('on'), 'drawn switched on');
      T.eq(T.css(cell(), 'grid-column-start'), '3', 'third place');
      T.eq(cell().title, 'Flow calibration', 'its title');
    });
  });
});

test('with the stop shown it takes the profile place when that is free', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function () {
    freeRow(); document.getElementById('stopCell').hidden = false;
    return loadPluginSurfaces().then(function () {
      T.eq(cell().hidden, false, 'shown');
      T.eq(T.css(cell(), 'grid-column-start'), '2', 'second place');
      T.eq(T.css(document.getElementById('stopCell'), 'grid-row-start') === '2', false, 'the stop does not wrap');
      T.eq(T.box(document.getElementById('stopCell')).top, T.box(cell()).top, 'on one row');
    });
  });
});

test('with both places taken it is not drawn', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function () {
    document.getElementById('stopCell').hidden = false;
    document.getElementById('tempProf').classList.remove('off');
    return loadPluginSurfaces().then(function () { T.eq(cell().hidden, true, 'hidden'); });
  });
});

test('no plugin, a plugin that is off, or one that fails to answer draws nothing', function (T) {
  return withPlugins([], {}, function () {
    freeRow();
    return loadPluginSurfaces().then(function () {
      T.eq(cell().hidden, true, 'no plugin');
      return withPlugins([psPlugin({ loaded: false })], { ['skin:' + PS_ID]: psAnswer() }, function () {
        freeRow();
        return loadPluginSurfaces().then(function () { T.eq(cell().hidden, true, 'off'); });
      });
    }).then(function () {
      return withPlugins([psPlugin()], { ['skin:' + PS_ID]: new Error('HTTP 500') }, function () {
        freeRow();
        return loadPluginSurfaces().then(function () { T.eq(cell().hidden, true, 'failed read'); });
      });
    });
  });
});

test('a tap opens the page over the dashboard as the action asks', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function () {
    freeRow();
    return loadPluginSurfaces().then(function () {
      cell().click();
      T.ok(!!_plOv, 'an overlay');
      var src = _plOv.frame.getAttribute('src');
      T.ok(src.indexOf('/api/v1/plugins/' + PS_ID + '/ui?') >= 0, src);
      T.ok(/[?&]embed=1(&|$)/.test(src), 'embed');
      T.ok(/[?&]view=calibration(&|$)/.test(src), 'the view');
      T.ok(_plOv.box.classList.contains('pending'), 'fit keeps it out of sight until the page sizes it');
      _plOv.ready = true; pluginPageSized(_plOv, 420, 300);
      T.eq(_plOv.box.classList.contains('pending'), false, 'shown once sized');
    });
  });
});

test('a page that asked for it closes when a shot starts, others stay', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function () {
    openPluginPage(PS_ID, { closeOnShot: true });
    var st = _plOv, told = [];
    st.frame.contentWindow.postMessage = function (m) { told.push(m && m.type); };
    pluginPageShotStarted();
    T.eq(_plOv, null, 'closed');
    T.eq(told.join(), 'streamline:espresso-start', 'and told first');
    openPluginPage(PS_ID, {});
    pluginPageShotStarted();
    T.ok(!!_plOv, 'a page that did not ask stays');
  });
});

test('a push on the live socket reads the answer again, a burst once more', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function (reads) {
    freeRow();
    return loadPluginSurfaces().then(function () {
      function skinReads() { return reads.filter(function (r) { return r === 'GET /api/v1/plugins/' + PS_ID + '/skin'; }).length; }
      var before = skinReads();
      psOnLive(PS_ID); psOnLive(PS_ID); psOnLive(PS_ID);
      return psWait(50).then(function () {
        T.eq(skinReads() - before, 1, 'the first push at once');
        return psWait(400);
      }).then(function () { T.eq(skinReads() - before, 2, 'the rest of the burst once'); });
    });
  });
});

test('Open in a plugin\'s settings uses the overlay its answer offers', function (T) {
  return withPlugins([psPlugin()], { ['skin:' + PS_ID]: psAnswer() }, function () {
    return openPluginFromSettings(PS_ID, 'Auto Flow Calibration').then(function () {
      T.ok(!!_plOv, 'an overlay');
      T.ok(/[?&]view=settings(&|$)/.test(_plOv.frame.getAttribute('src')), 'the settings view');
    });
  });
});

test('the profile editor reads a 2.x status: a manual profile shows its own value', function (T) {
  var h = afcLineHtml(afcV2(), 'Filter 3');
  T.ok(h.indexOf('×2.000') >= 0, 'manual value: ' + h);
  T.ok(h.indexOf(escapeHtml(t('afcTagManual'))) >= 0, 'marked manual');
});

test('an automatic profile shows what it learned, one with nothing yet says so', function (T) {
  var h = afcLineHtml(afcV2(), 'D-Flow');
  T.ok(h.indexOf('×0.912') >= 0, 'learned value: ' + h);
  T.ok(h.indexOf(escapeHtml(t('afcTagAuto'))) >= 0, 'marked auto');
  var n = afcLineHtml(afcV2(), 'Never pulled');
  T.ok(n.indexOf('—') >= 0, 'no value');
  T.ok(n.indexOf(escapeAttr(t('afcAutoNone'))) >= 0, 'and says why');
});

test('a 2.x plugin that is off, unpinned or paused says so', function (T) {
  T.ok(afcLineHtml(afcV2({ enabled: false, calibrationWritesAllowed: false }), 'Filter 3').indexOf(escapeAttr(t('afcOff'))) >= 0, 'off');
  T.ok(afcLineHtml(afcV2({ expectedSerial: '', calibrationWritesAllowed: false }), 'Filter 3').indexOf(escapeAttr(t('afcNoSerial'))) >= 0, 'no serial');
  T.ok(afcLineHtml(afcV2({ held: 'external_change_detected', calibrationWritesAllowed: false }), 'Filter 3').indexOf(escapeAttr(t('afcPaused'))) >= 0, 'paused');
});

test('a 1.x status still reads as before', function (T) {
  var v1 = { schemaVersion: 1, plugin: { id: PS_ID, version: '1.4.0', enabled: true, dryRun: false },
    profile: { activeTitle: 'D-Flow' }, machine: { currentMultiplier: 0.95, calibration: { ownsCurrentMultiplier: true } },
    evaluation: { lastDecision: null } };
  var h = afcLineHtml(v1, 'D-Flow');
  T.ok(h.indexOf('×0.950') >= 0, 'value');
  T.ok(h.indexOf(escapeHtml(t('afcTagOwn'))) >= 0, 'own tag');
});

test('afcLoad accepts both status shapes', function (T) {
  return withPlugins([psPlugin()], { ['status:' + PS_ID]: afcV2() }, function () {
    return afcLoad().then(function () { T.ok(!!_afc, '2.x kept'); });
  });
});

test('the calibration pane says the plugin sets the value, with a way to it', function (T) {
  var box = document.createElement('div'); box.id = 'mcalBox'; document.body.appendChild(box);
  var was = { known: _mcal.known, cur: _mcal.cur, afc: _afc };
  try {
    _mcal.known = true; _mcal.cur = 1; _afc = afcV2();
    renderMachineCal();
    var note = box.querySelector('.mcal-afc');
    T.ok(!!note, 'a note');
    T.ok(note && note.textContent.indexOf(t('mcalAfcOn')) >= 0, 'what it says');
    T.ok(!!(note && note.querySelector('button')), 'an open button');
    _afc = afcV2({ enabled: false, calibrationWritesAllowed: false });
    renderMachineCal();
    T.eq(box.querySelector('.mcal-afc'), null, 'no note when the plugin does not write');
    _afc = null; renderMachineCal();
    T.eq(box.querySelector('.mcal-afc'), null, 'none without the plugin');
  } finally {
    _mcal.known = was.known; _mcal.cur = was.cur; _afc = was.afc;
    box.parentNode.removeChild(box);
  }
});
