// The flow calibrator: a weighed shot says how far the machine's flow
// estimate was from what reached the cup. The skin works out the multiplier
// the way Auto Flow Calibration does, shows the shot redrawn at any value, and
// hands the chosen value to the plugin's Manual mode for that profile, or to
// the machine when the plugin is not running.

function ffShot(o) {
  o = o || {};
  var rec = o.recorded === undefined ? 1 : o.recorded, raw = o.raw || 5, k = o.k || 1.2;
  var t0 = Date.parse('2026-12-02T14:31:00.000'), m = [], w = 0;
  for (var i = 0; i <= 120; i++) {
    var sec = i * 0.25, frame = sec < 8 ? 0 : 1, f = (sec < 8 ? 2 : raw) * (rec || 1);
    var wf = (o.noScale || sec < 10) ? 0 : raw * k;
    if (i > 0 && wf > 0) w += wf * 0.25;
    var iso = new Date(t0 + sec * 1000).toISOString().replace('Z', '');
    var pt = { machine: { timestamp: iso, state: { state: 'espresso', substate: 'pouring' },
      flow: f, pressure: 9, profileFrame: frame, groupTemperature: 92 } };
    if (!o.noScale) pt.scale = { timestamp: iso, weight: w, weightFlow: wf };
    m.push(pt);
  }
  var wfl = { profile: { title: o.title || 'Filter 3', steps: [{ pump: 'flow' }, { pump: 'flow' }] },
    context: { targetDoseWeight: 17 } };
  if (rec !== null) wfl.machine = { provenanceStatus: 'captured', flowCalibration: rec, serialNumber: 'mock-de1', model: 'DE1Pro' };
  return { id: o.id || 'ff-1', timestamp: '2026-12-02T14:31:00', workflow: wfl, annotations: {}, measurements: m };
}
function ffWait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }
function ffView(over) {
  var v = { value: 1.0, profile: { key: 'p:x', title: 'Filter 3', mode: 'auto' }, context: 'c1', canSetMode: true };
  Object.keys(over || {}).forEach(function (k) { v[k] = over[k]; });
  return v;
}
function ffAfc(over) {
  var s = { plugin: { id: AFC_ID, version: '2.1.1' }, enabled: true, ready: true, stopped: false,
    calibrationWritesAllowed: true, expectedSerial: 'mock-de1', held: null, pending: null, machines: {} };
  Object.keys(over || {}).forEach(function (k) { s[k] = over[k]; });
  return s;
}
function ffRun(afc, answers, run) {
  var was = { api: api, afc: _afc, confirm: laConfirm, mcal: { cur: _mcal.cur, next: _mcal.next, known: _mcal.known } };
  var sent = [];
  api = function (m, p, b) {
    sent.push({ m: m, p: p, b: b });
    var a = answers[m + ' ' + p];
    if (typeof a === 'function') a = a(b);
    if (a instanceof Error) return Promise.reject(a);
    return Promise.resolve(a === undefined ? {} : a);
  };
  _afc = afc;
  laConfirm = function () { sent.push({ m: 'CONFIRM' }); return Promise.resolve(true); };
  function done() {
    closeFlowCal();
    api = was.api; _afc = was.afc; laConfirm = was.confirm;
    _mcal.cur = was.mcal.cur; _mcal.next = was.mcal.next; _mcal.known = was.mcal.known;
  }
  return Promise.resolve().then(function () { return run(sent); }).then(done, function (e) { done(); throw e; });
}
var FF_VIEW = '/api/v1/plugins/auto-flow-cal.reaplugin/view';
var FF_MODE = '/api/v1/plugins/auto-flow-cal.reaplugin/mode';

test('a weighed shot gives the multiplier that matches the cup', function (T) {
  var f = flowFitShot(ffShot());
  T.ok(f.fitted, 'fitted: ' + f.reason);
  T.near(f.multiplier, 1.2, 0.005, 'multiplier');
  var g = flowFitShot(ffShot({ recorded: 0.8 }));
  T.ok(g.fitted, 'fitted at another recorded value');
  T.near(g.multiplier, 1.2, 0.005, 'independent of the value it was pulled at');
  T.ok(f.windowEnd > f.windowStart && f.windowStart >= 8, 'window inside the last step');
});

test('no prediction without scale data or the recorded value', function (T) {
  T.eq(flowFitShot(ffShot({ noScale: true })).reason, 'no_scale_data', 'no scale');
  T.eq(flowFitShot(ffShot({ recorded: null })).reason, 'missing_historical_multiplier', 'no recorded value');
  T.eq(flowFitShot({}).fitted, false, 'empty shot');
});

test('the machine flow is redrawn at the chosen value', function (T) {
  T.near(fcalPreviewFlow(5, 1, 1.2), 6, 1e-9, 'scaled up');
  T.near(fcalPreviewFlow(4, 0.8, 1.2), 6, 1e-9, 'from another recorded value');
  T.eq(fcalPreviewFlow(5, null, 1.2), 5, 'unknown recorded value is left as it is');
});

