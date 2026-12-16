// A device an installed plugin claims by name is not a scale, even when the
// gateway's native driver lists it as one. The MT80 advertises as
// "BOOKOO MT80 xxxxxxxx", and the native Bookoo scale driver takes any name
// with "bookoo" in it whenever the plugin does not get there first. The skin
// must not pick it as the dosing scale, and must let go of it if it holds it,
// or its five-second hold keeps the grinder away from its plugin for good.

function psWait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }
function psToast() { var el = document.getElementById('toast'); return el ? el.textContent : ''; }

var PS_PLUGINS = [
  { id: 'bookoo-mt80.reaplugin', loaded: true,
    drivers: [{ id: 'mt80', type: 'grinder', ble: { match: { name: { contains: 'mt80' } } } }] },
  { id: 'xbloom-grinder.reaplugin', loaded: true,
    drivers: [{ id: 'g', type: 'grinder', ble: { match: { name: { prefix: 'XBLOOM' } } } }] },
  { id: 'lebrew-temp.reaplugin', loaded: true,
    drivers: [{ id: 't', type: 'sensor', ble: { match: { name: { exact: 'LEBREW TEMP' } } } }] }
];
var PS_MT80 = { id: 'AA:BB:CC:DD:EE:01', name: 'BOOKOO MT80 1A2B3C4D', type: 'scale', state: 'discovered' };
var PS_REAL = { id: 'AA:BB:CC:DD:EE:02', name: 'BOOKOO_SC 0042', type: 'scale', state: 'discovered' };
var PS_PLUGIN_GRINDER = { id: 'plugin:bookoo-mt80.reaplugin:mt80:AA:BB:CC:DD:EE:01', name: 'BOOKOO MT80 1A2B3C4D', type: 'grinder', state: 'connected' };

function psCopy(d, extra) { var c = {}; for (var k in d) c[k] = d[k]; for (var j in (extra || {})) c[j] = extra[j]; return c; }
function psSetup(devices) {
  setPluginDevices(PS_PLUGINS);
  state.devices = devices;
  prefs.dosingScaleId = '';
  _dosingHoldAt = 0;
}
function psRestore(was) {
  api = was;
  state.devices = [];
  prefs.dosingScaleId = ''; savePrefs();
  setPluginDevices([]);
}

test('the name rules of installed plugins are read from their drivers', function (T) {
  setPluginDevices(PS_PLUGINS);
  T.ok(pluginClaimsName('BOOKOO MT80 1A2B3C4D'), 'contains, any case');
  T.ok(pluginClaimsName('xbloom J1'), 'prefix, any case');
  T.ok(pluginClaimsName('lebrew temp'), 'exact, any case');
  T.ok(!pluginClaimsName('LEBREW TEMP 2'), 'exact means exact');
  T.ok(!pluginClaimsName('BOOKOO_SC 0042'), 'a real Bookoo scale is nobody’s');
  T.ok(!pluginClaimsName(''), 'no name, no claim');
  setPluginDevices([]);
  T.ok(!pluginClaimsName('BOOKOO MT80 1A2B3C4D'), 'without the plugin nothing claims it');
});

test('a native scale a plugin claims by name is not a scale to the skin', function (T) {
  psSetup([PS_MT80, PS_REAL, PS_PLUGIN_GRINDER]);
  T.ok(pluginOwnedScale(PS_MT80), 'the MT80 listed as a scale is the plugin’s');
  T.ok(!pluginOwnedScale(PS_REAL), 'the real scale is a scale');
  T.ok(!pluginOwnedScale(PS_PLUGIN_GRINDER), 'the plugin’s own device is not a scale at all');
  T.ok(!pluginOwnedScale(psCopy(PS_MT80, { id: 'plugin:x.reaplugin:s:1' })), 'a plugin’s own scale stays a scale');
  T.eq(scaleDevices().map(function (d) { return d.id; }).join(), PS_REAL.id, 'only the real scale is listed');
  psRestore(api);
});

test('the MT80 is not offered or picked as the dosing scale', function (T) {
  var was = api;
  api = function () { return Promise.resolve([]); };
  psSetup([PS_MT80]);
  T.eq(dosingCandidates().length, 0, 'not a candidate');
  T.eq(dosingPickable().length, 0, 'not pickable');
  autoPickDosing();
  T.eq(prefs.dosingScaleId, '', 'the lone "scale" is not picked by itself');
  state.devices = [PS_MT80, PS_REAL];
  autoPickDosing();
  T.eq(prefs.dosingScaleId, PS_REAL.id, 'the real scale is the one picked');
  psRestore(was);
});

test('a dosing choice that is the MT80 is dropped and the hold let go', function (T) {
  var was = api, calls = [];
  api = function (m, p, b) { calls.push(m + ' ' + p + ' ' + JSON.stringify(b || null)); return Promise.resolve({}); };
  psSetup([psCopy(PS_MT80, { state: 'connected', connectionRole: 'auxiliary' })]);
  prefs.dosingScaleId = PS_MT80.id;
  _pluginScaleLetGo = {};
  syncDosing();
  return psWait(30).then(function () {
    T.eq(prefs.dosingScaleId, '', 'the choice is cleared');
    T.ok(calls.indexOf('PUT /api/v1/devices/disconnect {"deviceId":"' + PS_MT80.id + '"}') >= 0, 'the hold is let go');
    T.ok(calls.indexOf('PUT /api/v1/devices/forget {"deviceId":"' + PS_MT80.id + '"}') >= 0, 'and forgotten, so it is not taken back on the next start');
    T.ok(psToast().indexOf('BOOKOO MT80 1A2B3C4D') >= 0, 'the user is told which device and why');
    T.ok(calls.every(function (c) { return c.indexOf('/devices/connect') < 0; }), 'no hold is attempted');
    calls = [];
    syncDosing(); dosingMaybeHold();
    return psWait(30);
  }).then(function () {
    T.eq(calls.length, 0, 'let go once, not every time the list changes');
    _pluginScaleLetGo = {};
    psRestore(was);
  }, function (e) { _pluginScaleLetGo = {}; psRestore(was); throw e; });
});

test('an MT80 the gateway holds as the brewing scale is left to the gateway', function (T) {
  var was = api, calls = [];
  api = function (m, p) { calls.push(m + ' ' + p); return Promise.resolve({}); };
  psSetup([psCopy(PS_MT80, { state: 'connected', connectionRole: 'primary' })]);
  _pluginScaleLetGo = {};
  syncDosing();
  return psWait(30).then(function () {
    T.eq(calls.filter(function (c) { return c.indexOf('/devices/') >= 0; }).length, 0, 'the skin does not touch a scale it does not hold');
    _pluginScaleLetGo = {};
    psRestore(was);
  }, function (e) { _pluginScaleLetGo = {}; psRestore(was); throw e; });
});

test('without the plugin list the skin keeps treating it as a scale', function (T) {
  var was = api;
  api = function () { return Promise.resolve([]); };
  setPluginDevices([]);
  state.devices = [PS_MT80];
  prefs.dosingScaleId = '';
  T.eq(dosingPickable().length, 1, 'nothing known to claim it, so it is a scale as before');
  psRestore(was);
});
