const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { build } = require('../../build/dist');
const { buildFolder, digest } = require('../../build/source-stamp.cjs');
const { signingIdentity } = require('../../build/signing-identity');
const { expectedSigner } = require('../../build/preflight');
const { finishApp, finishDmg, checkNotary } = require('../../build/mac-signing');
const { verifyDelivery, verifyMacSignature } = require('../../build/verify-mac-signature');
const { developerIdRequirement } = require('../main/updater');
const { bundleId, developerIdTeam } = require('../main/update-signers');

const version = '3.1.0';
const signer = expectedSigner(version);
const requirement = developerIdRequirement(bundleId, developerIdTeam);
const profile = randomUUID();
const id = randomUUID();
const details = [
  'Identifier=' + bundleId, 'Info.plist entries=20', 'Sealed Resources version=2', 'CDHash=abcdef',
  'CodeDirectory v=20500 size=20 flags=0x10000(runtime) hashes=1+1', 'Timestamp=now',
].join('\n');
const display = () => ({ status: 0, stderr: details });

test('identity lookup lists only valid signing identities and never selects by name', () => {
  const identity = signingIdentity(signer, (tool, args) => {
    assert.equal(tool, '/usr/bin/security');
    assert.deepEqual(args, ['find-identity', '-v', '-p', 'codesigning']);
    return '  1) ' + signer.toLowerCase() + ' "Any name"';
  });
  assert.deepEqual(identity, { hash: signer });
  assert.throws(() => signingIdentity(undefined, () => '  1) ' + signer + ' "Any name"'), /No matching/);
});

test('preflight requests history without exposing command errors', () => {
  let correct = false;
  assert.throws(() => checkNotary(profile, (tool, args, options) => {
    correct = tool === 'xcrun' && args.join(' ') === 'notarytool history --keychain-profile ' + profile &&
      options.stdio === 'pipe' && options.timeout > 0;
    throw Error('Command failed: ' + args.join(' '));
  }), error => correct && /notary service/.test(error.message) && !error.stack.includes(profile) && !error.cause);
});

test('ad hoc signing seals nested code without a timestamp, hardened runtime or Apple access', async () => {
  let options;
  const calls = [];
  await finishApp('Record.md.app', { signer: null, sign: args => { options = args; },
    run: (tool, args) => calls.push([tool, ...args]), display });
  assert.equal(options.identity, '-');
  assert.equal(options.identityValidation, false);
  assert.deepEqual(options.optionsForFile('capture'), {
    hardenedRuntime: false, timestamp: 'none', entitlements: path.resolve(__dirname, '../../build/entitlements.mac.plist'),
  });
  assert.deepEqual(calls, [['codesign', '--verify', '--deep', '--strict', 'Record.md.app']]);
});

test('app signing waits on the original ID after disconnects and staples before returning to packaging', async () => {
  const events = [];
  let options;
  let waits = 0;
  const run = (cmd, args) => {
    if (cmd === 'ditto') events.push('upload ZIP');
    if (args[0] === 'notarytool') {
      events.push(args[1]);
      if (args[1] === 'submit') throw Error('lost /submissions/' + id + ' ' + profile);
      if (args[2] !== id) throw Error('wrong submission');
      if (++waits === 1) throw Error('offline');
      if (waits === 2) return 'no answer';
      return JSON.stringify({ status: 'Accepted' });
    }
    if (args[0] === 'stapler') events.push(args[1]);
    if (cmd === 'spctl') events.push('assessed');
  };
  await finishApp('Record.md.app', { signer, profile, sign: args => { options = args; events.push('sign'); },
    run, display, pause: ms => events.push(ms), log: text => events.push(text) });
  assert.equal(options.identity, signer);
  for (const name of ['Record.md.app', 'capture', 'librecorder.dylib']) {
    const settings = options.optionsForFile(name);
    assert.equal(settings.hardenedRuntime, true);
    assert.equal(settings.timestamp, undefined);
    assert.equal(path.basename(settings.entitlements), 'entitlements.mac.plist');
  }
  assert.deepEqual(events, ['sign', 'upload ZIP', 'submit', 'Apple submission ' + id,
    'wait', 30000, 'wait', 60000, 'wait', 'staple', 'validate', 'assessed']);
});

