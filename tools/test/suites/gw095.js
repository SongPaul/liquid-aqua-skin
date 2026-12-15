// What Decaid up to 0.9.5 changed that the skin follows: the device scan moved
// to POST, firmware and calibration writes can need a token the skin does not
// hold, a page opened by a name is refused outright, and a failed app update
// leaves its reason in the gateway log, which the update page now reads.

function gwWait(ms) { return new Promise(function (r) { setTimeout(r, ms || 0); }); }
function lastToast() { var el = document.getElementById('toast'); return el ? el.textContent : ''; }
function refused(status) { var e = new Error('HTTP ' + status); e.status = status; return e; }

// ── device scan ──
test('a scan is a POST', function (T) {
  var was = api, calls = [];
  _scanGetOnly = false;
  api = function (m, p) { calls.push(m + ' ' + p); return Promise.resolve([]); };
  return scanDevices().then(function () {
    api = was;
    T.eq(calls.join(), 'POST /api/v1/devices/scan?connect=false', 'one POST, discovery only');
  }, function (e) { api = was; throw e; });
});

test('a gateway before 0.9.5 that has no POST scan gets the GET, and keeps it', function (T) {
  var was = api, calls = [];
  _scanGetOnly = false;
  api = function (m, p) {
    calls.push(m + ' ' + p);
    return m === 'POST' ? Promise.reject(refused(405)) : Promise.resolve([{ id: 'x' }]);
  };
  return scanDevices().then(function (list) {
    T.eq(calls.join(), 'POST /api/v1/devices/scan?connect=false,GET /api/v1/devices/scan?connect=false', 'POST then GET');
    T.eq(list.length, 1, 'the GET answer is the result');
    calls = [];
    return scanDevices();
  }).then(function () {
    api = was; _scanGetOnly = false;
    T.eq(calls.join(), 'GET /api/v1/devices/scan?connect=false', 'straight to GET after that');
  }, function (e) { api = was; _scanGetOnly = false; throw e; });
});

test('a POST refused for another reason is not retried as a GET', function (T) {
  var was = api, calls = [];
  _scanGetOnly = false;
  api = function (m, p) { calls.push(m); return Promise.reject(refused(409)); };
  return scanDevices().then(function () { T.fail('should reject'); }, function (e) {
    T.eq(e.status, 409, 'the refusal comes through');
    T.eq(calls.join(), 'POST', 'no GET');
  }).then(function () { api = was; }, function (e) { api = was; throw e; });
});

// ── machine routes behind the management token ──
test('firmware refused for want of a token says to use the app', function (T) {
  T.eq(fwHttpError(401).message, t('machineViaApp'), '401');
  T.eq(fwHttpError(403).message, t('machineViaApp'), '403');
  T.eq(fwHttpError(409).message, t('fwErrBusy'), 'other answers keep theirs');
});

test('a flow calibration refused for want of a token says to use the app', function (T) {
  var was = api;
  api = function () { return Promise.reject(refused(401)); };
  return mcalWrite(1.05).then(function () {
    api = was;
    T.ok(lastToast().indexOf(t('machineViaApp')) >= 0, 'toast: ' + lastToast());
  }, function (e) { api = was; throw e; });
});

// ── a page opened by a name ──
test('a page opened by a name the gateway refuses says so on the main screen', function (T) {
  var was = api;
  api = function () { return Promise.reject(new TypeError('Failed to fetch')); };
  return checkOriginReach('decaid.local').then(function () {
    var b = T.el('#originBanner');
    T.ok(!!b && !b.hidden, 'a banner');
    T.ok(b.textContent.indexOf(t('originName').replace('{h}', 'decaid.local')) >= 0, 'naming the address');
    T.ok(b.textContent.indexOf(t('originAllow')) >= 0, 'and the allow-list way out');
    api = function () { return Promise.resolve({ api: 'v1' }); };
    return checkOriginReach('decaid.local');
  }).then(function () {
    api = was;
    T.ok(T.el('#originBanner').hidden, 'gone once the name is answered (allow-listed)');
  }, function (e) { api = was; throw e; });
});

test('a page opened by its number asks nothing and shows nothing', function (T) {
  var was = api, n = 0;
  api = function () { n++; return Promise.reject(new TypeError('x')); };
  return checkOriginReach('192.168.0.20').then(function () {
    api = was;
    T.eq(n, 0, 'no probe');
    T.ok(T.el('#originBanner').hidden, 'no banner');
  }, function (e) { api = was; throw e; });
});