test('the calibrator opens on the shot with recorded, current and predicted values', function (T) {
  var ans = {}; ans['GET /api/v1/machine/calibration'] = { flowMultiplier: 1.05 };
  return ffRun(null, ans, function () {
    return openFlowCal(ffShot()).then(function () {
      T.ok(document.getElementById('fcalOverlay').classList.contains('show'), 'open');
      T.ok(document.getElementById('fcalCurve'), 'chart');
      var txt = document.getElementById('fcalBody').textContent;
      T.ok(txt.indexOf('×1.000') >= 0, 'recorded shown');
      T.ok(txt.indexOf('×1.050') >= 0, 'current shown');
      T.ok(txt.indexOf('×1.200') >= 0, 'prediction shown');
      T.near(_fcal.value, 1.05, 1e-9, 'starts at the current value');
      fcalUsePrediction();
      T.near(_fcal.value, 1.2, 0.001, 'prediction taken');
      fcalStep(0.005);
      T.near(_fcal.value, 1.205, 0.001, 'stepped');
      fcalReset();
      T.near(_fcal.value, 1.05, 1e-9, 'reset to current');
      fcalSetValue(5);
      T.eq(_fcal.value, 2, 'clamped high');
      fcalSetValue(0.1);
      T.eq(_fcal.value, 0.35, 'clamped low');
    });
  });
});

test('without the plugin the value is saved to the machine after a confirm', function (T) {
  var ans = {}; ans['GET /api/v1/machine/calibration'] = { flowMultiplier: 1.0 };
  return ffRun(null, ans, function (sent) {
    return openFlowCal(ffShot()).then(function () {
      T.eq(fcalApplyInfo().target, 'machine', 'machine target');
      T.eq(fcalApplyInfo().can, false, 'nothing to save at the current value');
      fcalUsePrediction();
      T.eq(fcalApplyInfo().can, true, 'can save');
      return fcalApply();
    }).then(function () {
      var post = sent.filter(function (s) { return s.m === 'POST'; });
      T.ok(sent.some(function (s) { return s.m === 'CONFIRM'; }), 'asked first');
      T.eq(post.length, 1, 'one write');
      T.eq(post[0].p, '/api/v1/machine/calibration', 'to the machine');
      T.near(post[0].b.flowMultiplier, 1.2, 0.001, 'the chosen value');
    });
  });
});

test('with Auto Flow Calibration the value becomes the profile’s Manual value', function (T) {
  var ans = {}; ans['GET ' + FF_VIEW] = ffView(); ans['POST ' + FF_MODE] = { saved: true, profile: 'Filter 3', mode: 'manual' };
  return ffRun(ffAfc(), ans, function (sent) {
    return openFlowCal(ffShot()).then(function () {
      T.eq(fcalApplyInfo().target, 'afc', 'plugin target');
      fcalUsePrediction();
      T.eq(fcalApplyInfo().can, true, 'can apply');
      return fcalApply();
    }).then(function () {
      var post = sent.filter(function (s) { return s.m === 'POST'; });
      T.eq(post.length, 1, 'one request');
      T.eq(post[0].p, FF_MODE, 'to the plugin');
      T.eq(post[0].b.mode, 'manual', 'manual');
      T.near(post[0].b.value, 1.2, 0.001, 'value');
      T.eq(post[0].b.profileKey, 'p:x', 'profile key from the view');
      T.eq(post[0].b.context, 'c1', 'context from the view');
      T.ok(!sent.some(function (s) { return s.p === '/api/v1/machine/calibration' && s.m === 'POST'; }), 'machine not written directly');
    });
  });
});

test('the plugin path waits for the shot’s profile to be the loaded one', function (T) {
  var ans = {}; ans['GET ' + FF_VIEW] = ffView({ profile: { key: 'p:y', title: 'D-Flow', mode: 'auto' } });
  return ffRun(ffAfc(), ans, function (sent) {
    return openFlowCal(ffShot()).then(function () {
      fcalUsePrediction();
      var info = fcalApplyInfo();
      T.eq(info.can, false, 'blocked');
      T.ok(info.note.indexOf('Filter 3') >= 0 || info.note.length > 0, 'says why');
      return fcalApply();
    }).then(function () {
      T.ok(!sent.some(function (s) { return s.m === 'POST'; }), 'nothing sent');
    });
  });
});

test('the plugin path says when Manual already holds the value', function (T) {
  var ans = {}; ans['GET ' + FF_VIEW] = ffView({ value: 1.2, profile: { key: 'p:x', title: 'Filter 3', mode: 'manual', manualValue: 1.2 } });
  return ffRun(ffAfc(), ans, function () {
    return openFlowCal(ffShot()).then(function () {
      T.near(_fcal.value, 1.2, 1e-9, 'starts at the manual value');
      T.eq(fcalApplyInfo().can, false, 'nothing to do');
    });
  });
});

test('the shot log offers the calibrator for a weighed shot', function (T) {
  var h = fcalEntryHtml(ffShot());
  T.ok(h.indexOf('openFlowCalFor') >= 0, 'button');
  T.ok(h.indexOf('×1.200') >= 0, 'prediction on the button');
  T.eq(fcalEntryHtml(ffShot({ noScale: true })).indexOf('×'), -1, 'no prediction without a scale');
});

test('the calibrator opens in front of the shot log', function (T) {
  var ans = {}; ans['GET /api/v1/machine/calibration'] = { flowMultiplier: 1.0 };
  var page = document.getElementById('shotLogPage'), was = page.classList.contains('show');
  page.classList.add('show');
  return ffRun(null, ans, function () {
    return openFlowCal(ffShot()).then(function () { return ffWait(400); }).then(function () {
      var r = document.querySelector('#fcalOverlay .modal').getBoundingClientRect();
      var hit = document.elementFromPoint(r.left + r.width / 2, r.top + 30);
      T.ok(hit && !!hit.closest('#fcalOverlay'), 'the calibrator is on top, got ' + (hit && (hit.id || hit.className)));
    });
  }).then(function () { if (!was) page.classList.remove('show'); },
          function (e) { if (!was) page.classList.remove('show'); throw e; });
});