function stage(t, respond, staple) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'record-md-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['build', 'src', 'vendor']) fs.mkdirSync(path.join(root, dir));
  for (const name of ['package.json', 'package-lock.json']) fs.writeFileSync(path.join(root, name), '{}');
  const release = { version, signer, test: false, attempt: 1 };
  const dest = buildFolder(root, release, 'mac');
  const logs = [];
  const calls = [];
  const names = ['arm64', 'x64'].map(arch => `record.md-${version}-mac-${arch}.dmg`);
  function run(cmd, args, opts) {
    if (args[0] === 'notarytool') {
      calls.push(args[1]);
      if (!opts.timeout || opts.stdio !== 'pipe' || args.at(-1) !== profile) throw Error('bad options');
      if (args[1] === 'submit') return JSON.stringify({ id });
      return respond(args[1]);
    }
    if (args[0] === '--force') {
      assert.deepEqual(args.slice(1, -1), ['--identifier', bundleId, '--options', 'runtime', '--timestamp', '--sign', signer]);
      fs.appendFileSync(args.at(-1), ' signed');
    }
    if (args[1] === 'staple') {
      if (staple) {
        calls.push('staple');
        staple();
      }
      fs.appendFileSync(args.at(-1), ' stapled');
    }
  }
  const make = () => build(release, [], {
    root, env: { RECORD_MD_NOTARY_PROFILE: profile },
    pack(cwd, args) {
      const folder = args.find(arg => arg.startsWith('--config.directories.output=')).split('=')[1];
      for (const name of names) fs.writeFileSync(path.join(folder, name), 'image');
    },
    finish(file, options) { finishDmg(file, { ...options, run, display, pause: ms => calls.push(ms), log: text => logs.push(text) }); },
  });
  return { make, calls, logs, dest, names };
}

test('both DMGs are stamped only after signing and stapling', t => {
  const s = stage(t, () => JSON.stringify({ status: 'Accepted' }));
  s.make();
  assert.deepEqual(s.calls, ['submit', 'wait', 'submit', 'wait']);
  for (const name of s.names) {
    const file = path.join(s.dest, name);
    assert.equal(fs.readFileSync(file, 'utf8'), 'image signed stapled');
    assert.equal(JSON.parse(fs.readFileSync(file + '.build.json')).sha256, digest(file));
  }
});

for (const failure of ['Invalid', 'In Progress', 'offline']) {
  test('Apple ' + failure + ': no second upload, finished folder, stamp or private diagnostics', t => {
    const s = stage(t, verb => {
      if (verb === 'log') return JSON.stringify({ issues: [{ message: 'problem ' + profile, path: 'capture', detail: 'Command failed: xcrun notarytool ' + profile }] });
      if (failure === 'offline') throw Error('Command failed: notarytool wait ' + profile);
      return JSON.stringify({ status: failure });
    });
    assert.throws(s.make, error => {
      assert.match(error.message, failure === 'Invalid' ? /Invalid/ : /No final answer/);
      if (failure === 'offline') assert.match(error.message, /after five waits/);
      if (failure === 'In Progress') assert.match(error.message, /after three waits/);
      assert.ok(error.message.includes(id));
      assert.equal(error.cause, undefined);
      assert.ok(!error.stack.includes(profile) && !error.stack.includes('Command failed'));
      return true;
    });
    assert.equal(s.logs[0], 'Apple submission ' + id);
    assert.ok(!s.logs.join('').includes(profile));
    if (failure === 'Invalid') {
      assert.deepEqual(s.calls, ['submit', 'wait', 'log']);
      assert.match(s.logs[1], /problem \[redacted\]/);
      assert.match(s.logs[1], /capture/);
      assert.doesNotMatch(s.logs[1], /Command failed|notarytool/);
    } else if (failure === 'offline') {
      assert.deepEqual(s.calls, ['submit', 'wait', 30000, 'wait', 60000, 'wait', 120000, 'wait', 300000, 'wait']);
    } else assert.deepEqual(s.calls, ['submit', 'wait', 'wait', 'wait']);
    assert.deepEqual(fs.readdirSync(path.dirname(s.dest)), []);
  });
}

for (const status of ['Accepted', 'Invalid', 'Rejected']) {
  test('unknown submission and wait statuses can still end in ' + status, () => {
    const calls = [];
    let waits = 0;
    function run(cmd, args) {
      if (args[0] === 'stapler') calls.push(args[1]);
      if (args[0] !== 'notarytool') return;
      calls.push(args[1]);
      if (args[1] === 'submit') return JSON.stringify({ id, status: 'Queued' });
      if (args[2] !== id) throw Error('wrong submission');
      if (args[1] === 'log') return JSON.stringify({ issues: [] });
      return JSON.stringify({ status: ++waits === 1 ? 'Pending' : status });
    }
    const finish = () => finishDmg('test.dmg', { signer, profile, run, display, log: () => {}, pause: ms => calls.push(ms) });
    const sequence = ['submit', 'wait', 30000, 'wait'];
    if (status === 'Accepted') {
      finish();
      assert.deepEqual(calls, [...sequence, 'staple', 'validate']);
    } else {
      assert.throws(finish, error => error.message.includes('Apple refused submission ' + id + ' (' + status + ')'));
      assert.deepEqual(calls, [...sequence, 'log']);
    }
  });
}