// ── why an app update failed ──
var LOG_REJECT = [
  '[main] 2026-12-15 10:00:09.100 WARNING UpdateCheckService - App update installation failed',
  '### InvalidApkException: The downloaded update is not a valid Decaid package',
  '[main] 2026-12-15 10:00:09.000 WARNING ApkInstaller - APK validation rejected: APK does not contain signing certificate metadata',
  '[main] 2026-12-15 10:00:08.000 INFO AndroidUpdater - Downloaded update: bytes=137249178 declaredBytes=137249178 sha256=ab12cd',
  '[main] 2026-12-15 09:58:00.000 INFO AndroidUpdater - Downloading update from https://github.com/x.apk'
].join('\n');

test('the log tells a signature the tablet could not read', function (T) {
  var w = updateLogReason(LOG_REJECT);
  T.eq(w.kind, 'sigmeta', 'kind');
  T.ok(w.line.indexOf('APK does not contain signing certificate metadata') >= 0, 'the line itself');
  T.ok(w.size.indexOf('bytes=137249178') >= 0 && w.size.indexOf('sha256=ab12cd') >= 0, 'and what was downloaded');
});

test('the other reasons are told apart', function (T) {
  function k(line) { return updateLogReason('[main] 2026-12-15 10:00:00.000 WARNING X - ' + line).kind; }
  T.eq(k('APK validation rejected: APK signer does not match the installed application'), 'signer', 'signer');
  T.eq(k('APK validation rejected: APK archive parser returned no package metadata (malformed or unsupported APK)'), 'broken', 'broken');
  T.eq(k('APK validation rejected: file is empty'), 'broken', 'empty');
  T.eq(k('APK download failed: receivedBytes=1000 declaredBytes=137249178'), 'download', 'download');
  T.eq(k('Error checking for updates'), 'check', 'check');
  T.eq(k('APK validation rejected: unexpected exception during archive metadata lookup (SecurityException)'), 'other', 'other');
  T.eq(updateLogReason('[main] 2026-12-15 10:00:00.000 INFO X - nothing to see'), null, 'nothing');
});

test('only the newest attempt counts', function (T) {
  var log = ['[main] 2026-12-15 11:00:00.000 WARNING X - APK download failed: receivedBytes=5 declaredBytes=9', LOG_REJECT].join('\n');
  T.eq(updateLogReason(log).kind, 'download', 'the newer failure');
});

test('a failed update shows its reason from the log, with a way to copy it', function (T) {
  var box = document.getElementById('appBox'), made = false;
  if (!box) { box = document.createElement('div'); box.id = 'appBox'; document.body.appendChild(box); made = true; }
  var was = { f: window.fetch, s: appUpdate, w: _updWhy };
  var asked = [];
  window.fetch = function (u) {
    asked.push(String(u));
    return Promise.resolve(new Response(LOG_REJECT, { status: 200, headers: { 'Content-Type': 'text/plain' } }));
  };
  _updWhy = null;
  appUpdate = { phase: 'error', error: "Couldn't install the app update.", currentVersion: '0.9.5', latestVersion: '0.9.6', installable: true, releaseUrl: 'x' };
  renderAppUpdate();
  return gwWait(50).then(function () {
    T.ok(asked.some(function (u) { return /\/api\/v1\/logs\?kb=\d+/.test(u); }), 'the log is read: ' + asked.join());
    var why = box.querySelector('.app-why');
    T.ok(!!why, 'a reason block');
    T.ok(why && why.textContent.indexOf(t('updWhy_sigmeta')) >= 0, 'explained');
    T.ok(why && why.textContent.indexOf('APK does not contain signing certificate metadata') >= 0, 'with the line');
    T.ok(!!(why && why.querySelector('button')), 'a copy button');
    var n = asked.length;
    renderAppUpdate();
    return gwWait(30).then(function () { T.eq(asked.length, n, 'read once per failure'); });
  }).then(function () {
    window.fetch = was.f; appUpdate = was.s; _updWhy = was.w; if (made) box.remove();
  }, function (e) { window.fetch = was.f; appUpdate = was.s; _updWhy = was.w; if (made) box.remove(); throw e; });
});

test('the copy carries the version and the lines', function (T) {
  var was = { c: copyPhoneUrl, s: appUpdate }, got = '';
  copyPhoneUrl = function (txt) { got = txt; };
  appUpdate = { phase: 'error', currentVersion: '0.9.5', latestVersion: '0.9.6' };
  try {
    copyUpdateDiag(updateLogReason(LOG_REJECT));
    T.ok(got.indexOf('0.9.5') >= 0 && got.indexOf('0.9.6') >= 0, 'versions');
    T.ok(got.indexOf('APK does not contain signing certificate metadata') >= 0, 'the reason line');
    T.ok(got.indexOf('sha256=ab12cd') >= 0, 'the download line');
  } finally { copyPhoneUrl = was.c; appUpdate = was.s; }
});