for (const status of ['Invalid', 'Rejected', 'In Progress']) {
  test('a failed wait that prints ' + status + ' still counts as that answer', t => {
    const s = stage(t, verb => {
      if (verb === 'log') return JSON.stringify({ issues: [] });
      throw Object.assign(Error('Command failed'), { stdout: JSON.stringify({ status }) });
    });
    const waiting = status === 'In Progress';
    assert.throws(s.make, waiting ? /No final answer from Apple .*after three waits/ : /Apple refused submission/);
    assert.deepEqual(s.calls, waiting ? ['submit', 'wait', 'wait', 'wait'] : ['submit', 'wait', 'log']);
    assert.deepEqual(fs.readdirSync(path.dirname(s.dest)), []);
  });
}

test('five unknown answers exhaust the waits without reporting a refusal', t => {
  const s = stage(t, () => JSON.stringify({ status: 'Pending' }));
  assert.throws(s.make, /No final answer from Apple .*after five waits/);
  assert.deepEqual(s.calls, ['submit', 'wait', 30000, 'wait', 60000, 'wait', 120000, 'wait', 300000, 'wait']);
  assert.deepEqual(fs.readdirSync(path.dirname(s.dest)), []);
});

test('a delayed ticket is stapled on the next try without repeating notarisation', t => {
  let attempts = 0;
  const s = stage(t, () => JSON.stringify({ status: 'Accepted' }), () => {
    if (++attempts === 1) throw Error('ticket unavailable');
  });
  s.make();
  assert.deepEqual(s.calls, ['submit', 'wait', 'staple', 30000, 'staple', 'submit', 'wait', 'staple']);
  for (const name of s.names) assert.equal(fs.readFileSync(path.join(s.dest, name), 'utf8'), 'image signed stapled');
});

test('five staple failures leave no output and report each cleaned reason once with the submission ID', t => {
  let attempts = 0;
  const s = stage(t, () => JSON.stringify({ status: 'Accepted' }), () => {
    const reason = ++attempts < 3 ? 'unavailable' : 'offline';
    throw Object.assign(Error('Command failed: xcrun stapler staple ' + profile), { stderr: reason + ' (' + profile + ')' });
  });
  assert.throws(s.make, error => error.message.includes('Cannot staple Apple’s ticket.') &&
    error.message.includes(id) && !error.message.includes(profile) && !error.cause);
  assert.deepEqual(s.calls, ['submit', 'wait', 'staple', 30000, 'staple', 60000, 'staple', 120000, 'staple', 300000, 'staple']);
  assert.deepEqual(s.logs, ['Apple submission ' + id, 'unavailable ([redacted])', 'offline ([redacted])']);
  assert.deepEqual(fs.readdirSync(path.dirname(s.dest)), []);
});

test('standalone verification checks the approved test signer and refuses ad hoc images for updates', () => {
  const env = { RECORD_MD_TEST_BUILD: '1', RECORD_MD_NOTARY_PROFILE: profile, RECORD_MD_SIGNING_SHA1: signer };
  const { configuredSigner } = require('../../build/verify-mac-signature');
  const run = (_, args) => {
    if (args.includes('-R=certificate leaf = H"' + signer + '"')) throw Error('mismatch');
  };
  assert.throws(() => verifyMacSignature('test.app', { signer: configuredSigner(env), run, display }), /fingerprint/);
  assert.throws(() => verifyDelivery('test.dmg', { signer, run: () => { throw Error('unsigned'); }, display }), /ad hoc/);
});