test('an install that needs approval on the tablet says where to give it', function (T) {
  var was = appUpdate;
  appUpdateRejected({ reason: 'local_approval_required', error: 'Installation requires approval on the Android device' });
  T.eq(appUpdate.error, t('appLocalApproval'), 'the approval words');
  T.ok(t('appLocalApproval').length > 40, 'which say where, not only that');
  appUpdate = was;
});

// ── what firmware is published ──
function fwPubAnswer(over) {
  var a = { metadataOnly: true, stream: { machineFamily: 'de1', channel: 'stable' }, status: 'available', reason: null,
    checkedAt: '2026-12-15T03:07:52Z', retryAt: null, staleEvidence: null,
    candidate: { repository: 'decentespresso/decent-firmware', releaseTag: 'de1-stable-v1358.0.0', releaseVersion: '1358.0.0',
      machineFamily: 'de1', channel: 'stable', isPrerelease: false } };
  Object.keys(over || {}).forEach(function (k) { a[k] = over[k]; });
  return a;
}
function withFwCheck(answer, summary, model, run) {
  var was = { api: api, s: _fwSummary, p: _fwPub, m: machineInfo.model }, sent = [];
  api = function (m, p, b) {
    if (m === 'POST' && p === '/api/v1/machine/firmware/check') {
      sent.push(b);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    }
    return Promise.resolve(null);
  };
  _fwSummary = summary; _fwPub = null; machineInfo.model = model || 'DE1Pro';
  function done() { api = was.api; _fwSummary = was.s; _fwPub = was.p; machineInfo.model = was.m; }
  return fwCheckPublished().then(function () { return run(sent); }).then(done, function (e) { done(); throw e; });
}

test('the published-firmware check asks for this machine\'s stream, stable', function (T) {
  return withFwCheck(fwPubAnswer(), { installedBuild: 1352, latestBuild: 1352 }, 'DE1Pro', function (sent) {
    T.eq(JSON.stringify(sent[0]), '{"machineFamily":"de1","channel":"stable"}', 'de1 stable');
  }).then(function () {
    return withFwCheck(fwPubAnswer(), { installedBuild: 1, latestBuild: 1 }, 'Bengle', function (sent) {
      T.eq(sent[0].machineFamily, 'bengle', 'a Bengle asks for its own stream');
    });
  });
});

test('a newer release than the app carries says the app has to be updated first', function (T) {
  return withFwCheck(fwPubAnswer(), { installedBuild: 1352, latestBuild: 1352 }, null, function () {
    var h = fwPubHtml();
    T.ok(h.indexOf('1358') >= 0, 'names the published version');
    T.ok(h.indexOf(escapeHtml(t('fwPubNewerThanApp'))) >= 0, 'and that the app must be updated');
  });
});

test('a machine already at the published release is told so', function (T) {
  return withFwCheck(fwPubAnswer(), { installedBuild: 1358, latestBuild: 1352 }, null, function () {
    T.ok(fwPubHtml().indexOf(escapeHtml(t('fwPubCurrent'))) >= 0, 'current');
  });
});

test('a release the app already carries points to the update above', function (T) {
  return withFwCheck(fwPubAnswer(), { installedBuild: 1340, latestBuild: 1358 }, null, function () {
    T.ok(fwPubHtml().indexOf(escapeHtml(t('fwPubInApp'))) >= 0, 'in the app');
  });
});

test('a check that did not complete is never shown as current', function (T) {
  var ans = fwPubAnswer({ status: 'unavailable', reason: 'rate_limited', candidate: null, checkedAt: null, retryAt: '2026-12-15T04:00:00Z' });
  return withFwCheck(ans, { installedBuild: 1358, latestBuild: 1358 }, null, function () {
    var h = fwPubHtml();
    T.ok(h.indexOf(escapeHtml(t('fwPubCurrent'))) < 0, 'not current');
    T.ok(h.indexOf('rate_limited') >= 0, 'says why');
    T.ok(h.indexOf(escapeHtml(t('fwPubIncomplete').split('{r}')[0])) >= 0, 'as an incomplete check');
  });
});

test('nothing published, and a gateway without the check, are said plainly', function (T) {
  return withFwCheck(fwPubAnswer({ status: 'none_published', candidate: null }), { installedBuild: 1, latestBuild: 1 }, null, function () {
    T.ok(fwPubHtml().indexOf(escapeHtml(t('fwPubNone'))) >= 0, 'none published');
  }).then(function () {
    return withFwCheck(refused(404), { installedBuild: 1, latestBuild: 1 }, null, function () {
      T.ok(fwPubHtml().indexOf(escapeHtml(t('fwPubUnsupported'))) >= 0, 'unsupported');
    });
  });
});