for (const label of ['DMG', 'App in DMG', 'App in ZIP']) {
  const dmg = label === 'DMG';
  const file = label.endsWith('ZIP') ? 'test.zip' : 'test.dmg';
  const reasons = ['fingerprint', 'Developer ID requirement', 'hardened runtime', 'secure timestamp', 'stapled ticket', 'Gatekeeper'];
  if (!dmg) for (const name of ['capture', 'librecorder.dylib'])
    reasons.push(name + ' hardened runtime', name + ' secure timestamp');
  for (const reason of reasons) test(label + ' refuses missing or invalid ' + reason, () => {
    const target = name => dmg ? name === file : name.endsWith('.app');
    const run = (cmd, args) => {
      if (cmd === 'hdiutil' && args[0] === 'attach') fs.mkdirSync(path.join(args.at(-2), 'Record.md.app'));
      if (cmd === 'ditto') fs.mkdirSync(path.join(args.at(-1), 'Record.md.app'));
      if (!target(args.at(-1))) return;
      const checks = {
        fingerprint: ['codesign', '--verify', '-R=certificate leaf = H"' + signer + '"'],
        'Developer ID requirement': ['codesign', '--verify', '-R=' + requirement],
        'stapled ticket': ['xcrun', 'stapler', 'validate'],
        Gatekeeper: ['spctl', '--assess', '--type', ...(dmg ? ['open', '--context', 'context:primary-signature'] : ['exec'])],
      };
      if ([cmd, ...args.slice(0, -1)].join(' ') === checks[reason]?.join(' ')) throw Error('refused');
    };
    const show = (_, args) => {
      const name = args.at(-1);
      if (!reason.endsWith('runtime') && !reason.endsWith('timestamp')) return display();
      const nested = ['capture', 'librecorder.dylib'].find(part => reason.startsWith(part));
      if (nested ? !name.endsWith('/' + nested) : !target(name)) return display();
      const stderr = reason.endsWith('runtime') ? details.replace('runtime', 'none') : details.replace('Timestamp=', 'Signed Time=');
      return { status: 0, stderr };
    };
    assert.throws(() => verifyDelivery(file, { signer, version, arch: 'arm64', run, display: show }), error =>
      error.message.startsWith(label) && error.message.includes(reason.replace(/^(capture|librecorder.dylib) /, '')));
  });
}

test('an ambiguous upload failure stops without a retry or command diagnostics', async () => {
  let uploads = 0;
  const run = (cmd, args) => {
    if (cmd === 'ditto') return;
    uploads++;
    throw Error('Command failed: ' + args.join(' '));
  };
  await assert.rejects(finishApp('Record.md.app', { signer, profile, run, display, sign: () => {}, log: assert.fail }),
    error => /no notarisation submission ID/.test(error.message) && !error.stack.includes(profile) && !error.cause);
  assert.equal(uploads, 1);
});

for (const tool of ['codesign', 'osx-sign', 'history', 'submit', 'wait', 'stapler']) {
  test(tool + ' logs only the last 20 cleaned diagnostic lines once', async () => {
    const logs = [];
    const log = line => logs.push(line);
    const reason = 'timestamp service unavailable';
    const lines = Array.from({ length: 21 }, (_, i) => 'detail ' + i);
    const stderr = [...lines, 'codesign --force --sign hidden', 'xcrun stapler staple hidden',
      'notarytool wait hidden', os.homedir() + '/capture: ' + reason + ' (' + profile + ')'].join('\n');
    const fail = () => {
      const cmd = 'codesign --sign hidden';
      // The signing library passes on Node's execFile error without separate streams.
      if (tool === 'osx-sign') throw Object.assign(Error('Command failed: ' + cmd + '\n' + stderr), { cmd });
      throw Object.assign(Error('Command failed: ' + cmd + '\nprivate detail'), {
        stderr: Buffer.from(stderr), stdout: 'xcrun notarytool history --keychain-profile ' + profile,
      });
    };
    function run(cmd, args) {
      if (tool === cmd || tool === args[0] || tool === args[1]) fail();
      if (args[1] === 'submit') return JSON.stringify({ id });
      if (args[1] === 'wait') return JSON.stringify({ status: 'Accepted' });
    }
    const options = { signer, profile, run, display, log, pause: () => {} };
    const invoke = async () => {
      if (tool === 'history') return checkNotary(profile, run, log);
      if (tool === 'osx-sign') return finishApp('test.app', { ...options, sign: fail });
      return finishDmg('test.dmg', options);
    };
    await assert.rejects(invoke, error => !error.message.includes(reason) && !error.message.includes(profile) && !error.cause);
    const output = logs.join('\n');
    assert.ok(!output.includes(profile) && !output.includes(os.homedir()));
    assert.doesNotMatch(output, /Command failed|hidden|private detail|--keychain-profile|detail 0\b/);
    const diagnostics = logs.filter(line => line.includes(reason));
    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].split('\n').length, 20);
    assert.ok(diagnostics[0].includes('~/capture: ' + reason + ' ([redacted])'));
  });
}

test('stdout alone is useful, but an unrecognised signing error message is never forwarded', async () => {
  const logs = [];
  const log = line => logs.push(line);
  assert.throws(() => checkNotary(profile, () => {
    throw Object.assign(Error('private detail'), { stdout: 'profile (' + profile + ') refused' });
  }, log), /notary service/);
  await assert.rejects(finishApp('test.app', { signer, profile, log,
    sign() { throw Error('something unexpected\nprivate detail'); } }), /Cannot sign the Mac app/);
  assert.deepEqual(logs, ['profile ([redacted]) refused']);
});
